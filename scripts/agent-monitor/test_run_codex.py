# -*- coding: utf-8 -*-
"""run_codex.py 的契约测试。不调用任何模型：--cli 指向夹具生成的假 codex.cmd。"""
import contextlib
import hashlib
import io
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import run_codex  # noqa: E402

FAKE_IMPL = r'''
import json, os, sys, time
out = os.environ["FAKE_ARGV_OUT"]
with open(out, "w", encoding="utf-8") as h:
    h.write(json.dumps(sys.argv[1:]))
data = sys.stdin.read()
with open(out + ".stdin", "w", encoding="utf-8") as h:
    h.write(data)
child_info = os.environ.get("FAKE_CHILD_INFO")
if child_info:
    import subprocess as sp
    c = sp.Popen([sys.executable, "-c", "import time; time.sleep(180)"])
    with open(child_info, "w", encoding="utf-8") as h:
        h.write(str(c.pid) + " " + str(os.getpid()))
mode = os.environ.get("FAKE_MODE", "complete")
calls = os.environ.get("FAKE_CALLS_LOG")
if calls:
    with open(calls, "a", encoding="utf-8") as h:
        h.write(mode + "\n")
argv_list = sys.argv[1:]
session_id = argv_list[argv_list.index("resume") + 1] if "resume" in argv_list else "fake-thread-1234"
if mode == "identity_mismatch":
    for event in (
        {"type": "thread.started", "thread_id": "different-thread-999"},
        {"type": "turn.started"},
        {"type": "item.completed", "item": {"type": "agent_message", "text": "FAKE-ANSWER"}},
        {"type": "turn.completed", "usage": {"input_tokens": 10, "cached_input_tokens": 4}},
    ):
        print(json.dumps(event))
    with open(sys.argv[sys.argv.index("-o") + 1], "w", encoding="utf-8") as h:
        h.write("FAKE-ANSWER")
    sys.exit(0)
if mode == "no_identity":
    print(json.dumps({"type": "turn.started"}))
    print(json.dumps({"type": "item.completed", "item": {"type": "agent_message", "text": "FAKE-ANSWER"}}))
    print(json.dumps({"type": "turn.completed", "usage": {"input_tokens": 1}}))
    sys.exit(0)
if mode in ("git_write", "git_read"):
    if mode == "git_write":
        commands = [
            "git add -A",
            "powershell.exe -NoProfile -Command \"git commit -m x\"",
        ]
    else:
        commands = ["git status --short", "git -C repo diff --stat"]
    print(json.dumps({"type": "thread.started", "thread_id": session_id}))
    print(json.dumps({"type": "turn.started"}))
    for index, command in enumerate(commands):
        print(json.dumps({"type": "item.started",
                          "item": {"id": "item_%d" % index,
                                   "type": "command_execution",
                                   "command": command}}))
        print(json.dumps({"type": "item.completed",
                          "item": {"id": "item_%d" % index,
                                   "type": "command_execution",
                                   "command": command,
                                   "exit_code": 0}}))
    print(json.dumps({"type": "item.completed",
                      "item": {"type": "agent_message",
                               "text": "FAKE-ANSWER"}}))
    print(json.dumps({"type": "turn.completed",
                      "usage": {"input_tokens": 10}}))
    with open(sys.argv[sys.argv.index("-o") + 1], "w", encoding="utf-8") as h:
        h.write("FAKE-ANSWER")
    sys.exit(0)
if mode == "risk_mcp":
    print(json.dumps({"type": "thread.started", "thread_id": session_id}))
    print(json.dumps({"type": "item.completed",
                      "item": {"type": "error",
                               "message": "Under-development features enabled: local_thread_store_compression. Under-development features are incomplete."}}))
    print(json.dumps({"type": "turn.started"}))
    print(json.dumps({"type": "item.started",
                      "item": {"id": "item_0", "type": "mcp_tool_call",
                               "server": "node_repl", "tool": "js"}}))
    print(json.dumps({"type": "item.completed",
                      "item": {"id": "item_0", "type": "mcp_tool_call",
                               "server": "node_repl", "tool": "js"}}))
    print(json.dumps({"type": "item.completed",
                      "item": {"type": "agent_message",
                               "text": "FAKE-ANSWER"}}))
    print(json.dumps({"type": "turn.completed",
                      "usage": {"input_tokens": 10}}))
    with open(sys.argv[sys.argv.index("-o") + 1], "w", encoding="utf-8") as h:
        h.write("FAKE-ANSWER")
    sys.exit(0)
if mode == "hang":
    time.sleep(float(os.environ.get("FAKE_HANG_SECONDS", "30")))
    sys.exit(0)
if mode == "writer_busy":
    sys.stderr.write("thread-store conflict: thread t already has an active writer\n")
    sys.exit(1)
if mode == "exit_fail":
    sys.stderr.write("boom\n")
    sys.exit(3)
events = [
    {"type": "thread.started", "thread_id": session_id},
    {"type": "turn.started"},
    {"type": "item.completed", "item": {"type": "agent_message", "text": "FAKE-ANSWER"}},
    {"type": "turn.completed", "usage": {"input_tokens": 10, "cached_input_tokens": 4}},
]
for event in events:
    print(json.dumps(event))
last = sys.argv[sys.argv.index("-o") + 1]
with open(last, "w", encoding="utf-8") as h:
    h.write("FAKE-ANSWER")
sys.exit(0)
'''


def with_sandbox(extra):
    """测试夹具默认显式传 read-only；--sandbox 已必填，缺参是用法错误。"""
    args = list(extra)
    return args if "--sandbox" in args else ["--sandbox", "read-only"] + args


def make_fake_cli(tmp):
    impl = tmp / "fake_codex_impl.py"
    impl.write_text(FAKE_IMPL, encoding="utf-8")
    py = shutil.which("py") or shutil.which("python")
    cmd = tmp / "fake_codex.cmd"
    cmd.write_text('@echo off\n"%s" -3.9 -X utf8 "%s" %%*\n' % (py, impl),
                   encoding="utf-8")
    return str(cmd)


class RunCodexTest(unittest.TestCase):
    def setUp(self):
        os.environ.pop("FAKE_CALLS_LOG", None)
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = pathlib.Path(self._tmp.name)
        self.home = self.tmp / "home"
        self.codex_home = self.tmp / "codex-home"
        self.home.mkdir()
        self.codex_home.mkdir()
        self.cli = make_fake_cli(self.tmp)
        os.environ["FAKE_ARGV_OUT"] = str(self.tmp / "argv.json")

    def tearDown(self):
        self._tmp.cleanup()

    def wake(self, *extra, mode="complete", expect=0):
        os.environ["FAKE_MODE"] = mode
        prompt = self.tmp / "prompt.txt"
        prompt.write_text("你好", encoding="utf-8")
        proc = subprocess.run(
            [sys.executable, "-B", str(pathlib.Path(run_codex.__file__)),
             "--home", str(self.home), "--codex-home", str(self.codex_home),
             "--cli", self.cli, "wake", "--prompt-file", str(prompt),
             "--stable-seconds", "0", "--poll-seconds", "0.1",
             *with_sandbox(extra)],
            capture_output=True, text=True, timeout=90)
        self.assertEqual(proc.returncode, expect,
                         msg="stdout=%s stderr=%s" % (proc.stdout, proc.stderr))
        return proc

    def test_wake_completes_and_writes_registry(self):
        proc = self.wake("--session-id", "t1", "--batch", "B1")
        result = json.loads(proc.stdout)
        self.assertTrue(result["ok"])
        self.assertEqual(result["answer"], "FAKE-ANSWER")
        self.assertEqual(result["state"], "completed")
        record = json.loads((self.home / "jobs" / "B1.json").read_text(
            encoding="utf-8"))
        self.assertEqual(record["id"], "B1")
        self.assertEqual(record["state"], "completed")
        self.assertEqual(record["sessionId"], "t1",
                         "registry keeps the requested pinned session id")
        self.assertTrue(record["logPath"].endswith("events.jsonl"))
        self.assertTrue(pathlib.Path(record["logPath"]).is_file())

    def test_argv_contract_flags_before_resume(self):
        self.wake("--session-id", "t2", "--batch", "B2",
                  "--sandbox", "workspace-write", "--cwd", str(self.tmp))
        argv = json.loads(pathlib.Path(os.environ["FAKE_ARGV_OUT"]).read_text(
            encoding="utf-8"))
        self.assertEqual(["-a", "never", "exec"], argv[:3])
        self.assertLess(argv.index("-a"), argv.index("exec"))
        self.assertEqual(argv[argv.index("-s") + 1], "workspace-write")
        self.assertLess(argv.index("-s"), argv.index("resume"))
        self.assertEqual(argv[argv.index("-C") + 1], str(self.tmp))
        self.assertLess(argv.index("-C"), argv.index("resume"))
        self.assertIn("--skip-git-repo-check", argv)
        self.assertEqual(argv[argv.index("resume") + 1], "t2")
        self.assertEqual(argv[argv.index("resume") + 2], "-")
        stdin_path = pathlib.Path(os.environ["FAKE_ARGV_OUT"] + ".stdin")
        self.assertEqual(stdin_path.read_text(encoding="utf-8"), "你好")

    def test_security_args_are_forced(self):
        self.wake("--session-id", "tSec", "--batch", "B-SEC",
                  "--sandbox", "workspace-write", "--cwd", str(self.tmp))
        argv = json.loads(pathlib.Path(os.environ["FAKE_ARGV_OUT"]).read_text(
            encoding="utf-8"))
        self.assertEqual(["-a", "never", "exec"], argv[:3])
        self.assertIn("--ephemeral", argv)
        configs = [argv[index + 1] for index, token in enumerate(argv)
                   if token == "-c"]
        self.assertIn("notify=[]", configs)
        self.assertIn("mcp_servers.node_repl.enabled=false", configs)
        self.assertIn('model_reasoning_effort="max"', configs)
        self.assertEqual("gpt-6.2-astra", argv[argv.index("-m") + 1])
        disables = [argv[index + 1] for index, token in enumerate(argv)
                    if token == "--disable"]
        self.assertEqual(list(run_codex.DISABLED_FEATURES), disables)
        record = json.loads((self.home / "jobs" / "B-SEC.json").read_text(
            encoding="utf-8"))
        self.assertEqual({}, record["security"]["overrides"])
        self.assertTrue(record["security"]["ephemeral"])
        self.assertEqual(self.cli, record["codexArgv"][0])
        self.assertEqual(list(argv), record["codexArgv"][1:])

    def test_security_overrides_are_explicit_and_recorded(self):
        self.wake("--session-id", "tOr", "--batch", "B-OR",
                  "--model", "gpt-6.2-sol",
                  "--reasoning-effort", "high",
                  "--no-ephemeral",
                  "--allow-feature", "memories",
                  "--sandbox", "workspace-write", "--cwd", str(self.tmp))
        argv = json.loads(pathlib.Path(os.environ["FAKE_ARGV_OUT"]).read_text(
            encoding="utf-8"))
        configs = [argv[index + 1] for index, token in enumerate(argv)
                   if token == "-c"]
        self.assertEqual("gpt-6.2-sol", argv[argv.index("-m") + 1])
        self.assertIn('model_reasoning_effort="high"', configs)
        self.assertNotIn("--ephemeral", argv)
        disables = [argv[index + 1] for index, token in enumerate(argv)
                    if token == "--disable"]
        self.assertNotIn("memories", disables)
        self.assertEqual(len(run_codex.DISABLED_FEATURES) - 1, len(disables))
        record = json.loads((self.home / "jobs" / "B-OR.json").read_text(
            encoding="utf-8"))
        self.assertEqual({"model": "gpt-6.2-sol",
                          "reasoning_effort": "high",
                          "ephemeral": False,
                          "allowed_features": ["memories"]},
                         record["security"]["overrides"])
        self.assertEqual("allowed_by_override",
                         record["effectiveConfig"]["feature_state"]["memories"])

    def test_effective_config_read_from_rollout(self):
        day = self.codex_home / "sessions" / "2026" / "12" / "12"
        day.mkdir(parents=True)
        rollout = day / "rollout-2026-12-12T00-00-00-eff.jsonl"
        rollout.write_text("\n".join([
            json.dumps({"type": "session_meta",
                        "payload": {"session_id": "tEff",
                                    "cwd": str(self.tmp),
                                    "history_mode": "paginated"}}),
            json.dumps({"type": "turn_context",
                        "payload": {"model": "gpt-6.2-astra",
                                    "effort": "max",
                                    "approval_policy": "never",
                                    "sandbox_policy": {"type": "workspace-write"},
                                    "disabled_plugin_ids": ["plugin-x"]}}),
        ]) + "\n", encoding="utf-8")
        self.wake("--session-id", "tEff", "--batch", "B-EFF",
                  "--sandbox", "workspace-write", "--no-ephemeral",
                  "--cwd", str(self.tmp))
        record = json.loads((self.home / "jobs" / "B-EFF.json").read_text(
            encoding="utf-8"))
        effective = record["effectiveConfig"]
        self.assertEqual("gpt-6.2-astra", effective["model"])
        self.assertEqual("max", effective["reasoning_effort"])
        self.assertEqual("never", effective["approval_policy"])
        self.assertEqual("workspace-write", effective["sandbox_policy"])
        self.assertEqual(["plugin-x"], effective["disabled_plugin_ids"])
        self.assertEqual(str(rollout), effective["session_file"])
        self.assertTrue(effective["session_persisted"])
        self.assertEqual("rollout", effective["sources"]["model"])
        self.assertEqual("disabled",
                         effective["feature_state"]["local_thread_store_compression"])

    def test_lock_blocks_second_wake(self):
        lock = run_codex.SessionLock(str(self.home), "t3")
        self.assertTrue(lock.acquire())
        try:
            proc = self.wake("--session-id", "t3", "--batch", "B3",
                             expect=run_codex.EXIT_LOCK_BUSY)
            self.assertIn("already in progress", proc.stderr)
        finally:
            lock.release()
        self.assertFalse(lock.path.exists())

    def test_timeout_kills_and_reports(self):
        proc = self.wake("--session-id", "t4", "--batch", "B4",
                         "--timeout-minutes", "0.05", mode="hang",
                         expect=run_codex.EXIT_TIMEOUT)
        self.assertIn("timeout", proc.stdout)

    def test_writer_busy_reported_without_wait(self):
        proc = self.wake("--session-id", "t5", "--batch", "B5", mode="writer_busy",
                         expect=run_codex.EXIT_THREAD_BUSY)
        result = json.loads(proc.stdout)
        self.assertTrue(result["writerBusy"])
        record = json.loads((self.home / "jobs" / "B5.json").read_text(
            encoding="utf-8"))
        self.assertIn("writer busy", record["error"])

    def test_plain_failure_maps_to_exec_failed(self):
        self.wake("--session-id", "t6", "--batch", "B6", mode="exit_fail",
                  expect=run_codex.EXIT_EXEC_FAILED)

    def test_pin_discovers_session_by_cwd(self):
        day = self.codex_home / "sessions" / "2026" / "09" / "25"
        day.mkdir(parents=True)
        rollout = day / "rollout-2026-09-25T10-00-00-aaaa.jsonl"
        meta = {"payload": {"session_id": "disc-thread", "cwd": str(self.tmp),
                            "originator": "Codex Desktop"}}
        rollout.write_text(json.dumps(meta) + "\n", encoding="utf-8")
        proc = subprocess.run(
            [sys.executable, "-B", str(pathlib.Path(run_codex.__file__)),
             "--home", str(self.home), "--codex-home", str(self.codex_home),
             "pin", "--cwd", str(self.tmp)],
            capture_output=True, text=True, timeout=60)
        self.assertEqual(proc.returncode, 0, msg=proc.stderr)
        payload = json.loads(proc.stdout)
        self.assertEqual(payload["sessionId"], "disc-thread")
        pinned = json.loads((self.home / "session.json").read_text(
            encoding="utf-8"))
        self.assertEqual(pinned["session_id"], "disc-thread")

    def test_wake_without_pin_fails_cleanly(self):
        proc = self.wake("--batch", "B7", expect=run_codex.EXIT_NO_PIN)
        self.assertIn("no pinned session", proc.stderr)

    def test_parse_events_extracts_answer_and_usage(self):
        sample = self.tmp / "sample.jsonl"
        sample.write_text("\n".join([
            json.dumps({"type": "thread.started", "thread_id": "x"}),
            json.dumps({"type": "item.completed",
                        "item": {"type": "agent_message", "text": "答案"}}),
            json.dumps({"type": "turn.completed",
                        "usage": {"input_tokens": 9}}),
        ]), encoding="utf-8")
        completed, answer, usage, thread = run_codex.parse_events(sample)
        self.assertTrue(completed)
        self.assertEqual(answer, "答案")
        self.assertEqual(usage["input_tokens"], 9)
        self.assertEqual(thread, "x")


    def wake_inprocess(self, *extra):
        prompt = self.tmp / "prompt-inline.txt"
        prompt.write_text("你好", encoding="utf-8")
        return run_codex.main([
            "--home", str(self.home), "--codex-home", str(self.codex_home),
            "--cli", self.cli, "wake", "--prompt-file", str(prompt),
            "--stable-seconds", "0", "--poll-seconds", "0.1",
            *with_sandbox(extra)])

    def test_notify_fires_on_completion(self):
        with patch.object(run_codex, "_notify") as notify:
            code = self.wake_inprocess("--session-id", "t8", "--batch", "B8",
                                       "--notify")
        self.assertEqual(run_codex.EXIT_OK, code)
        self.assertTrue(notify.called)
        title, body = notify.call_args[0]
        self.assertIn("GPT 已应答", title)
        self.assertIn("FAKE-ANSWER", body)

    def test_notify_silent_without_flag(self):
        with patch.object(run_codex, "_notify") as notify:
            self.wake_inprocess("--session-id", "t9", "--batch", "B9")
        self.assertFalse(notify.called)

    def test_notify_escapes_quotes_and_never_raises(self):
        captured = {}

        def fake_popen(argv, **kwargs):
            captured["cmd"] = argv
            return None

        with patch.object(run_codex.subprocess, "Popen", side_effect=fake_popen):
            run_codex._notify("标题'引号", "正文'引号")
        script = captured["cmd"][3]
        self.assertIn("标题''引号", script)
        self.assertIn("正文''引号", script)


class BatchClaimAndIdentityTests(unittest.TestCase):
    """Reproduce 2026-09-26 integrator review counterexamples (P1-1 duplicate
    dispatch, P1-2 session identity, P2-5 handles). Zero model calls."""

    def setUp(self):
        self._old_env = {k: os.environ.get(k) for k in
                         ("FAKE_ARGV_OUT", "FAKE_CALLS_LOG", "FAKE_MODE",
                          "FAKE_CHILD_INFO")}
        self.addCleanup(lambda: [os.environ.pop(k, None) if v is None
                                 else os.environ.__setitem__(k, v)
                                 for k, v in self._old_env.items()])
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = pathlib.Path(self._tmp.name)
        self.home = self.tmp / "home"
        self.codex_home = self.tmp / "codex-home"
        self.home.mkdir()
        self.codex_home.mkdir()
        self.cli = make_fake_cli(self.tmp)
        os.environ["FAKE_ARGV_OUT"] = str(self.tmp / "argv.json")
        os.environ["FAKE_CALLS_LOG"] = str(self.tmp / "calls.log")
        for f in (self.tmp / "argv.json", self.tmp / "calls.log"):
            if f.exists():
                f.unlink()

    def tearDown(self):
        self._tmp.cleanup()

    def wake_inprocess(self, *extra, mode="complete", expect=None):
        os.environ["FAKE_MODE"] = mode
        prompt = self.tmp / "prompt.txt"
        prompt.write_text("你好", encoding="utf-8")
        code = run_codex.main([
            "--home", str(self.home), "--codex-home", str(self.codex_home),
            "--cli", self.cli, "wake", "--prompt-file", str(prompt),
            "--stable-seconds", "0", "--poll-seconds", "0.1",
            *with_sandbox(extra)])
        if expect is not None:
            self.assertEqual(expect, code)
        return code

    def calls(self):
        log = self.tmp / "calls.log"
        return log.read_text(encoding="utf-8").splitlines() if log.is_file() else []

    def test_duplicate_batch_claimed_once_second_refused(self):
        first = self.wake_inprocess("--session-id", "tA", "--batch", "SAME-EVENT")
        self.assertEqual(run_codex.EXIT_OK, first)
        self.assertEqual(1, len(self.calls()))
        second = self.wake_inprocess("--session-id", "tA", "--batch", "SAME-EVENT")
        self.assertEqual(run_codex.EXIT_BATCH_EXISTS, second)
        self.assertEqual(1, len(self.calls()),
                         "second same-batch wake must not invoke codex again")
        record = json.loads((self.home / "jobs" / "SAME-EVENT.json")
                            .read_text(encoding="utf-8"))
        self.assertEqual("completed", record["state"],
                         "original evidence must survive")

    def test_missing_sandbox_is_usage_error_and_skips_codex(self):
        prompt = self.tmp / "prompt.txt"
        prompt.write_text("你好", encoding="utf-8")
        stderr = io.StringIO()
        with contextlib.redirect_stderr(stderr):
            code = run_codex.main([
                "--home", str(self.home), "--codex-home", str(self.codex_home),
                "--cli", self.cli, "wake", "--prompt-file", str(prompt),
                "--stable-seconds", "0", "--poll-seconds", "0.1",
                "--session-id", "tS", "--batch", "B-S"])
        self.assertEqual(run_codex.EXIT_USAGE, code)
        self.assertIn("--sandbox", stderr.getvalue())
        self.assertEqual([], self.calls(), "missing sandbox must not invoke codex")
        self.assertFalse((self.home / "jobs" / "B-S.json").exists(),
                         "usage error must not claim a batch record")

    def test_git_write_marks_round_invalid_without_rerun(self):
        self.wake_inprocess("--session-id", "tG", "--batch", "B-G",
                            mode="git_write", expect=run_codex.EXIT_INVALID)
        record = json.loads((self.home / "jobs" / "B-G.json")
                            .read_text(encoding="utf-8"))
        self.assertEqual("invalid", record["state"])
        self.assertEqual("read-only", record["sandbox"])
        commands = [entry["command"] for entry in record["gitWriteViolations"]]
        self.assertTrue(any("git add" in command for command in commands), commands)
        self.assertTrue(any("git commit" in command for command in commands), commands)
        self.assertIn("git write command", record["error"])
        self.assertEqual(1, len(self.calls()),
                         "invalid round must not be re-run automatically")

    def test_git_readonly_commands_keep_round_valid(self):
        self.wake_inprocess("--session-id", "tR", "--batch", "B-R",
                            mode="git_read", expect=run_codex.EXIT_OK)
        record = json.loads((self.home / "jobs" / "B-R.json")
                            .read_text(encoding="utf-8"))
        self.assertEqual("completed", record["state"])
        self.assertEqual([], record["gitWriteViolations"])

    def test_risk_feature_activity_marks_round_invalid(self):
        self.wake_inprocess("--session-id", "tRisk", "--batch", "B-RISK",
                            mode="risk_mcp", expect=run_codex.EXIT_INVALID)
        record = json.loads((self.home / "jobs" / "B-RISK.json")
                            .read_text(encoding="utf-8"))
        self.assertEqual("invalid", record["state"])
        kinds = [entry["kind"] for entry in record["riskActivity"]]
        self.assertIn("item:mcp_tool_call", kinds)
        self.assertIn("feature_enabled", kinds)
        self.assertEqual("enabled", record["effectiveConfig"]["feature_state"]
                         ["local_thread_store_compression"])
        self.assertIn("risk feature activity", record["error"])
        self.assertEqual(1, len(self.calls()),
                         "invalid round must not be re-run automatically")

    def test_session_identity_mismatch_fails_without_override(self):
        code = self.wake_inprocess("--session-id", "pinned-thread",
                                   "--batch", "B-ID1", mode="identity_mismatch",
                                   expect=run_codex.EXIT_EXEC_FAILED)
        self.assertEqual(run_codex.EXIT_EXEC_FAILED, code)
        record = json.loads((self.home / "jobs" / "B-ID1.json")
                            .read_text(encoding="utf-8"))
        self.assertEqual("failed", record["state"])
        self.assertEqual("pinned-thread", record["sessionId"],
                         "requested id must be kept")
        self.assertEqual("different-thread-999", record.get("returnedSessionId"))
        self.assertIn("identity", (record.get("error") or ""))

    def test_missing_thread_identity_fails(self):
        code = self.wake_inprocess("--session-id", "pinned-thread",
                                   "--batch", "B-ID2", mode="no_identity",
                                   expect=run_codex.EXIT_EXEC_FAILED)
        record = json.loads((self.home / "jobs" / "B-ID2.json")
                            .read_text(encoding="utf-8"))
        self.assertEqual("failed", record["state"])
        self.assertEqual("pinned-thread", record["sessionId"])
        self.assertIn("identity", (record.get("error") or ""))

    def test_timeout_kills_full_tree_and_confirms(self):
        child_info = self.tmp / "child.txt"
        os.environ["FAKE_CHILD_INFO"] = str(child_info)
        code = self.wake_inprocess("--session-id", "tU", "--batch", "B-U",
                                   "--timeout-minutes", "0.05", mode="hang")
        self.assertEqual(run_codex.EXIT_TIMEOUT, code)
        record = json.loads((self.home / "jobs" / "B-U.json")
                            .read_text(encoding="utf-8"))
        locks = list((self.home / "locks").glob("session-*.lock"))
        child_pid, parent_pid = child_info.read_text().split()
        gone = False
        for _ in range(20):
            probe = subprocess.run(["tasklist", "/FI", "PID eq " + child_pid,
                                    "/NH"], capture_output=True, text=True)
            if child_pid not in (probe.stdout or ""):
                gone = True
                break
            time.sleep(0.5)
        # 合规性质：确认清理⇒子进程必须消亡；不确定⇒锁必须保留。
        if record["cleanupUncertain"]:
            self.assertTrue(locks, "uncertain cleanup must retain the lock")
        else:
            self.assertTrue(gone, "confirmed cleanup means the tree is gone")
        # 无论哪种结论，测试结束前不遗留长眠进程。
        subprocess.run(["taskkill", "/PID", child_pid, "/T", "/F"],
                       capture_output=True)
        subprocess.run(["taskkill", "/PID", parent_pid, "/T", "/F"],
                       capture_output=True)

    def test_partial_tree_kill_is_detected_and_repaired(self):
        # 2026-09-26 review P2-5: a kill that takes only the parent leaves
        # descendants alive; cleanup must not be confirmed from the parent
        # exit alone, and the repair must finish the tree or retain the lock.
        child_info = self.tmp / "child.txt"
        os.environ["FAKE_CHILD_INFO"] = str(child_info)
        import subprocess as sp

        def partial_kill(pid):
            sp.run(["taskkill", "/PID", str(pid), "/F"],
                   capture_output=True)
            return True

        with patch.object(run_codex, "kill_tree", side_effect=partial_kill):
            code = self.wake_inprocess("--session-id", "tU2", "--batch", "B-U2",
                                       "--timeout-minutes", "0.05", mode="hang")
        self.assertEqual(run_codex.EXIT_TIMEOUT, code)
        record = json.loads((self.home / "jobs" / "B-U2.json")
                            .read_text(encoding="utf-8"))
        child_pid = child_info.read_text().split()[0]
        alive = True
        for _ in range(20):
            probe = subprocess.run(["tasklist", "/FI", "PID eq " + child_pid,
                                    "/NH"], capture_output=True, text=True)
            if child_pid not in (probe.stdout or ""):
                alive = False
                break
            time.sleep(0.5)
        self.assertFalse(alive, "descendant must be reaped or the lock retained")
        if alive:
            sp.run(["taskkill", "/PID", child_pid, "/T", "/F"],
                   capture_output=True)
        parent_pid = child_info.read_text().split()[1]
        sp.run(["taskkill", "/PID", parent_pid, "/T", "/F"],
               capture_output=True)

    def test_resourcewarning_free_wake(self):
        os.environ["FAKE_MODE"] = "complete"
        prompt = self.tmp / "prompt.txt"
        prompt.write_text("你好", encoding="utf-8")
        proc = subprocess.run(
            [sys.executable, "-W", "error::ResourceWarning", "-B",
             str(pathlib.Path(run_codex.__file__)),
             "--home", str(self.home), "--codex-home", str(self.codex_home),
             "--cli", self.cli, "wake", "--prompt-file", str(prompt),
             "--stable-seconds", "0", "--poll-seconds", "0.1",
             "--session-id", "tW", "--batch", "B-W",
             "--sandbox", "read-only"],
            capture_output=True, text=True, timeout=90)
        self.assertEqual(run_codex.EXIT_OK, proc.returncode,
                         msg="stdout=%s stderr=%s" % (proc.stdout,
                                                      proc.stderr[-800:]))


class ProbeFailureTests(unittest.TestCase):
    """2026-09-26 review: probe failures must read as unknown, never as
    verified-dead. Zero model calls."""

    def test_pid_alive_treats_tasklist_failure_as_unknown(self):
        def fake_run(cmd, **kwargs):
            return subprocess.CompletedProcess(cmd, 1, stdout=b"", stderr=b"Access is denied.")
        with patch.object(run_codex.subprocess, "run", side_effect=fake_run):
            self.assertIsNone(run_codex._pid_alive(424242))

    def test_pid_alive_survives_non_utf8_output(self):
        def fake_run(cmd, **kwargs):
            self.assertNotIn("text", kwargs, "native probes must read bytes")
            return subprocess.CompletedProcess(cmd, 0, stdout=b"python.exe  424242 \xff\xfe Console",
                                               stderr=b"")
        with patch.object(run_codex.subprocess, "run", side_effect=fake_run):
            self.assertIs(run_codex._pid_alive(424242), True)

    def test_descendants_treats_cim_stderr_as_unknown(self):
        def fake_run(cmd, **kwargs):
            return subprocess.CompletedProcess(cmd, 0, stdout=b"",
                                               stderr=b"Get-CimInstance : non-terminating error")
        with patch.object(run_codex.subprocess, "run", side_effect=fake_run):
            self.assertIsNone(run_codex._descendant_pids(424242))

    def test_attempt_treats_unknown_probes_as_uncertain(self):
        # 保留锁的路径会让锁文件保持打开，测试目录需容错删除。
        tmp = pathlib.Path(tempfile.mkdtemp(prefix="probe-unknown-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        home = tmp / "home"
        cli = make_fake_cli(tmp)
        os.environ["FAKE_ARGV_OUT"] = str(tmp / "argv.json")
        os.environ["FAKE_MODE"] = "hang"
        prompt = tmp / "prompt.txt"
        prompt.write_text("x", encoding="utf-8")
        argv = [sys.executable, "-B", str(pathlib.Path(run_codex.__file__)),
                "--home", str(home), "--codex-home", str(tmp),
                "--cli", cli, "wake", "--prompt-file", str(prompt),
                "--stable-seconds", "0", "--poll-seconds", "0.1",
                "--session-id", "tP", "--batch", "B-P",
                "--sandbox", "read-only",
                "--timeout-minutes", "0.05"]
        with patch.object(run_codex, "_descendant_pids", return_value=None),                 patch.object(run_codex, "_pid_alive", return_value=None):
            code = run_codex.main(argv[3:])
        self.assertEqual(run_codex.EXIT_TIMEOUT, code)
        record = json.loads((home / "jobs" / "B-P.json").read_text(encoding="utf-8"))
        self.assertTrue(record["cleanupUncertain"],
                        "unknown probes must not confirm cleanup")
        locks = list((home / "locks").glob("session-*.lock"))
        self.assertTrue(locks, "uncertain cleanup must retain the session lock")
        record_dir = home / "jobs" / "B-P.json"
        self.addCleanup(lambda: subprocess.run(
            ["taskkill", "/PID", str(record.get("returnedSessionId") or 0)],
            capture_output=True)) if False else None


class GitWriteDetectionTests(unittest.TestCase):
    """事件流 Git 写命令判定：只读子命令不得误伤，包装命令必须识别。"""

    def test_detects_write_subcommands_and_ignores_read_only(self):
        cases = {
            "git add -A": ["add"],
            "git -C repo commit -m x": ["commit"],
            "powershell.exe -NoProfile -Command \"git stash\"": ["stash"],
            "cd repo && git reset --hard": ["reset"],
            "git status --short": [],
            "git -C repo diff --stat": [],
            "rg \"git add\" docs": [],
        }
        for command, expected in cases.items():
            self.assertEqual(expected, run_codex.find_git_writes(command),
                             command)

    def test_scan_reads_command_execution_items_only(self):
        tmp = pathlib.Path(tempfile.mkdtemp(prefix="git-scan-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        sample = tmp / "events.jsonl"
        sample.write_text("\n".join([
            json.dumps({"type": "item.completed",
                        "item": {"type": "agent_message",
                                 "text": "git add -A"}}),
            json.dumps({"type": "item.completed",
                        "item": {"id": "i1", "type": "command_execution",
                                 "command": "git checkout -- ."}}),
            "not-json",
        ]), encoding="utf-8")
        violations, parse_errors = run_codex.scan_git_writes(sample)
        self.assertEqual(["checkout"],
                         [entry["subcommand"] for entry in violations])
        self.assertEqual(1, parse_errors)


class EventLogRaceTests(unittest.TestCase):
    """2026-09-26 review: read-then-append race let two senders both claim
    one event id. The atomic claim must admit exactly one."""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.home = pathlib.Path(self._tmp.name) / "home"

    def tearDown(self):
        self._tmp.cleanup()

    def test_concurrent_same_event_admits_exactly_one(self):
        barrier = threading.Barrier(2, timeout=30)
        results = []

        def worker():
            barrier.wait()
            original = run_codex._now_iso

            def slow_now():
                time.sleep(0.6)
                return original()
            with patch.object(run_codex, "_now_iso", side_effect=slow_now):
                results.append(run_codex.main(
                    ["--home", str(self.home), "event-log",
                     "--event-id", "RACE-1", "--detail", "d"]))

        # 两线程共享一次全局 stdout 重定向：嵌套重定向线程不安全。
        buffer = io.StringIO()
        with contextlib.redirect_stdout(buffer):
            threads = [threading.Thread(target=worker) for _ in range(2)]
            for t in threads:
                t.start()
            for t in threads:
                t.join(timeout=60)
        self.assertEqual([run_codex.EXIT_OK, run_codex.EXIT_OK], results)
        flags = sorted(json.loads(line)["duplicate"]
                       for line in buffer.getvalue().splitlines() if line.strip())
        self.assertEqual([False, True], flags,
                         "exactly one sender may claim the event id")
        log = (self.home / "events.jsonl")
        entries = [json.loads(l) for l in log.read_text(encoding="utf-8").splitlines() if l.strip()]
        self.assertEqual(1, len([e for e in entries if e["event_id"] == "RACE-1"]))

    def test_interrupted_claim_counts_as_registered(self):
        # 构造真实中断形态：claim 已创建，但日志一行都没有（写入未完成）。
        digest = hashlib.sha256("E-INT".encode("utf-8")).hexdigest()[:32]
        claim_dir = self.home / "events"
        claim_dir.mkdir(parents=True)
        (claim_dir / (digest + ".claim")).write_text(
            json.dumps({"event_id": "E-INT", "detail": "interrupted"}),
            encoding="utf-8")
        buffer = io.StringIO()
        with contextlib.redirect_stdout(buffer):
            code = run_codex.main(["--home", str(self.home), "event-log",
                                   "--event-id", "E-INT", "--detail", "d"])
        self.assertEqual(run_codex.EXIT_OK, code)
        self.assertTrue(json.loads(buffer.getvalue())["duplicate"],
                        "interrupted claim must not grant a second send")


class EventLogTests(unittest.TestCase):
    """回调事件登记：重复 event_id 必须报 duplicate，不产生第二次唤醒。
    升级前旧格式日志中的事件同样必须被认领拦截（P2 旧事件失忆）。"""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.home = pathlib.Path(self._tmp.name) / "home"

    def tearDown(self):
        self._tmp.cleanup()

    def test_event_log_dedups(self):
        first = run_codex.main(["--home", str(self.home), "event-log",
                                "--event-id", "E1", "--detail", "d"])
        self.assertEqual(run_codex.EXIT_OK, first)
        second = run_codex.main(["--home", str(self.home), "event-log",
                                 "--event-id", "E1", "--detail", "d"])
        self.assertEqual(run_codex.EXIT_OK, second)
        log = (self.home / "events.jsonl").read_text(encoding="utf-8")
        self.assertEqual(1, log.count('"event_id": "E1"'),
                         "duplicate must not append a second entry")

    def test_legacy_log_entry_blocks_resend_after_upgrade(self):
        # 升级前旧格式：events.jsonl 有登记、无任何 .claim 文件。
        legacy = self.home / "events.jsonl"
        legacy.parent.mkdir(parents=True, exist_ok=True)
        legacy.write_text(json.dumps({"event_id": "sent-before-upgrade",
                                      "loggedAt": "2026-09-20T00:00:00+00:00",
                                      "detail": "sent by the pre-upgrade bridge"},
                                     ensure_ascii=False) + "\n",
                          encoding="utf-8")
        buffer = io.StringIO()
        with contextlib.redirect_stdout(buffer):
            code = run_codex.main(["--home", str(self.home), "event-log",
                                   "--event-id", "sent-before-upgrade",
                                   "--detail", "d"])
        self.assertEqual(run_codex.EXIT_OK, code)
        self.assertTrue(json.loads(buffer.getvalue())["duplicate"],
                        "legacy logged event must not be re-sent")
        # 新事件不受旧日志影响。
        buffer2 = io.StringIO()
        with contextlib.redirect_stdout(buffer2):
            run_codex.main(["--home", str(self.home), "event-log",
                            "--event-id", "new-after-upgrade", "--detail", "d"])
        self.assertFalse(json.loads(buffer2.getvalue())["duplicate"])

    def test_corrupted_legacy_log_blocks_resend(self):
        # 日志损坏（无法确认该事件是否已发送）：保守不重发。
        legacy = self.home / "events.jsonl"
        legacy.parent.mkdir(parents=True, exist_ok=True)
        legacy.write_text("{corrupted\n", encoding="utf-8")
        buffer = io.StringIO()
        with contextlib.redirect_stdout(buffer):
            code = run_codex.main(["--home", str(self.home), "event-log",
                                   "--event-id", "sent-before-upgrade",
                                   "--detail", "d"])
        self.assertEqual(run_codex.EXIT_OK, code)
        self.assertTrue(json.loads(buffer.getvalue())["duplicate"],
                        "corrupted log must block resend conservatively")


class SecuritySelfCheckTests(unittest.TestCase):
    def test_missing_required_argument_is_rejected(self):
        plan = run_codex.security_plan(run_codex.DEFAULT_MODEL,
                                       run_codex.DEFAULT_REASONING_EFFORT,
                                       True, ())
        argv = ["codex"] + run_codex.required_codex_args(plan)
        argv.remove("--ephemeral")
        self.assertIn("missing required security argument",
                      run_codex.validate_codex_argv(argv, plan))

    def test_missing_worktree_argument_is_rejected(self):
        plan = run_codex.security_plan(run_codex.DEFAULT_MODEL,
                                       run_codex.DEFAULT_REASONING_EFFORT,
                                       True, ())
        argv = ["codex"] + run_codex.required_codex_args(plan) + ["resume", "t"]
        self.assertIn("missing required security argument: -C",
                      run_codex.validate_codex_argv(argv, plan))

    def test_forbidden_argument_is_rejected(self):
        plan = run_codex.security_plan(run_codex.DEFAULT_MODEL,
                                       run_codex.DEFAULT_REASONING_EFFORT,
                                       True, ())
        argv = ["codex"] + run_codex.required_codex_args(plan)
        argv += ["-s", "read-only", "-C", "worktree",
                 "--skip-git-repo-check", "resume", "t", "-", "--json",
                 "-o", "last.txt",
                 "--dangerously-bypass-approvals-and-sandbox"]
        self.assertIn("forbidden argument",
                      run_codex.validate_codex_argv(argv, plan))

    def test_parse_events_handles_utf8_bom(self):
        tmp = pathlib.Path(tempfile.mkdtemp(prefix="bom-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        sample = tmp / "events.jsonl"
        sample.write_text("\ufeff" + json.dumps(
            {"type": "thread.started", "thread_id": "bom-id"}) + "\n" +
            json.dumps({"type": "turn.completed",
                        "usage": {"input_tokens": 1}}) + "\n",
            encoding="utf-8")
        completed, answer, usage, thread = run_codex.parse_events(sample)
        self.assertTrue(completed)
        self.assertEqual("bom-id", thread)


if __name__ == "__main__":
    unittest.main()
