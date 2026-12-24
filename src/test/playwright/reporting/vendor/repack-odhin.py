"""Rebuild the test-only Odhín archive from the verified npm release."""

import base64
import gzip
import hashlib
import io
import json
import sys
import tarfile
from pathlib import Path


EXPECTED_INTEGRITY = (
    "rpg55UCggKjWfNqq9f6wl+w7z7AOfY0RqhBsQb7z9g9Cco2HPNK2wTLpUs12QSeiSGX43JcimASntapAh9DOjA=="
)
RUNTIME_DEPENDENCIES = (
    "ansi-to-html",
    "express",
    "fs-extra",
    "lodash",
    "open",
    "picocolors",
    "portfinder",
    "serve-static",
)


def repack(source, destination):
    archive = source.read_bytes()
    integrity = base64.b64encode(hashlib.sha512(archive).digest()).decode("ascii")
    if integrity != EXPECTED_INTEGRITY:
        raise SystemExit("Source archive does not match npm's Odhín 1.1.8 integrity")

    output = io.BytesIO()
    with tarfile.open(fileobj=io.BytesIO(archive), mode="r:gz") as original:
        with tarfile.open(fileobj=output, mode="w") as repacked:
            for entry in original:
                body = original.extractfile(entry)
                if entry.name == "package/package.json":
                    manifest = json.load(body)
                    manifest["dependencies"] = {
                        name: manifest["dependencies"][name] for name in RUNTIME_DEPENDENCIES
                    }
                    payload = (json.dumps(manifest, indent=2) + "\n").encode("utf-8")
                    entry.size = len(payload)
                    body = io.BytesIO(payload)
                repacked.addfile(entry, body)
    destination.write_bytes(gzip.compress(output.getvalue(), mtime=0))


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage: python3 repack-odhin.py <upstream.tgz> <output.tgz>")
    repack(Path(sys.argv[1]), Path(sys.argv[2]))
