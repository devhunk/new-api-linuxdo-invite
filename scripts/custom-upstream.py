#!/usr/bin/env python3
"""Prepare and promote an official-release merge without dropping custom history."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import urllib.error
import urllib.request

OFFICIAL_REPOSITORY = "QuantumNous/new-api"
UPDATE_BRANCH = "upgrades/official-latest"
METADATA = "scripts/custom-upstream-version.json"


def git(*args, check=True):
    return subprocess.run(["git", *args], check=check, text=True, capture_output=True)


def api(path, method="GET", data=None):
    headers = {"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"}
    if os.getenv("GH_TOKEN"):
        headers["Authorization"] = "Bearer " + os.environ["GH_TOKEN"]
    request = urllib.request.Request("https://api.github.com/" + path, headers=headers, method=method,
                                     data=json.dumps(data).encode() if data is not None else None)
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


def output(**values):
    for name, value in values.items():
        line = f"{name}={str(value).lower() if isinstance(value, bool) else value}\n"
        if "GITHUB_OUTPUT" in os.environ:
            with open(os.environ["GITHUB_OUTPUT"], "a") as stream:
                stream.write(line)
        print(line, end="")


def validate_tag(value):
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}", value):
        raise ValueError("Official release has an unsupported tag")
    return value


def is_ancestor(older, newer):
    result = git("merge-base", "--is-ancestor", older, newer, check=False)
    if result.returncode not in (0, 1):
        raise RuntimeError(result.stderr)
    return result.returncode == 0


def prepare(mode):
    if git("status", "--porcelain").stdout.strip():
        raise RuntimeError("Preparation requires a clean working tree")
    git("fetch", "--no-tags", "origin", "+refs/heads/main:refs/remotes/origin/main")
    base = git("rev-parse", "origin/main").stdout.strip()
    if mode == "current":
        git("checkout", "--detach", base)
        output(changed=True, base_sha=base, candidate_sha=base, tag="current-main")
        return
    release = api(f"repos/{OFFICIAL_REPOSITORY}/releases/latest")
    if release.get("draft") or release.get("prerelease"):
        raise ValueError("The latest endpoint returned a draft or prerelease")
    # GitHub's Latest can intentionally refer to an RC tag; do not infer maturity from the name.
    tag = validate_tag(release.get("tag_name"))
    remote_ref = f"refs/remotes/upstream/releases/{tag}"
    git("fetch", "--no-tags", f"https://github.com/{OFFICIAL_REPOSITORY}.git",
        f"refs/tags/{tag}:{remote_ref}")
    upstream_sha = git("rev-parse", f"{remote_ref}^{{commit}}").stdout.strip()
    if is_ancestor(upstream_sha, base):
        output(changed=False, base_sha=base, candidate_sha=base, tag=tag)
        return
    previous = git("ls-remote", "--heads", "origin", UPDATE_BRANCH).stdout.strip()
    previous_sha = previous.split()[0] if previous else ""
    if previous_sha:
        git("fetch", "--no-tags", "origin", f"+refs/heads/{UPDATE_BRANCH}:refs/remotes/origin/{UPDATE_BRANCH}")
        saved = git("show", f"{previous_sha}:{METADATA}", check=False)
        if saved.returncode == 0:
            record = json.loads(saved.stdout)
            if record == {"tag": tag, "upstream_sha": upstream_sha, "base_sha": base} and is_ancestor(base, previous_sha):
                git("checkout", "--detach", previous_sha)
                output(changed=True, base_sha=base, candidate_sha=previous_sha, tag=tag)
                return
    git("checkout", "-B", UPDATE_BRANCH, base)
    merge = git("merge", "--no-ff", "--no-edit", upstream_sha, check=False)
    if merge.returncode:
        git("merge", "--abort", check=False)
        raise RuntimeError("Official release conflicts with custom changes; no remote branch or main was changed.\n" + merge.stderr)
    Path(METADATA).parent.mkdir(parents=True, exist_ok=True)
    Path(METADATA).write_text(json.dumps({"tag": tag, "upstream_sha": upstream_sha, "base_sha": base}, indent=2) + "\n")
    git("add", METADATA)
    git("commit", "-m", f"chore(upstream): record official release {tag}")
    candidate = git("rev-parse", "HEAD").stdout.strip()
    git("push", f"--force-with-lease=refs/heads/{UPDATE_BRANCH}:{previous_sha}", "origin", f"HEAD:refs/heads/{UPDATE_BRANCH}")
    output(changed=True, base_sha=base, candidate_sha=candidate, tag=tag)


def ensure_pr():
    repo = os.environ["GITHUB_REPOSITORY"]
    owner = repo.split("/")[0]
    metadata = json.loads(Path(METADATA).read_text())
    run_url = f"https://github.com/{repo}/actions/runs/{os.environ.get('GITHUB_RUN_ID', '')}"
    body = (
        "## 🔗 关联任务 / Related Issue\n"
        f"官方发布：https://github.com/{OFFICIAL_REPOSITORY}/releases/tag/{metadata['tag']}\n\n"
        "## 🚀 变更类型 / Type of change\n- [x] 其他：合并上游发布版本\n\n"
        "## 📝 变更描述 / Description\n"
        f"合并 `{metadata['tag']}`，保留人民币充值与 LinuxDO 邀请注册定制。自动化由 Codex AI-assisted 开发。\n\n"
        "## 📸 运行证明 / Proof of Work\n"
        f"基线：`{metadata['base_sha']}`。检查命令和结果见 [本次 Actions]({run_url})；以检查实际结果为准。\n\n"
        "## ✅ 提交前检查项 / Checklist\n"
        "- [ ] Custom validation 中后端、三种真实数据库、前端检查通过\n"
        "- [ ] 维护者已审阅升级内容；生产部署通过手动更新按钮单独触发\n"
    )
    changes = {"title": f"chore: upgrade New API to {metadata['tag']}", "body": body}
    pulls = api(f"repos/{repo}/pulls?state=open&base=main&head={owner}:{UPDATE_BRANCH}")
    if pulls:
        pull = api(f"repos/{repo}/pulls/{pulls[0]['number']}", "PATCH", changes)
    else:
        pull = api(f"repos/{repo}/pulls", "POST", dict(changes, head=UPDATE_BRANCH, base="main"))
    output(pr_number=pull["number"], pr_url=pull["html_url"])


def promote(base, candidate):
    for value in (base, candidate):
        if not re.fullmatch(r"[0-9a-f]{40}", value):
            raise ValueError("Expected a complete commit SHA")
    git("fetch", "--no-tags", "origin", "+refs/heads/main:refs/remotes/origin/main")
    actual = git("rev-parse", "origin/main").stdout.strip()
    if actual != base:
        raise RuntimeError("main changed while validation was running; rerun the update")
    if not is_ancestor(base, candidate):
        raise RuntimeError("The tested candidate does not retain main history")
    if candidate != base:
        # An explicit lease closes the race between the check above and the push.
        git("push", f"--force-with-lease=refs/heads/main:{base}", "origin", f"{candidate}:refs/heads/main")
    output(deploy_sha=candidate)


def report_status(sha, state):
    if not re.fullmatch(r"[0-9a-f]{40}", sha):
        raise ValueError("Expected a complete candidate SHA")
    repo = os.environ["GITHUB_REPOSITORY"]
    api(f"repos/{repo}/statuses/{sha}", "POST", {
        "state": state, "context": "Custom validation",
        "description": {"pending": "Candidate validation is running", "success": "Backend, databases and frontend passed",
                        "failure": "Candidate validation failed; do not merge", "error": "Candidate validation could not complete"}[state],
        "target_url": f"https://github.com/{repo}/actions/runs/{os.environ['GITHUB_RUN_ID']}",
    })

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest="command", required=True)
    prep = subparsers.add_parser("prepare")
    prep.add_argument("--mode", choices=["update", "current"], default="update")
    subparsers.add_parser("ensure-pr")
    status = subparsers.add_parser("status")
    status.add_argument("--sha", required=True)
    status.add_argument("--state", choices=["pending", "success", "failure", "error"], required=True)
    prom = subparsers.add_parser("promote")
    prom.add_argument("--base", required=True)
    prom.add_argument("--candidate", required=True)
    args = parser.parse_args()
    if args.command == "prepare":
        prepare(args.mode)
    elif args.command == "ensure-pr":
        ensure_pr()
    elif args.command == "status":
        report_status(args.sha, args.state)
    else:
        promote(args.base, args.candidate)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, RuntimeError, subprocess.CalledProcessError, urllib.error.URLError) as error:
        print(f"Update stopped: {error}", file=sys.stderr)
        sys.exit(1)
