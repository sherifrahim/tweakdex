"""An S3-compatible emulator for tests: moto's server, started in-process on a free port.

Set TWEAKDEX_TEST_S3 to an endpoint URL to use an external emulator instead (for example MinIO).
Without moto or the variable, S3 tests are skipped unless TWEAKDEX_REQUIRE_S3=1 (CI).
"""

from __future__ import annotations

import os
import uuid

import pytest

from tweakdex_worker.config import Settings

ACCESS_KEY = "test-access-key"
SECRET_KEY = "test-secret-key"


@pytest.fixture(scope="session")
def s3_endpoint():
    external = os.environ.get("TWEAKDEX_TEST_S3")
    if external:
        yield external
        return
    try:
        from moto.server import ThreadedMotoServer
    except ImportError:
        if os.environ.get("TWEAKDEX_REQUIRE_S3") == "1":
            pytest.fail("moto[server] or TWEAKDEX_TEST_S3 is required in CI")
        pytest.skip("install moto[server] or set TWEAKDEX_TEST_S3 to run S3 storage tests")
    server = ThreadedMotoServer(ip_address="127.0.0.1", port=0, verbose=False)
    server.start()
    host, port = server.get_host_and_port()
    try:
        yield f"http://{host}:{port}"
    finally:
        server.stop()


@pytest.fixture
def s3_settings(s3_endpoint):
    """Settings with two fresh, private buckets, so tests never share objects."""
    import boto3

    suffix = uuid.uuid4().hex[:8]
    settings = Settings(
        database_url="unused", worker_id="test", storage_backend="s3", s3_endpoint_url=s3_endpoint,
        s3_region="us-east-1", s3_access_key_id=ACCESS_KEY, s3_secret_access_key=SECRET_KEY,
        s3_bucket_quarantine=f"quarantine-{suffix}", s3_bucket_artifacts=f"artifacts-{suffix}",
    )
    client = boto3.client("s3", endpoint_url=s3_endpoint, region_name="us-east-1",
                          aws_access_key_id=ACCESS_KEY, aws_secret_access_key=SECRET_KEY)
    for bucket in (settings.s3_bucket_quarantine, settings.s3_bucket_artifacts):
        client.create_bucket(Bucket=bucket)
    settings.__dict__["_client"] = client  # frozen dataclass: tests reach the raw client through this
    return settings
