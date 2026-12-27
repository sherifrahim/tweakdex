"""Database fixtures for integration tests.

Set TWEAKDEX_TEST_PG to an admin connection string for a Postgres 16 server (for example
postgresql://postgres:postgres@localhost:5432/postgres). Each test session creates a fresh
database, applies the real migrations, the worker role and the SQL fixtures, and drops it after.
Without the variable the integration tests are skipped, unless TWEAKDEX_REQUIRE_DB=1 (CI).
"""

from __future__ import annotations

import os
import subprocess
import uuid
from pathlib import Path

import psycopg
import pytest
from psycopg.conninfo import conninfo_to_dict, make_conninfo
from psycopg.rows import dict_row

ROOT = Path(__file__).resolve().parents[2]
SUPABASE = ROOT / "supabase"
WORKER_PASSWORD = "test-only-worker-password"


def _psql(url: str, *args: str) -> None:
    subprocess.run(["psql", url, "-X", "-q", "-v", "ON_ERROR_STOP=1", *args], check=True, capture_output=True, text=True)


@pytest.fixture(scope="session")
def database():
    admin = os.environ.get("TWEAKDEX_TEST_PG")
    if not admin:
        if os.environ.get("TWEAKDEX_REQUIRE_DB") == "1":
            pytest.fail("TWEAKDEX_TEST_PG is required in CI")
        pytest.skip("set TWEAKDEX_TEST_PG to run database integration tests")
    name = f"tweakdex_test_{uuid.uuid4().hex[:10]}"
    with psycopg.connect(admin, autocommit=True) as conn:
        conn.execute(f"create database \"{name}\" encoding 'UTF8' template template0")
    url = make_conninfo(admin, dbname=name)
    try:
        _psql(url, "-f", str(SUPABASE / "tests" / "shim.sql"))
        for migration in sorted((SUPABASE / "migrations").glob("*.sql")):
            _psql(url, "-f", str(migration))
        _psql(url, "-v", f"worker_password='{WORKER_PASSWORD}'", "-f", str(SUPABASE / "roles" / "worker_role.sql"))
        _psql(url, "-f", str(SUPABASE / "seed.sql"))
        _psql(url, "-f", str(SUPABASE / "tests" / "fixtures.sql"))
        params = conninfo_to_dict(url)
        params.update(user="ios_worker", password=WORKER_PASSWORD)
        yield {"admin": url, "worker": make_conninfo(**params)}
    except subprocess.CalledProcessError as exc:
        pytest.fail(f"database setup failed: {exc.stderr}")
    finally:
        with psycopg.connect(admin, autocommit=True) as conn:
            conn.execute(f'drop database if exists "{name}" with (force)')


@pytest.fixture
def admin_conn(database):
    with psycopg.connect(database["admin"], autocommit=True, row_factory=dict_row) as conn:
        yield conn


@pytest.fixture
def worker_conn(database):
    with psycopg.connect(database["worker"], row_factory=dict_row) as conn:
        yield conn
