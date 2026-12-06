import psycopg
import pytest


def test_trg_nomination_allocation_cap(pg_conn):
    """Trigger 1 (ADR 0010): Total nominee allocation per asset cannot exceed 100%."""
    with pg_conn.cursor() as cur:
        cur.execute(
            """
            SELECT a.asset_id FROM asset a
            JOIN estate_profile e ON e.estate_id = a.estate_id
            WHERE e.status = 'ACTIVE'
            LIMIT 1;
            """
        )
        asset_id = cur.fetchone()[0]

        cur.execute("SELECT person_id FROM person ORDER BY person_id LIMIT 2;")
        p1, p2 = [r[0] for r in cur.fetchall()]

        cur.execute("DELETE FROM nomination WHERE asset_id = %s;", (asset_id,))
        cur.execute(
            """
            INSERT INTO nomination (asset_id, nominee_person_id, allocation_pct, is_minor)
            VALUES (%s, %s, 60.00, FALSE);
            """,
            (asset_id, p1),
        )

        with pytest.raises(psycopg.DatabaseError, match="exceeds 100%"):
            with pg_conn.transaction():
                cur.execute(
                    """
                    INSERT INTO nomination (asset_id, nominee_person_id, allocation_pct, is_minor)
                    VALUES (%s, %s, 45.00, FALSE);
                    """,
                    (asset_id, p2),
                )


def test_trg_audit_append_only(pg_conn):
    """Trigger 2 (ADR 0004): audit_event must block UPDATE and DELETE."""
    with pg_conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO audit_event (action, actor_ref, target_type, target_ref)
            VALUES ('TEST_EVENT', 'acct:1', 'ASSET', '1')
            RETURNING event_id;
            """
        )
        event_id = cur.fetchone()[0]

        with pytest.raises(psycopg.DatabaseError, match="append-only"):
            with pg_conn.transaction():
                cur.execute("UPDATE audit_event SET action = 'TAMPERED' WHERE event_id = %s;", (event_id,))

        with pytest.raises(psycopg.DatabaseError, match="append-only"):
            with pg_conn.transaction():
                cur.execute("DELETE FROM audit_event WHERE event_id = %s;", (event_id,))


def test_trg_estate_freeze_post_release(pg_conn):
    """Trigger 3 (ADR 0015): RELEASE_APPROVED estate freezes asset, ownership_share, and nomination."""
    with pg_conn.cursor() as cur:
        cur.execute("SELECT estate_id FROM estate_profile WHERE status = 'RELEASE_APPROVED' LIMIT 1;")
        estate_id = cur.fetchone()[0]

        with pytest.raises(psycopg.DatabaseError, match="frozen"):
            with pg_conn.transaction():
                cur.execute("UPDATE asset SET asset_type = 'FROZEN_TEST' WHERE estate_id = %s;", (estate_id,))

        with pytest.raises(psycopg.DatabaseError, match="frozen"):
            with pg_conn.transaction():
                cur.execute(
                    """
                    UPDATE ownership_share SET ownership_share = 50.00
                    WHERE asset_id IN (SELECT asset_id FROM asset WHERE estate_id = %s);
                    """,
                    (estate_id,),
                )

        with pytest.raises(psycopg.DatabaseError, match="frozen"):
            with pg_conn.transaction():
                cur.execute(
                    """
                    DELETE FROM nomination
                    WHERE asset_id IN (SELECT asset_id FROM asset WHERE estate_id = %s);
                    """,
                    (estate_id,),
                )


def test_trg_document_deletion_integrity(pg_conn):
    """Trigger 4 (ADR 0012): Deleting last document_asset link demotes asset to INCOMPLETE_DOCUMENTATION."""
    with pg_conn.cursor() as cur:
        cur.execute(
            """
            SELECT a.asset_id, e.owner_person_id
            FROM asset a
            JOIN estate_profile e ON e.estate_id = a.estate_id
            WHERE e.status = 'ACTIVE'
            LIMIT 1;
            """
        )
        asset_id, owner_person_id = cur.fetchone()

        cur.execute("DELETE FROM document_asset WHERE asset_id = %s;", (asset_id,))
        cur.execute("UPDATE asset SET documentation_status = 'READY' WHERE asset_id = %s;", (asset_id,))

        cur.execute(
            "INSERT INTO document (uploader_person_id, document_type) VALUES (%s, 'STATEMENT') RETURNING document_id;",
            (owner_person_id,),
        )
        doc_id = cur.fetchone()[0]
        cur.execute("INSERT INTO document_asset (document_id, asset_id) VALUES (%s, %s);", (doc_id, asset_id))

        cur.execute("DELETE FROM document WHERE document_id = %s;", (doc_id,))

        cur.execute("SELECT documentation_status FROM asset WHERE asset_id = %s;", (asset_id,))
        assert cur.fetchone()[0] == "INCOMPLETE_DOCUMENTATION"

        cur.execute(
            """
            SELECT COUNT(*) FROM audit_event
            WHERE action = 'ASSET_DEMOTED_INCOMPLETE_DOCS' AND target_ref = %s;
            """,
            (str(asset_id),),
        )
        assert cur.fetchone()[0] >= 1
