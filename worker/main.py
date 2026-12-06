import argparse
import logging
import time
import psycopg

from legacyledger.db import get_pg_conn, write_audit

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
              AND veto_deadline_at IS NOT NULL
              AND veto_deadline_at <= NOW()
            ORDER BY request_id;
            """
        )
        due_ids = [row[0] for row in cur.fetchall()]

    for req_id in due_ids:
        try:
            with get_pg_conn() as conn, conn.cursor() as cur:
                cur.execute("CALL sp_execute_atomic_release(%s);", (req_id,))
                conn.commit()
            log.info("Executed sp_execute_atomic_release(%s)", req_id)
            processed += 1
        except psycopg.Error as exc:
            log.error("Failed to release request %s: %s", req_id, exc)
    return processed


def run_once() -> None:
    count = process_due_releases()
    log.info("Poll cycle complete (released=%d)", count)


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
