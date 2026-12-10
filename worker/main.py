import argparse
import logging
import time
import psycopg

from legacyledger.config import DEMO_AUTO_VERIFY, LAPSE_DAYS
from legacyledger.db import get_pg_conn
from legacyledger.storage.proof_cleanup import retry_claimant_proof_cleanup

logging.basicConfig(level=logging.INFO, format="%(asctime)s [worker] %(levelname)s %(message)s")
log = logging.getLogger("legacyledger.worker")


def process_due_releases() -> int:
    """Finds expired veto windows and triggers sp_execute_atomic_release (ADR 0013, 0034)."""
    processed = 0
    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT request_id
            FROM release_request
            WHERE status = 'PENDING'
              AND certificate_check_outcome = 'PASSED'
              AND verified_at IS NOT NULL
              AND demo_verification AND %s
              AND veto_deadline_at IS NOT NULL
              AND veto_deadline_at <= NOW()
            ORDER BY request_id;
            """,
            (DEMO_AUTO_VERIFY,),
        )
        due_ids = [row[0] for row in cur.fetchall()]

    for req_id in due_ids:
        try:
            with get_pg_conn() as conn, conn.cursor() as cur:
                cur.execute(
                    "SELECT e.estate_id FROM estate_profile e JOIN release_request r USING (estate_id) "
                    "WHERE r.request_id = %s FOR UPDATE OF e",
                    (req_id,),
                )
                cur.execute("SELECT status FROM release_request WHERE request_id = %s", (req_id,))
                row = cur.fetchone()
                if not row or row[0] != "PENDING":
                    continue
                cur.execute("CALL sp_execute_atomic_release(%s);", (req_id,))
                cur.execute("SELECT status FROM release_request WHERE request_id = %s", (req_id,))
                if cur.fetchone()[0] == "APPROVED":
                    processed += 1
        except psycopg.Error as exc:
            log.error("Failed to release request %s: %s", req_id, exc)
    return processed


def process_claim_lifecycle() -> tuple[int, int]:
    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            WITH lapsed AS (
                UPDATE workflow
                SET status = 'LAPSED', lapse_reason = %s, updated_at = NOW()
                WHERE status IN ('PENDING', 'IN_PROGRESS', 'SUBMITTED_TO_INSTITUTION')
                  AND updated_at <= NOW() - %s * INTERVAL '1 day'
                RETURNING workflow_id
            ), permissions AS (
                UPDATE workflow_permission wp SET access_mode = 'READ_ONLY'
                FROM lapsed WHERE wp.workflow_id = lapsed.workflow_id
            )
            INSERT INTO audit_event (action, target_type, target_ref)
            SELECT 'WORKFLOW_LAPSED', 'WORKFLOW', workflow_id::text FROM lapsed
            """,
            (f"No activity for {LAPSE_DAYS} days", LAPSE_DAYS),
        )
        lapsed_count = cur.rowcount
        cur.execute(
            """
            WITH archived AS (
                UPDATE estate_profile e SET status = 'ARCHIVED'
                WHERE e.status = 'RELEASE_APPROVED'
                  AND EXISTS (
                      SELECT 1 FROM release_request r JOIN asset_release_notice n USING (request_id)
                      JOIN workflow w USING (notice_id)
                      WHERE r.estate_id = e.estate_id AND r.status = 'APPROVED'
                  )
                  AND NOT EXISTS (
                      SELECT 1 FROM release_request r JOIN asset_release_notice n USING (request_id)
                      LEFT JOIN workflow w USING (notice_id)
                      WHERE r.estate_id = e.estate_id AND r.status = 'APPROVED'
                        AND (n.outcome = 'DEFERRED' OR w.workflow_id IS NULL
                             OR w.status NOT IN ('SETTLED', 'LAPSED', 'WITHDRAWN'))
                  )
                RETURNING estate_id
            )
            INSERT INTO audit_event (action, target_type, target_ref)
            SELECT 'ESTATE_ARCHIVED', 'ESTATE_PROFILE', estate_id::text FROM archived
            """
        )
        return lapsed_count, cur.rowcount


def cleanup_auth_state() -> tuple[int, int]:
    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute("DELETE FROM user_session WHERE expires_at <= NOW()")
        sessions = cur.rowcount
        cur.execute("DELETE FROM login_attempt WHERE attempted_at <= NOW() - INTERVAL '1 day'")
        return sessions, cur.rowcount


def run_once() -> None:
    count = process_due_releases()
    lapsed, archived = process_claim_lifecycle()
    retry_claimant_proof_cleanup()
    sessions, attempts = cleanup_auth_state()
    log.info(
        "Poll cycle complete (released=%d, lapsed=%d, archived=%d, expired_sessions=%d, stale_login_attempts=%d)",
        count, lapsed, archived, sessions, attempts,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="LegacyLedger background veto-expiry & lifecycle worker")
    parser.add_argument("--interval", type=int, default=10, help="Polling interval in seconds (default: 10)")
    parser.add_argument("--once", action="store_true", help="Run a single poll cycle and exit")
    args = parser.parse_args()

    if args.once:
        run_once()
        return

    log.info("Starting LegacyLedger worker (poll interval=%ds)", args.interval)
    while True:
        try:
            run_once()
        except Exception as exc:
            log.exception("Worker poll error: %s", exc)
        time.sleep(args.interval)


if __name__ == "__main__":
    main()
