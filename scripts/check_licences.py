"""Fails if anything RestroFlow uses has a licence that could limit who owns or sells it.

Run it with the Python environment the server uses: python scripts/check_licences.py
"""

import json
import re
import sys
from importlib.metadata import distributions
from pathlib import Path

ALLOWED = {
    "0BSD", "Apache-2.0", "BlueOak-1.0.0", "BSD", "BSD-2-Clause", "BSD-3-Clause", "CC0-1.0", "ISC", "MIT", "MIT-0", "MIT-CMU",
    "OFL-1.1", "PSF-2.0", "Python-2.0",
}  # fmt: skip
# Looked at one by one. Both are used unchanged as separate packages, which their licences allow in a closed product.
REVIEWED = {
    "psycopg": "LGPL-3.0-only",
    "psycopg-binary": "LGPL-3.0-only",
    "lightningcss": "MPL-2.0",  # build tool only, never shipped
}
OLD_NAMES = {"Apache Software License": "Apache-2.0", "Apache License 2.0": "Apache-2.0", "BSD License": "BSD", "ISC License": "ISC", "MIT License": "MIT"}


def is_allowed(name, licence):
    base = "lightningcss" if name.startswith("lightningcss-") else name
    if REVIEWED.get(base) == licence:
        return True
    # "A OR B" lets us choose; "A AND B" asks for both.
    return any(
        all(part.strip(" ()") in ALLOWED for part in choice.split(" AND ")) for choice in re.split(r" OR ", licence) if choice
    )


def python_packages():
    for package in distributions():
        meta = package.metadata
        if meta["Name"] == "pip":
            continue
        classifiers = [c.split(" :: ")[-1] for c in meta.get_all("Classifier", []) if c.startswith("License ::")]
        yield meta["Name"], meta.get("License-Expression") or " AND ".join(OLD_NAMES.get(c, c) for c in classifiers) or OLD_NAMES.get(meta.get("License"), meta.get("License", ""))


def npm_packages():
    lock = json.loads((Path(__file__).parent.parent / "web/package-lock.json").read_text())
    for path, package in lock["packages"].items():
        if path:
            yield path.split("node_modules/")[-1], package.get("license", "")


def main():
    assert is_allowed("x", "MIT OR GPL-3.0") and is_allowed("x", "(MIT AND ISC)")
    assert not any(is_allowed("x", bad) for bad in ("", "AGPL-3.0-only", "GPL-3.0-or-later", "MIT AND GPL-2.0", "MPL-2.0", "UNLICENSED"))
    found = [("Python", *p) for p in python_packages()] + [("npm", *p) for p in npm_packages()]
    refused = [f"{kind}: {name}: {licence or 'no licence stated'}" for kind, name, licence in found if not is_allowed(name, licence)]
    print("\n".join(refused) or f"All {len(found)} packages have an accepted licence.")
    return bool(refused)


if __name__ == "__main__":
    sys.exit(main())
