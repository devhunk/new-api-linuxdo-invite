#!/usr/bin/env python3
"""Offline regressions for history-preserving updates and deployment recovery."""
import contextlib
from contextlib import closing
import importlib.util
import io
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from unittest import mock


sys.dont_write_bytecode = True

def load(name):
    specification = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + ".py"))
    module = importlib.util.module_from_spec(specification)
    specification.loader.exec_module(module)
    return module


upstream = load("custom-upstream")
deployment = load("custom-deploy")
frontend_lint = load("custom-frontend-lint")


class UpstreamUpdateTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.old_cwd = Path.cwd()
        self.addCleanup(os.chdir, self.old_cwd)
        self.environment = mock.patch.dict(os.environ, {
            "GIT_AUTHOR_NAME": "Pipeline test", "GIT_AUTHOR_EMAIL": "test@example.invalid",
            "GIT_COMMITTER_NAME": "Pipeline test", "GIT_COMMITTER_EMAIL": "test@example.invalid",
        })
        self.environment.start()
        self.addCleanup(self.environment.stop)
        self.git("init", "-b", "main", str(self.root / "official"))
        os.chdir(self.root / "official")
        Path("official.txt").write_text("base\n")
        self.git("add", ".")
        self.git("commit", "-m", "base")
        self.git("tag", "v1")
        self.git("clone", "--bare", str(self.root / "official"), str(self.root / "origin.git"))
        self.git("clone", str(self.root / "origin.git"), str(self.root / "custom"))
        os.chdir(self.root / "custom")
        Path("custom.txt").write_text("custom feature\n")
        self.git("add", ".")
        self.git("commit", "-m", "custom feature")
        self.git("push", "origin", "main")
        self.base = self.git("rev-parse", "HEAD")
        self.real_git = upstream.git
        self.git_mock = mock.patch.object(upstream, "git", side_effect=self.route_git)
        self.git_mock.start()
        self.addCleanup(self.git_mock.stop)
        self.api_mock = mock.patch.object(upstream, "api", return_value={"tag_name": "v2", "draft": False, "prerelease": False})
        self.api_mock.start()
        self.addCleanup(self.api_mock.stop)
        self.silence = contextlib.redirect_stdout(io.StringIO())
        self.silence.__enter__()
        self.addCleanup(self.silence.__exit__, None, None, None)

    @staticmethod
    def git(*args):
        return subprocess.run(["git", *args], check=True, capture_output=True, text=True).stdout.strip()

    def route_git(self, *args, **kwargs):
        return self.real_git(*(str(self.root / "official") if value == "https://github.com/QuantumNous/new-api.git" else value for value in args), **kwargs)

    def release(self, conflict=False):
        current = Path.cwd()
        os.chdir(self.root / "official")
        Path("official.txt").write_text("official upgrade\n")
        self.git("add", ".")
        self.git("commit", "-m", "official release")
        self.git("tag", "v2")
        os.chdir(current)
        if conflict:
            Path("official.txt").write_text("custom conflicting change\n")
            self.git("add", ".")
            self.git("commit", "-m", "custom conflict")
            self.git("push", "origin", "main")
            self.base = self.git("rev-parse", "HEAD")

    def test_no_new_release_changes_no_remote_branch(self):
        self.api_mock.stop()
        with mock.patch.object(upstream, "api", return_value={"tag_name": "v1"}):
            upstream.prepare("update")
        self.assertEqual(self.git("rev-parse", "HEAD"), self.base)
        self.assertEqual(self.git("ls-remote", "--heads", "origin", upstream.UPDATE_BRANCH), "")

    def test_upgrade_preserves_custom_commits_and_reuses_existing_candidate(self):
        self.release()
        upstream.prepare("update")
        candidate = self.git("rev-parse", "HEAD")
        self.assertTrue(upstream.is_ancestor(self.base, candidate))
        self.assertEqual(Path("official.txt").read_text(), "official upgrade\n")
        self.assertEqual(Path("custom.txt").read_text(), "custom feature\n")
        upstream.prepare("update")
        self.assertEqual(self.git("rev-parse", "HEAD"), candidate)
        self.assertEqual(self.git("rev-parse", "origin/main"), self.base)

    def test_merge_conflict_leaves_main_and_remote_upgrade_branch_unchanged(self):
        self.release(conflict=True)
        with self.assertRaisesRegex(RuntimeError, "conflicts"):
            upstream.prepare("update")
        self.assertEqual(self.git("rev-parse", "origin/main"), self.base)
        self.assertEqual(self.git("ls-remote", "--heads", "origin", upstream.UPDATE_BRANCH), "")
        self.assertFalse(Path(".git/MERGE_HEAD").exists())

    def test_promote_rejects_main_advance_after_validation(self):
        self.release()
        upstream.prepare("update")
        candidate = self.git("rev-parse", "HEAD")
        self.git("checkout", "main")
        Path("later.txt").write_text("new independent work\n")
        self.git("add", ".")
        self.git("commit", "-m", "main advanced")
        self.git("push", "origin", "main")
        new_main = self.git("rev-parse", "HEAD")
        with self.assertRaisesRegex(RuntimeError, "main changed"):
            upstream.promote(self.base, candidate)
        self.assertEqual(self.git("rev-parse", "origin/main"), new_main)

    def test_release_api_failure_does_not_change_main_or_create_an_update_branch(self):
        failure = upstream.urllib.error.HTTPError(
            "https://api.github.com/repos/QuantumNous/new-api/releases/latest", 401, "Unauthorized", {}, None)
        self.addCleanup(failure.close)
        with mock.patch.object(upstream, "api", side_effect=failure):
            with self.assertRaises(upstream.urllib.error.HTTPError):
                upstream.prepare("update")
        self.assertEqual(self.git("rev-parse", "origin/main"), self.base)
        self.assertEqual(self.git("ls-remote", "--heads", "origin", upstream.UPDATE_BRANCH), "")

    def test_promote_fast_forwards_exact_tested_commit(self):
        self.release()
        upstream.prepare("update")
        candidate = self.git("rev-parse", "HEAD")
        upstream.promote(self.base, candidate)
        self.assertEqual(self.git("ls-remote", "origin", "refs/heads/main").split()[0], candidate)


class FrontendLintTests(unittest.TestCase):
    def test_diff_filters_to_relative_js_ts_paths_and_preserves_unusual_names(self):
        files = b"web/src/auth.tsx\0web/src/tool.js\0web/src/helpers.mjs\0web/src/test.cjs\0web/-option.ts\0web/src/space name.jsx\0web/src/$(echo unsafe).ts\0web/src/style.css\0web/src/translations.json\0model/user.go\0"
        with mock.patch.object(frontend_lint.subprocess, "run", return_value=mock.Mock(stdout=files)) as process:
            result = frontend_lint.changed_frontend_files("a" * 40, Path("/repo"))
        self.assertEqual(result, ["src/auth.tsx", "src/tool.js", "src/helpers.mjs", "src/test.cjs", "-option.ts", "src/space name.jsx", "src/$(echo unsafe).ts"])
        self.assertEqual(process.call_args_list[-1].args[0], [
            "git", "diff", "--name-only", "-z", "--diff-filter=ACMR", "a" * 40, "HEAD", "--", "web"])

    def test_invalid_baseline_cannot_become_a_git_option(self):
        with mock.patch.object(frontend_lint.subprocess, "run") as process:
            with self.assertRaises(ValueError):
                frontend_lint.changed_frontend_files("--help", Path("/repo"))
        process.assert_not_called()

    def test_oxlint_receives_filenames_after_option_terminator_without_a_shell(self):
        unusual = ["-option.ts", "src/$(echo unsafe).tsx"]
        with mock.patch.object(frontend_lint, "changed_frontend_files", return_value=unusual), \
                mock.patch.object(frontend_lint.Path, "read_text", return_value='{"upstream_sha":"' + "a" * 40 + '"}'), \
                mock.patch.object(frontend_lint.subprocess, "run") as process, \
                contextlib.redirect_stdout(io.StringIO()):
            frontend_lint.main()
        self.assertEqual(process.call_args.args[0], ["bun", "node_modules/.bin/oxlint", "-c", ".oxlintrc.json", "--", *unusual])
        self.assertNotIn("shell", process.call_args.kwargs)


class DeploymentTests(unittest.TestCase):
    image = "ghcr.io/devhunk/new-api@sha256:" + "a" * 64
    old_image = "sha256:" + "b" * 64

    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        (self.root / "data").mkdir()
        self.db = self.root / "data/one-api.db"
        with closing(sqlite3.connect(self.db)) as database, database:
            database.execute("CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT)")
            database.execute("INSERT INTO users VALUES(1, 'preserved')")
        (self.root / "compose.yaml").write_text("services: {}\n")
        (self.root / ".env").write_text("SECRET=private\n")
        self.config = {"compose_file": str(self.root / "compose.yaml"), "service": "new-api", "image": self.image,
                       "version": "v1-custom.test", "registry_token": "secret-token", "registry_user": "owner"}
        self.calls = []
        self.schema_change = False
        self.external_database = False
        self.command_mock = mock.patch.object(deployment, "command", side_effect=self.command)
        self.command_mock.start()
        self.addCleanup(self.command_mock.stop)
        self.root_mock = mock.patch.object(deployment.os, "geteuid", return_value=0)
        self.root_mock.start()
        self.addCleanup(self.root_mock.stop)
        response = mock.MagicMock()
        response.__enter__.return_value = io.StringIO('{"data":{"version":"v0"}}')
        self.url_mock = mock.patch.object(deployment.urllib.request, "urlopen", return_value=response)
        self.url_handle = self.url_mock.start()
        self.addCleanup(self.url_mock.stop)
        self.silence = contextlib.redirect_stdout(io.StringIO())
        self.silence.__enter__()
        self.addCleanup(self.silence.__exit__, None, None, None)

    def command(self, *args, **kwargs):
        self.calls.append(args)
        if args[-3:] == ("config", "--format", "json"):
            env = {"SQL_DSN": "external"} if self.external_database else {}
            return json.dumps({"services": {"new-api": {"environment": env}}})
        if "ps" in args:
            return "container-id"
        if args[1] == "inspect":
            return json.dumps([{"Image": self.old_image, "Mounts": [{"Destination": "/data", "Source": str(self.root / "data")}]}])
        if args[1:3] == ("image", "inspect"):
            return '[{"RepoDigests":[]}]'
        if "up" in args and self.schema_change:
            with closing(sqlite3.connect(self.db)) as database, database:
                database.execute("CREATE TABLE migrated(id INTEGER)")
        return ""

    def test_success_backs_up_data_and_records_immutable_previous_image(self):
        with mock.patch.object(deployment, "wait_for_version"):
            deployment.deploy(self.config)
        state = json.loads((self.root / ".custom-new-api-state.json").read_text())
        self.assertEqual(state["current_image"], self.image)
        self.assertEqual(state["previous_image"], self.old_image)
        self.assertEqual(state["schema_before"], state["schema_after"])
        self.assertTrue((Path(state["backup"]) / "data.tar.gz").is_file())
        self.assertTrue((Path(state["backup"]) / ".env").is_file())
        with closing(sqlite3.connect(self.db)) as database, database:
            self.assertEqual(database.execute("SELECT name FROM users").fetchone()[0], "preserved")
        for call in self.calls:
            if "stop" in call or "up" in call:
                self.assertEqual(call[-1], "new-api")

    def test_backup_failure_restarts_old_service_without_replacement(self):
        with mock.patch.object(deployment.tarfile, "open", side_effect=OSError("disk full")):
            with self.assertRaisesRegex(OSError, "disk full"):
                deployment.deploy(self.config)
        self.assertFalse((self.root / ".custom-new-api-image.json").exists())
        self.assertFalse((self.root / ".custom-new-api-state.json").exists())
        self.assertTrue(any("up" in call for call in self.calls))

    def test_failed_health_restores_original_service_when_schema_unchanged(self):
        with mock.patch.object(deployment, "wait_for_version", side_effect=RuntimeError("unhealthy")):
            with self.assertRaisesRegex(RuntimeError, "unhealthy"):
                deployment.deploy(self.config)
        restored = json.loads((self.root / ".custom-new-api-image.json").read_text())
        self.assertEqual(restored["services"]["new-api"]["image"], self.old_image)
        self.assertEqual(sum("up" in call for call in self.calls), 2)

    def test_failed_health_after_migration_stops_new_code_and_never_overwrites_database(self):
        self.schema_change = True
        with mock.patch.object(deployment, "wait_for_version", side_effect=RuntimeError("unhealthy")):
            with self.assertRaisesRegex(RuntimeError, "unhealthy"):
                deployment.deploy(self.config)
        self.assertEqual(sum("up" in call for call in self.calls), 1)
        self.assertEqual(sum("stop" in call for call in self.calls), 2)
        with closing(sqlite3.connect(self.db)) as database, database:
            self.assertEqual(database.execute("SELECT name FROM sqlite_master WHERE name='migrated'").fetchone()[0], "migrated")
            self.assertEqual(database.execute("SELECT name FROM users").fetchone()[0], "preserved")

    def test_external_database_cannot_be_mistaken_for_a_local_sqlite_backup(self):
        self.external_database = True
        with self.assertRaisesRegex(RuntimeError, "external database"):
            deployment.deploy(self.config)
        self.assertFalse(any("stop" in call for call in self.calls))

    def test_failed_private_image_pull_does_not_stop_the_running_service(self):
        def fail_pull(*args, **kwargs):
            if args[:2] == ("docker", "pull"):
                raise subprocess.CalledProcessError(1, args)
            return self.command(*args, **kwargs)
        with mock.patch.object(deployment, "command", side_effect=fail_pull):
            with self.assertRaises(subprocess.CalledProcessError):
                deployment.deploy(self.config)
        self.assertFalse(any("stop" in call for call in self.calls))

    def test_healthcheck_requires_exact_healthy_version(self):
        response = mock.MagicMock()
        response.__enter__.return_value = io.StringIO('{"success":true,"data":{"version":"different"}}')
        with mock.patch.object(deployment.urllib.request, "urlopen", return_value=response), \
                mock.patch.object(deployment.time, "monotonic", side_effect=[0, 1, 121]), \
                mock.patch.object(deployment.time, "sleep"):
            with self.assertRaisesRegex(RuntimeError, "expected healthy version"):
                deployment.wait_for_version("http://127.0.0.1/api/status", "expected")

    def test_compatible_rollback_restores_the_previous_image_without_replacing_data(self):
        with mock.patch.object(deployment, "wait_for_version"):
            deployment.deploy(self.config)
            self.calls.clear()
            self.url_handle.return_value.__enter__.return_value = io.StringIO(
                '{"success":true,"data":{"version":"v1-custom.test"}}')
            deployment.deploy(dict(self.config, action="rollback"))
        state = json.loads((self.root / ".custom-new-api-state.json").read_text())
        self.assertEqual(state["current_image"], self.old_image)
        self.assertEqual(state["current_version"], "v0")
        self.assertFalse(any(call[1] == "login" for call in self.calls))
        with closing(sqlite3.connect(self.db)) as database, database:
            self.assertEqual(database.execute("SELECT name FROM users").fetchone()[0], "preserved")

    def test_schema_changing_upgrade_cannot_be_blindly_rolled_back(self):
        (self.root / ".custom-new-api-state.json").write_text(json.dumps({
            "previous_image": self.old_image, "schema_before": {"x": "old"}, "schema_after": {"x": "new"},
        }))
        with self.assertRaisesRegex(RuntimeError, "changed the database schema"):
            deployment.deploy(dict(self.config, action="rollback"))
        self.assertFalse(any("stop" in call for call in self.calls))


if __name__ == "__main__":
    unittest.main()
