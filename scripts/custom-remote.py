#!/usr/bin/env python3
"""Transfer the versioned deployment helper over authenticated SSH and run it."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile


def run_remote():
    required = ["DEPLOY_SSH_KEY", "DEPLOY_KNOWN_HOSTS", "DEPLOY_HOST", "DEPLOY_USER"]
    for name in required:
        if not os.environ.get(name):
            raise ValueError(f"Missing GitHub Secret {name}")
    host, user = os.environ["DEPLOY_HOST"], os.environ["DEPLOY_USER"]
    if not re.fullmatch(r"[A-Za-z0-9._-]+", host) or not re.fullmatch(r"[a-z_][a-z0-9_-]*", user):
        raise ValueError("Invalid SSH host/user")
    port = str(int(os.environ.get("DEPLOY_PORT") or "22"))
    with tempfile.TemporaryDirectory(prefix="new-api-ssh-") as temporary:
        private_key = Path(temporary) / "id"
        known_hosts = Path(temporary) / "known_hosts"
        private_key.write_text(os.environ["DEPLOY_SSH_KEY"].strip() + "\n")
        known_hosts.write_text(os.environ["DEPLOY_KNOWN_HOSTS"].strip() + "\n")
        private_key.chmod(0o600)
        known_hosts.chmod(0o600)
        options = ["-i", str(private_key), "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes",
                   "-o", "StrictHostKeyChecking=yes", "-o", f"UserKnownHostsFile={known_hosts}",
                   "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=4"]
        ssh = ["ssh", *options, "-p", port, f"{user}@{host}"]
        folder = subprocess.run([*ssh, "mktemp -d /tmp/new-api-update.XXXXXXXX"], check=True, text=True,
                                capture_output=True).stdout.strip()
        if not re.fullmatch(r"/tmp/new-api-update\.[A-Za-z0-9]+", folder):
            raise ValueError("Unexpected remote temporary directory")
        try:
            helper = Path(__file__).with_name("custom-deploy.py")
            subprocess.run(["scp", *options, "-P", port, str(helper), f"{user}@{host}:{folder}/deploy.py"], check=True)
            payload = {
                "action": os.environ.get("DEPLOY_ACTION", "deploy"),
                "image": os.environ.get("DEPLOY_IMAGE", ""),
                "version": os.environ.get("DEPLOY_VERSION", ""),
                "registry_user": os.environ.get("REGISTRY_USER", ""),
                "registry_token": os.environ.get("REGISTRY_TOKEN", ""),
                "compose_file": os.environ.get("DEPLOY_COMPOSE_FILE") or "/opt/ai-relay/compose.yaml",
                "service": os.environ.get("DEPLOY_SERVICE") or "new-api",
                "health_url": os.environ.get("DEPLOY_HEALTH_URL") or "http://127.0.0.1:3000/api/status",
            }
            subprocess.run([*ssh, f"sudo -n python3 {folder}/deploy.py"], input=json.dumps(payload), text=True, check=True)
        finally:
            subprocess.run([*ssh, f"rm -f {folder}/deploy.py && rmdir {folder}"], check=False)


if __name__ == "__main__":
    try:
        run_remote()
    except (ValueError, subprocess.CalledProcessError) as error:
        print(f"Remote deployment stopped: {error if isinstance(error, ValueError) else 'SSH or deployment command failed'}", file=sys.stderr)
        sys.exit(1)
