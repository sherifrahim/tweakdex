import hashlib
from typing import BinaryIO

CHUNK = 1024 * 1024


def sha256_stream(stream: BinaryIO, max_bytes: int | None = None) -> tuple[str, int]:
    """Returns (hex digest, bytes read). Raises ValueError if the stream exceeds max_bytes."""
    digest = hashlib.sha256()
    total = 0
    while True:
        chunk = stream.read(CHUNK)
        if not chunk:
            break
        total += len(chunk)
        if max_bytes is not None and total > max_bytes:
            raise ValueError("stream exceeds size limit")
        digest.update(chunk)
    return digest.hexdigest(), total
