"""Postgres access for the worker. It connects directly as the least-privilege ios_worker role."""

from __future__ import annotations

import psycopg
from psycopg.rows import dict_row


def connect(url: str) -> psycopg.Connection:
    return psycopg.connect(url, row_factory=dict_row, autocommit=False, application_name="tweakdex-worker")
