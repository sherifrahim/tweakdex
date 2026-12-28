"""S3Storage against an S3-compatible emulator. No real bucket or credential is used."""

from __future__ import annotations

import pytest

from s3emulator import s3_endpoint, s3_settings  # noqa: F401 - pytest fixtures
from tweakdex_worker.config import Settings
from tweakdex_worker.errors import JobError, NotConfigured
from tweakdex_worker.storage import S3Storage, storage_from_settings


def test_read_size_copy_delete(s3_settings):
    raw = s3_settings.__dict__["_client"]
    raw.put_object(Bucket=s3_settings.s3_bucket_quarantine, Key="uploads/u/a.ipa", Body=b"PK package bytes")
    store = storage_from_settings(s3_settings)
    assert isinstance(store, S3Storage)
    with store.open("quarantine", "uploads/u/a.ipa") as stream:
        assert stream.read() == b"PK package bytes"
    assert store.size("quarantine", "uploads/u/a.ipa") == 16
    assert store.size("artifacts", "packages/aa/missing.ipa") is None

    store.copy("quarantine", "uploads/u/a.ipa", "artifacts", "packages/aa/a.ipa")
    with store.open("artifacts", "packages/aa/a.ipa") as stream:
        assert stream.read() == b"PK package bytes"
    store.delete("quarantine", "uploads/u/a.ipa")
    assert store.size("quarantine", "uploads/u/a.ipa") is None


def test_missing_objects_and_bad_keys(s3_settings):
    store = storage_from_settings(s3_settings)
    with pytest.raises(JobError) as info:
        store.open("quarantine", "uploads/none.ipa")
    assert info.value.code == "storage_missing"
    with pytest.raises(JobError) as info:
        store.copy("quarantine", "uploads/none.ipa", "artifacts", "packages/x.ipa")
    assert info.value.code == "storage_missing"
    for bad in ("../escape", "/abs", "a/../b", ""):
        with pytest.raises(JobError):
            store.open("quarantine", bad)
    with pytest.raises(JobError):
        store.open("media", "x")


def test_s3_needs_credentials():
    with pytest.raises(NotConfigured):
        storage_from_settings(Settings(database_url="unused", worker_id="t", storage_backend="s3"))
    with pytest.raises(NotConfigured):
        storage_from_settings(Settings(database_url="unused", worker_id="t", storage_backend="none"))


def test_settings_never_print_secrets():
    text = repr(Settings(database_url="postgresql://w:pw@h/db", worker_id="t", s3_secret_access_key="sekrit",
                         virustotal_api_key="vt-key"))
    assert "sekrit" not in text and "vt-key" not in text and "pw@" not in text
