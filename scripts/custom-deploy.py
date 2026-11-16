#!/usr/bin/env python3
"""Update only the New API Compose service after a consistent SQLite backup."""
from contextlib import closing
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.error
import urllib.request


def command(*args, **kwargs):
    return subprocess.run(args, check=True, capture_output=True, text=True, **kwargs).stdout.strip()


def write_json(path, value):
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(value, indent=2) + "\n")
    temporary.chmod(0o600)
    temporary.replace(path)


def schema_hashes(files):
    result = {}
    for path in files:
        with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as database:
            rows = database.execute("SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name").fetchall()
        result[str(path)] = hashlib.sha256(json.dumps(rows).encode()).hexdigest()
    return result


def wait_for_version(url, expected_version):
    deadline = time.monotonic() + 120
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=5) as response:
                data = json.load(response)
            if data.get("success") is True and data.get("data", {}).get("version") == expected_version:
                return
        except (OSError, ValueError, urllib.error.URLError):
            pass
        time.sleep(3)
    raise RuntimeError("New API did not report the expected healthy version within 120 seconds")


def deploy(config):
    if os.geteuid() != 0:
        raise RuntimeError("Run the deployment script using sudo -n python3")
    action = config.get("action", "deploy")
    if action not in ("deploy", "rollback"):
        raise ValueError("Unknown deployment action")
    compose_file = Path(config.get("compose_file", "/opt/ai-relay/compose.yaml")).resolve(strict=True)
    service = config.get("service", "new-api")
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}", service):
        raise ValueError("Invalid Compose service")
    directory = compose_file.parent
    state_path = directory / ".custom-new-api-state.json"
    override = directory / ".custom-new-api-image.json"
    with open(directory / ".custom-new-api-update.lock", "w") as lock_stream:
        fcntl.flock(lock_stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        compose = ["docker", "compose", "--project-directory", str(directory), "-f", str(compose_file)]
        if override.exists():
            compose += ["-f", str(override)]
        compose_config = json.loads(command(*compose, "config", "--format", "json"))
        if service not in compose_config["services"]:
            raise ValueError("Configured New API service does not exist")
        environment = compose_config["services"][service].get("environment", {})
        # Never mistake an external database for SQLite and back up only local files.
        for name in ("SQL_DSN", "LOG_SQL_DSN"):
            if str(environment.get(name) or "").strip():
                raise RuntimeError(f"{name} uses an external database. A verified database-specific backup integration is required before deployment.")
        container_ids = command(*compose, "ps", "--all", "-q", service).splitlines()
        if len(container_ids) != 1:
            raise RuntimeError("Expected exactly one existing New API container")
        inspection = json.loads(command("docker", "inspect", container_ids[0]))[0]
        old_image = inspection["Image"]  # Local immutable image ID also works for the first custom deployment.
        old_image_info = json.loads(command("docker", "image", "inspect", old_image))[0]
        old_image = next(iter(old_image_info.get("RepoDigests") or []), old_image)
        data_mount = next((entry for entry in inspection["Mounts"] if entry["Destination"] == "/data"), None)
        if data_mount is None:
            raise RuntimeError("New API /data is not a persistent mount; deployment stopped")
        data_dir = Path(data_mount["Source"]).resolve(strict=True)
        database_files = sorted(data_dir.glob("*.db"))
        if not database_files:
            raise RuntimeError("No existing SQLite database was found under the persistent /data mount")
        for entry in inspection["Mounts"]:
            if entry["Destination"] not in ("/data", "/app/logs"):
                raise RuntimeError("Unexpected service mount; review its backup requirements before updating")
        state = json.loads(state_path.read_text()) if state_path.exists() else None
        if action == "rollback":
            if not state or not state.get("previous_image"):
                raise RuntimeError("No previous deployment is recorded")
            if state["schema_before"] != state["schema_after"]:
                raise RuntimeError("The previous upgrade changed the database schema. Restore a reviewed backup manually; automatic database overwrites are disabled.")
            if schema_hashes(database_files) != state["schema_after"]:
                raise RuntimeError("Database schema changed after deployment; automatic rollback stopped")
            image = state["previous_image"]
            version = state["previous_version"]
        else:
            image = config.get("image", "")
            version = config.get("version", "")
            if not re.fullmatch(r"ghcr\.io/[a-z0-9_.-]+/new-api@sha256:[0-9a-f]{64}", image):
                raise ValueError("Deployment requires an immutable private new-api GHCR image digest")
            if not re.fullmatch(r"[A-Za-z0-9._+-]{1,160}", version):
                raise ValueError("Invalid expected version")
        if action == "deploy" and old_image == image:
            print("The requested immutable image is already installed; nothing changed.")
            return
        # Registry credentials exist only in a temporary root-owned directory during this pull.
        with tempfile.TemporaryDirectory(prefix="new-api-registry-") as registry_directory:
            docker_env = dict(os.environ, DOCKER_CONFIG=registry_directory)
            if action == "deploy":
                token = config.get("registry_token", "")
                user = config.get("registry_user", "")
                if not token or not user:
                    raise ValueError("Private registry credentials are missing")
                command("docker", "login", "ghcr.io", "--username", user, "--password-stdin", input=token, env=docker_env)
                command("docker", "pull", image, env=docker_env)
            else:
                # The old image was retained locally; rollback does not need expiring registry tokens.
                command("docker", "image", "inspect", image)
        previous_version = "unknown"
        try:
            with urllib.request.urlopen(config.get("health_url", "http://127.0.0.1:3000/api/status"), timeout=5) as response:
                previous_version = str(json.load(response).get("data", {}).get("version", "unknown"))
        except (OSError, ValueError):
            raise RuntimeError("Current New API health/version check failed before deployment")
        stamp = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime()) + "-" + str(os.getpid()) + "-" + str(time.monotonic_ns())
        backup = directory / "backups" / "new-api" / stamp
        backup.mkdir(mode=0o700, parents=True)
        backup.chmod(0o700)
        shutil.copy2(compose_file, backup / "compose.yaml")
        for filename in (".env", ".custom-new-api-image.json", ".custom-new-api-state.json"):
            source = directory / filename
            if source.exists():
                shutil.copy2(source, backup / filename)
        stopped = False
        replaced = False
        before = None
        try:
            command(*compose, "stop", "--timeout", "30", service)
            stopped = True
            before = schema_hashes(database_files)
            with tarfile.open(backup / "data.tar.gz", "w:gz") as archive:
                archive.add(data_dir, arcname="data", recursive=True)
            # Read every SQLite database in the snapshot and prove its integrity before replacement.
            for path in database_files:
                with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as database:
                    if database.execute("PRAGMA quick_check").fetchone()[0] != "ok":
                        raise RuntimeError("SQLite integrity check failed; deployment stopped")
            write_json(backup / "manifest.json", {"previous_image": old_image, "previous_version": previous_version,
                       "target_image": image, "target_version": version, "schema_before": before, "data_directory": str(data_dir)})
            write_json(override, {"services": {service: {"image": image, "pull_policy": "never"}}})
            replaced = True
            next_compose = ["docker", "compose", "--project-directory", str(directory), "-f", str(compose_file), "-f", str(override)]
            command(*next_compose, "up", "-d", "--no-deps", "--no-build", service)
            wait_for_version(config.get("health_url", "http://127.0.0.1:3000/api/status"), version)
            after = schema_hashes(database_files)
            write_json(state_path, {"current_image": image, "current_version": version, "previous_image": old_image,
                       "previous_version": previous_version, "backup": str(backup), "schema_before": before, "schema_after": after})
            print(f"New API is healthy at version {version}. Backup: {backup}")
        except Exception:
            if stopped:
                if replaced:
                    # Stop new code before inspecting schema, so migrations cannot race recovery.
                    command("docker", "compose", "--project-directory", str(directory), "-f", str(compose_file), "-f", str(override),
                            "stop", "--timeout", "30", service)
                if replaced and before is not None and schema_hashes(database_files) != before:
                    print(f"Schema changed: automatic image/database rollback stopped. Review backup {backup}.", file=sys.stderr)
                elif replaced:
                    # Restore the actual immutable old image, even if its original tag has moved.
                    write_json(override, {"services": {service: {"image": old_image, "pull_policy": "never"}}})
                    command("docker", "compose", "--project-directory", str(directory), "-f", str(compose_file), "-f", str(override),
                            "up", "-d", "--no-deps", "--no-build", service)
                    print("Previous immutable image restored; persistent data was not overwritten.", file=sys.stderr)
                else:
                    command(*compose, "up", "-d", "--no-deps", "--no-build", service)
                    print("Previous service configuration restored; persistent data was not overwritten.", file=sys.stderr)
            raise

if __name__ == "__main__":
    try:
        deploy(json.load(sys.stdin))
    except Exception as error:
        # Commands may contain private DB configuration: never print their captured output.
        print(f"Deployment stopped: {type(error).__name__}: {error if not isinstance(error, subprocess.CalledProcessError) else 'a required command failed'}", file=sys.stderr)
        sys.exit(1)
