def test_sp_execute_atomic_release_savepoints_and_checklists(pg_conn):
    with pg_conn.cursor() as cur:
        cur.execute("SELECT estate_id, owner_person_id FROM estate_profile WHERE status = 'ACTIVE' ORDER BY estate_id LIMIT 1;")
        estate_id, owner_person_id = cur.fetchone()

        cur.execute("SELECT institution_id FROM institution LIMIT 1;")
        inst_id = cur.fetchone()[0]

        cur.execute("SELECT p.person_id FROM person p JOIN account a USING (account_id) WHERE p.person_id <> %s AND a.role = 'CLAIMANT' ORDER BY p.person_id LIMIT 1;", (owner_person_id,))
        claimant_id = cur.fetchone()[0]

        # Reset estate to ACTIVE so we can test a fresh release
        cur.execute("UPDATE estate_profile SET status = 'PENDING_VERIFICATION' WHERE estate_id = %s;", (estate_id,))

        # 1. Ready + designated asset -> should be RELEASED
        cur.execute(
            """
            INSERT INTO asset (estate_id, institution_id, asset_type, account_mask, identifier_hash, documentation_status)
            VALUES (%s, %s, 'BANK_ACCOUNT', 'XXXX-1111', encode(digest('test_ready_1111', 'sha256'), 'hex'), 'READY')
            RETURNING asset_id;
            """,
            (estate_id, inst_id),
        )
        ready_asset_id = cur.fetchone()[0]
        cur.execute(
            "INSERT INTO designation (asset_id, claimant_person_id, claim_route) VALUES (%s, %s, 'NOMINEE');",
            (ready_asset_id, claimant_id),
        )

        # 2. Incomplete-docs + designated asset -> should be DEFERRED without aborting ready_asset_id
        cur.execute(
            """
            INSERT INTO asset (estate_id, institution_id, asset_type, account_mask, identifier_hash, documentation_status)
            VALUES (%s, %s, 'MUTUAL_FUND', 'XXXX-2222', encode(digest('test_def_2222', 'sha256'), 'hex'), 'INCOMPLETE_DOCUMENTATION')
            RETURNING asset_id;
            """,
            (estate_id, inst_id),
        )
        deferred_asset_id = cur.fetchone()[0]
        cur.execute(
            "INSERT INTO designation (asset_id, claimant_person_id, claim_route) VALUES (%s, %s, 'NOMINEE');",
            (deferred_asset_id, claimant_id),
        )

        # Create eligible PENDING + PASSED release_request
        cur.execute(
            "INSERT INTO document (uploader_person_id, document_type) VALUES (%s, 'DEATH_CERTIFICATE') RETURNING document_id;",
            (claimant_id,),
        )
        cert_doc_id = cur.fetchone()[0]

        cur.execute(
            """
            INSERT INTO release_request (
                claimant_person_id, estate_id, certificate_document_id,
                status, certificate_check_outcome, verified_at, verification_reference, veto_deadline_at
            )
            VALUES (%s, %s, %s, 'PENDING', 'PASSED', NOW(), 'test-verification', NOW() - INTERVAL '1 second')
            RETURNING request_id;
            """,
            (claimant_id, estate_id, cert_doc_id),
        )
        request_id = cur.fetchone()[0]

        cur.execute("CALL sp_execute_atomic_release(%s);", (request_id,))

        cur.execute(
            "SELECT outcome FROM asset_release_notice WHERE request_id = %s AND asset_id = %s;",
            (request_id, ready_asset_id),
        )
        assert cur.fetchone()[0] == "RELEASED"

        cur.execute(
            "SELECT outcome FROM asset_release_notice WHERE request_id = %s AND asset_id = %s;",
            (request_id, deferred_asset_id),
        )
        assert cur.fetchone()[0] == "DEFERRED"

        # Verify checklist items were auto-generated for the released asset's workflow
        cur.execute(
            """
            SELECT COUNT(*) FROM checklist_item ci
            JOIN workflow w ON w.workflow_id = ci.workflow_id
            JOIN asset_release_notice n ON n.notice_id = w.notice_id
            WHERE n.request_id = %s AND n.asset_id = %s;
            """,
            (request_id, ready_asset_id),
        )
        assert cur.fetchone()[0] >= 1