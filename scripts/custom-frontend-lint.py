#!/usr/bin/env python3
"""Lint every customized JS/TS file against the recorded official release."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys

SCRIPT_EXTENSIONS = {".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"}


def changed_frontend_files(upstream_sha, repository):
    if not re.fullmatch(r"[0-9a-f]{40}", upstream_sha):
        raise ValueError("The recorded upstream_sha must be a complete commit SHA")
    subprocess.run(["git", "cat-file", "-e", upstream_sha + "^{commit}"], cwd=repository, check=True)
    subprocess.run(["git", "merge-base", "--is-ancestor", upstream_sha, "HEAD"], cwd=repository, check=True)
    result = subprocess.run(
        ["git", "diff", "--name-only", "-z", "--diff-filter=ACMR", upstream_sha, "HEAD", "--", "web"],
        cwd=repository, check=True, capture_output=True,
    )
    paths = [os.fsdecode(value) for value in result.stdout.split(b"\0") if value]
    return [path.removeprefix("web/") for path in paths
            if path.startswith("web/") and Path(path).suffix.lower() in SCRIPT_EXTENSIONS]


def main():
    repository = Path(__file__).resolve().parent.parent
    metadata = json.loads((repository / "scripts/custom-upstream-version.json").read_text())
    paths = changed_frontend_files(metadata["upstream_sha"], repository)
    if not paths:
        print("No customized frontend JS/TS files differ from the recorded official release.")
        return
    print(f"Linting {len(paths)} customized frontend JS/TS files against the recorded official release.", flush=True)
    # Pass filenames as arguments after -- so even unusual names cannot become options or shell code.
    subprocess.run(["bun", "node_modules/.bin/oxlint", "-c", ".oxlintrc.json", "--", *paths],
                   cwd=repository / "web", check=True)


if __name__ == "__main__":
    try:
        main()
    except (KeyError, ValueError, OSError, subprocess.CalledProcessError) as error:
        print(f"Custom frontend lint stopped: {error}", file=sys.stderr)
        sys.exit(1)
