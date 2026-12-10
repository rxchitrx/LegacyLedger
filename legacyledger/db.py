import atexit
from threading import Condition, Lock
from time import monotonic
from contextlib import contextmanager
import psycopg
from pymongo import MongoClient
from legacyledger import config

_mongo_client: MongoClient | None = None


class _PgPool:
    def __init__(self, dsn, max_size):
        self.dsn = dsn
        self.max_size = max_size
        self.condition = Condition()
        self.idle = []
        self.size = 0
        self.closed = False

    def acquire(self):
        deadline = monotonic() + 10
        with self.condition:
            while not self.closed:
                while self.idle:
                    conn = self.idle.pop()
                    if not conn.closed and not conn.broken:
                        return conn
                    conn.close()
                    self.size -= 1
                if self.size < self.max_size:
                    self.size += 1
                    break
                remaining = deadline - monotonic()
                if remaining <= 0:
                    raise psycopg.OperationalError("Timed out waiting for a database connection")
                self.condition.wait(remaining)
            else:
                raise psycopg.OperationalError("Database connection pool is closed")
        try:
            return psycopg.connect(self.dsn, connect_timeout=5)
        except BaseException:
            with self.condition:
                self.size -= 1
                self.condition.notify()
            raise

    def release(self, conn, reusable):
        with self.condition:
            if reusable and not self.closed and not conn.closed and not conn.broken:
                self.idle.append(conn)
            else:
                conn.close()
                self.size -= 1
            self.condition.notify()

    def close(self):
        with self.condition:
            self.closed = True
            for conn in self.idle:
                conn.close()
            self.size -= len(self.idle)
            self.idle.clear()
            self.condition.notify_all()


_pools = {}
_pool_lock = Lock()


@contextmanager
def get_pg_conn():
    dsn = config.PG_DSN
    with _pool_lock:
        pool = _pools.get(dsn)
        if pool is None:
            pool = _pools[dsn] = _PgPool(dsn, config.PG_POOL_MAX_SIZE)
    conn = pool.acquire()
    reusable = False
    try:
        try:
            yield conn
        except BaseException:
            try:
                conn.rollback()
            except psycopg.Error:
                pass
            else:
                reusable = True
            raise
        else:
            conn.commit()
            reusable = True
    finally:
        pool.release(conn, reusable)


@atexit.register
def close_pg_pools():
    with _pool_lock:
        for pool in _pools.values():
            pool.close()
        _pools.clear()


def get_mongo_db():
    global _mongo_client
    if _mongo_client is None:
        _mongo_client = MongoClient(config.MONGO_URI)
    return _mongo_client["legacyledger"]


def make_actor_ref(account_id: int | None) -> str | None:
    """Pseudonymous actor reference for human actions; NULL for system worker (ADR 0041)."""
    if account_id is None:
        return None
    return f"acct:{account_id}"


def write_audit(cur, action: str, actor_ref: str | None, target_type: str, target_ref: str) -> None:
    cur.execute(
        """
        INSERT INTO audit_event (action, actor_ref, target_type, target_ref)
        VALUES (%s, %s, %s, %s);
        """,
        (action, actor_ref, target_type, str(target_ref)),
    )
