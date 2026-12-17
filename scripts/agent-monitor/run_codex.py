#!/usr/bin/env python3
"""run_codex.py — 会话中枢桥：向 pinned 的 Codex 会话注入 prompt 并收回结构化结果。

所有强模型调用续接同一会话（上下文继承、缓存命中）。沙箱档位必须显式传入
（--sandbox read-only|workspace-write|danger-full-access），缺参按用法错误拒绝、
不再静默回退 read-only。跑完自动扫事件流：出现 Git 写命令即判该轮无效并记录
（Windows 沙箱对工作树 Git 元数据显式 Deny，workspace-write 下 git add/commit
按设计必然失败），不自动重跑。与 run_glm.py 同构：注册表归 `--home`，
jobs/<batch>.json 与 controller_runner 的归属校验（id/worktree/logPath）兼容。

实测契约（2026-09-25，codex-cli 0.157.0，Desktop 写入 0.155.0-alpha.16.4）：
- 旗标必须置于 resume 子命令之前：codex exec -s <sandbox> --skip-git-repo-check
  resume <thread-id> - --json -o <file>；prompt 走 stdin（"-"）。
- stdout 事件流块缓冲，退出后才可完整读取；运行中判活靠 rollout 轮次文件实时追加。
- 事件：thread.started(thread_id) → turn.started → item.completed(agent_message)
  → turn.completed(usage)。完成谓词 = turn.completed。
- 每轮新建 sessions/YYYY/MM/DD/rollout-<ts>-<turn-uuid>.jsonl，首行
  session_meta.session_id 即会话 id，逐事件实时落盘。
- Desktop 0.155+ 写入的线程需 CLI >= 0.157（0.145 反序列化 subagent-completed
  变体失败，报 thread/resume -32603）。
- Desktop 正打开的会话持有线程写入者锁，外部 resume 报 "already has an active
  writer"（-32600）；--wait-writer-minutes > 0 时等待其释放后重试，超时报忙退出。
- 无内建超时；本工具对子进程计时，超时 taskkill /T /F 杀进程树，日志保留。
"""
import argparse
import datetime
import hashlib
import json
import os
import pathlib
import re
import shlex
import shutil
import subprocess
import sys
import time

EXIT_OK = 0
EXIT_LOCK_BUSY = 2
EXIT_THREAD_BUSY = 3
EXIT_TIMEOUT = 4
EXIT_NO_PIN = 5
EXIT_EXEC_FAILED = 6
EXIT_USAGE = 7
EXIT_BATCH_EXISTS = 8
# 事件流里出现 Git 写命令：该轮无效（不自动重跑，交人工核对）。
EXIT_INVALID = 9
# 超时杀树后验证整棵进程树消亡的有界等待（秒）。
KILL_WAIT_SECONDS = 10.0
TREE_POLL_SECONDS = 0.5

SANDBOX_CHOICES = ("read-only", "workspace-write", "danger-full-access")

# 事件流里的 Git 写子命令。Windows 沙箱先给 -C 目录授可写 ACE，随后对工作树
# Git 元数据（.git 指针、主仓 .git/worktrees/<名>、gitdir）显式 Deny，所以
# workspace-write 档下这些命令按设计不可能成功；出现即说明派发口径不对。
GIT_WRITE_SUBCOMMANDS = frozenset((
    "add", "am", "apply", "branch", "checkout", "cherry-pick", "clean",
    "commit", "config", "fetch", "filter-branch", "gc", "merge", "mv",
    "notes", "pack-refs", "prune", "pull", "push", "rebase", "reflog",
    "remote", "repack", "replace", "reset", "restore", "revert", "rm",
    "stash", "submodule", "switch", "symbolic-ref", "tag", "update-ref",
    "worktree",
))
# 这些全局选项自带一个值，跳过值才能读到真正的子命令（如 git -C <dir> add）。
GIT_GLOBAL_OPTS_WITH_VALUE = frozenset((
    "-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path",
    "--config-env", "--super-prefix", "--attr-source",
))
GIT_TOKEN_RE = re.compile(r"(?<![\w.-])git(?:\.exe)?(?![\w.-])", re.IGNORECASE)

# 强制安全口径：每轮必须带齐，缺一项即拒绝启动（不再依赖 config.toml 兜底）。
# 11 个 --disable 经 `codex features list` 确认真实存在（2026-12-09）。
DEFAULT_MODEL = "gpt-6.2-astra"
DEFAULT_REASONING_EFFORT = "max"
DISABLED_FEATURES = (
    "plugins", "hooks", "computer_use", "browser_use",
    "browser_use_external", "browser_use_full_cdp_access",
    "in_app_browser", "apps", "daemon_auto_start", "memories",
    "local_thread_store_compression",
)
FORCED_CODEX_CONFIG = (
    ("notify", "[]"),
    ("mcp_servers.node_repl.enabled", "false"),
)
FORBIDDEN_CODEX_ARGS = (
    "--dangerously-bypass-approvals-and-sandbox",
    "--dangerously-bypass-hook-trust",
    "--approve-for-me",
    "--ignore-user-config",
    "--yolo",
)
SAFE_VALUE_RE = re.compile(r"^[A-Za-z0-9._-]+$")
# 风险功能痕迹：事件项类型、命令/输出文本与 stderr 的判定标记。
RISK_ITEM_TYPE_MARKERS = (
    "mcp_tool_call", "computer_use", "computer-use", "browser",
    "hook", "daemon", "notify",
)
RISK_TEXT_MARKERS = (
    "node_repl", "codex-computer-use", "computer_use", "computer-use",
    "browser_use", "browser-use", "in_app_browser", "app-server daemon",
    "daemon_auto_start", "ralph-loop",
)
UNDER_DEVELOPMENT_RE = re.compile(
    r"Under-development features enabled:\s*([A-Za-z0-9_,\s]+)",
    re.IGNORECASE)


def default_home():
    base = os.environ.get("CODEX_HOME") or str(
        pathlib.Path.home() / ".codex")
    return str(pathlib.Path(base) / "headroom-cache" / "codex-bridge")


def default_codex_home():
    return os.environ.get("CODEX_HOME") or str(pathlib.Path.home() / ".codex")


def default_cli():
    vendor = pathlib.Path(os.environ.get("APPDATA", "")) / "npm" / "node_modules" / (
        "@openai") / "codex" / "node_modules" / "@openai" / "codex-win32-x64" / (
        "vendor") / "x86_64-pc-windows-msvc" / "bin" / "codex.exe"
    if vendor.is_file():
        return str(vendor)
    found = shutil.which("codex") or shutil.which("codex.exe")
    if not found:
        raise SystemExit("codex CLI not found on PATH; pass --cli explicitly")
    return found


def _atomic_write_json(path, payload):
    tmp = str(path) + ".tmp"
    with open(tmp, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False, indent=2, sort_keys=True)
    os.replace(tmp, str(path))


def _now_iso():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def iter_turn_files(codex_home, max_depth_days=14):
    """按 mtime 新→旧产出 sessions/YYYY/MM/DD/rollout-*.jsonl 的候选路径。"""
    root = pathlib.Path(codex_home) / "sessions"
    if not root.is_dir():
        return
    day_dirs = []
    for path in root.glob("*/*/*"):
        if path.is_dir():
            day_dirs.append(path)
    day_dirs.sort(key=lambda p: p.name, reverse=True)
    for day in day_dirs[:max_depth_days]:
        files = list(day.glob("rollout-*.jsonl"))
        files.sort(key=lambda p: p.stat().st_mtime, reverse=True)
        for path in files:
            yield path


def _turn_file_matches(path, thread_id):
    try:
        with open(path, "r", encoding="utf-8") as handle:
            first = handle.readline()
        meta = json.loads(first).get("payload", {})
    except (OSError, ValueError):
        return False
    return thread_id in (meta.get("session_id"), meta.get("thread_id"),
                         meta.get("parent_thread_id"))


def find_newest_turn_file(codex_home, thread_id):
    for path in iter_turn_files(codex_home):
        if _turn_file_matches(path, thread_id):
            return path
    return None


def _norm_cwd(value):
    try:
        return os.path.normcase(str(pathlib.Path(value).resolve()))
    except OSError:
        return os.path.normcase(str(value))


def discover_newest_session(codex_home, cwd):
    """返回 cwd 匹配的最新会话 id（读 session_meta 首行，resolved 后比较）。"""
    want = _norm_cwd(cwd)
    for path in iter_turn_files(codex_home):
        try:
            with open(path, "r", encoding="utf-8") as handle:
                meta = json.loads(handle.readline()).get("payload", {})
        except (OSError, ValueError):
            continue
        meta_cwd = meta.get("cwd")
        if meta_cwd and _norm_cwd(meta_cwd) == want:
            return meta.get("session_id") or meta.get("id"), path
    return None, None


def is_stable(path, seconds):
    """rollout 轮次文件在 seconds 内尺寸与 mtime 均未变化才视为空闲。"""
    if path is None:
        return True
    path = pathlib.Path(path)

    def snap():
        st = path.stat()
        return (st.st_size, st.st_mtime_ns)

    first = snap()
    time.sleep(seconds)
    return snap() == first


class SessionLock:
    def __init__(self, home, session_id):
        digest = hashlib.sha256(os.path.normcase(session_id).encode()).hexdigest()
        self.path = pathlib.Path(home) / "locks" / ("session-%s.lock" % digest[:16])
        self.fd = None

    def acquire(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        try:
            self.fd = os.open(str(self.path), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        except FileExistsError:
            return False
        os.write(self.fd, json.dumps({
            "pid": os.getpid(), "acquiredAt": _now_iso()}).encode())
        return True

    def release(self, keep=False):
        if self.fd is not None:
            os.close(self.fd)
            self.fd = None
            if keep:
                return
            try:
                os.unlink(str(self.path))
            except FileNotFoundError:
                pass


def _pid_alive(pid):
    """True=确认存活，False=确认消亡，None=无法确认（调用方按存活保守处理）。"""
    if os.name != "nt":
        try:
            os.kill(pid, 0)
            return True
        except OSError:
            return False
    try:
        probe = subprocess.run(["tasklist", "/FI", "PID eq %d" % pid, "/NH"],
                               capture_output=True, timeout=10,
                               creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except (OSError, subprocess.SubprocessError):
        return None  # 命令失败/超时：未知
    if probe.returncode != 0:
        return None  # tasklist 非零退出：未知（如 Access denied）
    stdout = (probe.stdout or b"").decode("utf-8", errors="replace")
    if str(pid) in stdout:
        return True
    if stdout.strip():
        return False  # 过滤器无匹配（本地化 INFO 行），确认消亡
    return None  # rc0 但输出为空：无法判断


def _descendant_pids(root_pid):
    """Return all live descendant PIDs of root, or None when the enumeration
    itself is unreliable (caller must then treat cleanup as unconfirmed)."""
    if os.name != "nt":
        try:
            r = subprocess.run(["pgrep", "-P", str(root_pid)],
                               capture_output=True, text=True)
        except OSError:
            return None
        if r.returncode not in (0, 1):
            return None
        return [int(x) for x in (r.stdout or "").split()]
    ps = ("$q=[System.Collections.Queue]::new();$q.Enqueue(%d);"
          "while($q.Count){$p=$q.Dequeue();"
          "Get-CimInstance -ClassName Win32_Process -Filter \"ParentProcessId=$p\" | "
          "ForEach-Object{$q.Enqueue([int]$_.ProcessId);[int]$_.ProcessId}}") % root_pid
    try:
        r = subprocess.run(["powershell", "-NoProfile", "-Command", ps],
                           capture_output=True, timeout=25,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except (OSError, subprocess.SubprocessError):
        return None
    if r.returncode != 0:
        return None
    if (r.stderr or b"").strip():
        return None  # CIM 非终止错误会落在 stderr：枚举不可靠
    try:
        return [int(x) for x in (r.stdout or b"").decode("utf-8",
                                                         errors="replace").split()]
    except ValueError:
        return None


def kill_tree(pid):
    if os.name != "nt":
        proc = subprocess.run(["kill", "-9", str(pid)], check=False)
        return proc.returncode == 0
    try:
        proc = subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"],
                              capture_output=True, check=False, timeout=15)
    except (OSError, subprocess.SubprocessError):
        return False
    return proc.returncode == 0


def parse_events(events_path):
    """返回 (completed, answer, usage, thread_id)。stdout 块缓冲，退出后解析。"""
    completed, answer, usage, thread_id = False, None, None, None
    try:
        with open(events_path, "r", encoding="utf-8-sig") as handle:
            for line in handle:
                line = line.strip()
                if not line:
                    continue
                try:
                    event = json.loads(line)
                except ValueError:
                    continue
                kind = event.get("type")
                if kind == "thread.started":
                    thread_id = event.get("thread_id") or thread_id
                elif kind == "item.completed":
                    item = event.get("item") or {}
                    if item.get("type") == "agent_message":
                        answer = item.get("text")
                elif kind == "turn.completed":
                    completed = True
                    usage = event.get("usage")
    except OSError:
        pass
    return completed, answer, usage, thread_id


def _command_text(item):
    if not isinstance(item, dict):
        return None
    command = item.get("command")
    if isinstance(command, str):
        return command
    if isinstance(command, (list, tuple)):
        return " ".join(str(part) for part in command)
    return None


def find_git_writes(command):
    """返回 command 里出现的 Git 写子命令（按出现顺序去重）。

    保守判定：只取 `git` 之后第一个非选项 token 作为子命令，命令包装
    （powershell -Command "git add -A"）与 `git -C <dir> add` 都能识别；
    git branch/tag/remote 这类可读可写子命令一律按写处理。误判方向是
    「判无效」而不是放行，交人工核对。
    """
    if not command:
        return []
    found = []
    for match in GIT_TOKEN_RE.finditer(command):
        segment = command[match.end():]
        segment = re.split(r"[;&|\n]", segment, maxsplit=1)[0].strip(" \t\"'`")
        if not segment:
            continue
        try:
            tokens = shlex.split(segment, posix=False)
        except ValueError:
            tokens = segment.split()
        index, subcommand = 0, None
        while index < len(tokens):
            token = tokens[index]
            if token in GIT_GLOBAL_OPTS_WITH_VALUE:
                index += 2
                continue
            if token.startswith("-"):
                index += 1
                continue
            subcommand = token
            break
        if subcommand in GIT_WRITE_SUBCOMMANDS and subcommand not in found:
            found.append(subcommand)
    return found


def scan_git_writes(events_path):
    """扫描 codex --json 事件流的 command_execution，返回 (违规, 坏行数)。

    同一 item id 的 started/updated/completed 只记一条；事件没有时间戳时
    用 observedAt 记录扫描时刻，并附事件行号。文件缺失视为无违规。
    """
    violations, parse_errors, seen = [], 0, set()
    try:
        handle = open(events_path, "r", encoding="utf-8-sig")
    except OSError:
        return violations, parse_errors
    with handle:
        for line_number, line in enumerate(handle, 1):
            line = line.strip()
            if not line:
                continue
            try:
                event = json.loads(line)
            except ValueError:
                parse_errors += 1
                continue
            if event.get("type") not in ("item.started", "item.updated",
                                          "item.completed"):
                continue
            item = event.get("item")
            command = _command_text(item)
            if not command:
                continue
            item_id = item.get("id") if isinstance(item, dict) else None
            for subcommand in find_git_writes(command):
                key = (item_id, command, subcommand) if item_id else (
                    line_number, command, subcommand)
                if key in seen:
                    continue
                seen.add(key)
                violations.append({
                    "subcommand": subcommand,
                    "command": command,
                    "eventLine": line_number,
                    "eventTime": (event.get("ts") or event.get("timestamp")
                                  or event.get("at")),
                    "observedAt": _now_iso(),
                })
    return violations, parse_errors


def security_plan(model, reasoning_effort, ephemeral, allowed_features):
    allowed = set(allowed_features or ())
    return {
        "model": model,
        "reasoning_effort": reasoning_effort,
        "ephemeral": bool(ephemeral),
        "disabled_features": [feature for feature in DISABLED_FEATURES
                              if feature not in allowed],
        "allowed_features": [feature for feature in DISABLED_FEATURES
                             if feature in allowed],
    }


def required_codex_args(plan):
    args = ["-a", "never", "exec"]
    if plan["ephemeral"]:
        args.append("--ephemeral")
    for key, value in FORCED_CODEX_CONFIG:
        args += ["-c", "%s=%s" % (key, value)]
    args += ["-m", plan["model"]]
    args += ["-c", 'model_reasoning_effort="%s"' % plan["reasoning_effort"]]
    for feature in plan["disabled_features"]:
        args += ["--disable", feature]
    return args


def validate_codex_argv(argv, plan):
    """强制口径自检；返回错误文本或 None。缺项/越权开关一律拒绝启动。"""
    expected = required_codex_args(plan)
    cursor = 0
    for token in expected:
        try:
            cursor = argv.index(token, cursor) + 1
        except ValueError:
            return "missing required security argument: %s" % token
    if argv.index("-a") > argv.index("exec"):
        return "-a never must precede exec"
    if "resume" not in argv:
        return "missing required security argument: resume"
    if "-C" not in argv:
        return "missing required security argument: -C"
    position = argv.index("-C")
    if position + 1 >= len(argv) or argv[position + 1].startswith("-"):
        return "-C requires a worktree directory"
    if position > argv.index("resume"):
        return "-C must precede resume"
    for forbidden in FORBIDDEN_CODEX_ARGS:
        if forbidden in argv:
            return "forbidden argument present: %s" % forbidden
    return None


def _event_payload(event):
    if not isinstance(event, dict):
        return None
    payload = event.get("payload")
    return payload if isinstance(payload, dict) else event


def _extract_effective(payload):
    """从 rollout turn_context / thread_settings_applied 提取生效值。"""
    values = {}
    if not isinstance(payload, dict):
        return values
    settings = payload.get("thread_settings")
    if isinstance(settings, dict):
        payload = settings
    if payload.get("model"):
        values["model"] = payload["model"]
    effort = payload.get("effort")
    if effort is None:
        effort = payload.get("reasoning_effort")
    if effort is not None:
        values["reasoning_effort"] = effort
    if payload.get("approval_policy") is not None:
        values["approval_policy"] = payload["approval_policy"]
    sandbox = payload.get("sandbox_policy")
    if isinstance(sandbox, dict):
        sandbox = sandbox.get("type")
    if sandbox is not None:
        values["sandbox_policy"] = sandbox
    if "disabled_plugin_ids" in payload:
        values["disabled_plugin_ids"] = payload.get("disabled_plugin_ids") or []
    return values


def read_effective_from_events(events_path):
    values, observed = {}, []
    try:
        handle = open(events_path, "r", encoding="utf-8-sig")
    except OSError:
        return values, observed
    with handle:
        for line in handle:
            line = line.strip()
            if not line:
                continue
            try:
                event = json.loads(line)
            except ValueError:
                continue
            found = _extract_effective(_event_payload(event))
            if found:
                values.update(found)
                kind = event.get("type")
                payload = event.get("payload")
                if isinstance(payload, dict) and payload.get("type"):
                    kind = "%s:%s" % (kind, payload.get("type"))
                if kind not in observed:
                    observed.append(kind)
    return values, observed


def read_effective_from_rollout(codex_home, session_id, not_before=None):
    path = find_newest_turn_file(codex_home, session_id)
    if path is None:
        return {}, None, "no rollout file for this session"
    try:
        if not_before is not None and path.stat().st_mtime < not_before - 5:
            return {}, None, "newest rollout predates this dispatch"
    except OSError:
        return {}, str(path), "rollout stat failed"
    values, seen_context = {}, False
    try:
        with open(path, "r", encoding="utf-8-sig") as handle:
            for index, line in enumerate(handle):
                if index > 600:
                    break
                line = line.strip()
                if not line:
                    continue
                try:
                    event = json.loads(line)
                except ValueError:
                    continue
                kind = event.get("type")
                payload = event.get("payload")
                if not isinstance(payload, dict):
                    continue
                if kind == "turn_context":
                    values.update(_extract_effective(payload))
                    seen_context = True
                elif (kind == "event_msg"
                      and payload.get("type") == "thread_settings_applied"):
                    values.update(_extract_effective(payload))
                    seen_context = True
                if seen_context and index > 40:
                    break
    except OSError:
        return {}, str(path), "rollout unreadable"
    return values, str(path), None if values else "rollout had no turn_context"


def scan_risk_activity(events_path, stderr_path=None):
    """扫描风险功能痕迹：MCP 工具、computer use、browser、hooks、daemon、notify。"""
    findings, seen = [], set()
    try:
        handle = open(events_path, "r", encoding="utf-8-sig")
    except OSError:
        handle = None
    if handle is not None:
        with handle:
            for line_number, line in enumerate(handle, 1):
                line = line.strip()
                if not line:
                    continue
                try:
                    event = json.loads(line)
                except ValueError:
                    continue
                item = event.get("item")
                if not isinstance(item, dict):
                    continue
                item_type = str(item.get("type") or "")
                lowered_type = item_type.lower()
                if any(marker in lowered_type
                       for marker in RISK_ITEM_TYPE_MARKERS):
                    key = ("item", line_number, item_type,
                           item.get("server"), item.get("tool"))
                    if key not in seen:
                        seen.add(key)
                        findings.append({
                            "kind": "item:%s" % item_type,
                            "server": item.get("server"),
                            "tool": item.get("tool"),
                            "eventLine": line_number,
                            "observedAt": _now_iso(),
                        })
                message = str(item.get("message") or "")
                match = UNDER_DEVELOPMENT_RE.search(message)
                if match:
                    for feature in re.split(r"[,\s]+", match.group(1).strip()):
                        key = ("feature", feature)
                        if feature and key not in seen:
                            seen.add(key)
                            findings.append({
                                "kind": "feature_enabled",
                                "feature": feature,
                                "eventLine": line_number,
                                "observedAt": _now_iso(),
                            })
                command = _command_text(item)
                if command:
                    lowered = command.lower()
                    marker = next((candidate for candidate in RISK_TEXT_MARKERS
                                   if candidate in lowered), None)
                    if marker:
                        key = ("command", marker, command)
                        if key not in seen:
                            seen.add(key)
                            findings.append({
                                "kind": "command",
                                "marker": marker,
                                "command": command,
                                "eventLine": line_number,
                                "observedAt": _now_iso(),
                            })
    if stderr_path:
        try:
            with open(stderr_path, "r", encoding="utf-8",
                      errors="replace") as handle:
                text = handle.read()
        except OSError:
            text = ""
        lowered = text.lower()
        marker = next((candidate for candidate in RISK_TEXT_MARKERS
                       if candidate in lowered), None)
        if marker:
            findings.append({"kind": "stderr", "marker": marker,
                             "observedAt": _now_iso()})
    return findings


def build_argv(cli, sandbox, session_id, out_dir, add_dirs=(), plan=None,
               cwd=None):
    plan = plan or security_plan(DEFAULT_MODEL, DEFAULT_REASONING_EFFORT,
                                 True, ())
    argv = [cli] + required_codex_args(plan)
    argv += ["-s", sandbox]
    if cwd:
        argv += ["-C", str(cwd)]
    argv += ["--skip-git-repo-check"]
    for extra in add_dirs:
        argv += ["--add-dir", str(extra)]
    argv += ["resume", session_id, "-", "--json",
             "-o", str(pathlib.Path(out_dir) / "last.txt")]
    return argv


def read_prompt(args):
    if args.prompt_file == "-":
        return sys.stdin.read()
    with open(args.prompt_file, "r", encoding="utf-8") as handle:
        return handle.read()


WRITER_BUSY_MARKER = "already has an active writer"


def _notify(title, body):
    """Fire-and-forget Windows balloon toast so the operator can keep the
    desktop visible; failures are silently ignored (never blocks a wake)."""
    if os.name != "nt":
        return
    try:
        script = ("Add-Type -AssemblyName System.Windows.Forms;"
                  "Add-Type -AssemblyName System.Drawing;"
                  "$n = New-Object System.Windows.Forms.NotifyIcon;"
                  "$n.Icon = [System.Drawing.SystemIcons]::Information;"
                  "$n.Visible = $true;"
                  "$n.ShowBalloonTip(8000, '%s', '%s', "
                  "[System.Windows.Forms.ToolTipIcon]::Info);"
                  "Start-Sleep -Seconds 9; $n.Dispose()"
                  % (title.replace("'", "''"), body.replace("'", "''")))
        subprocess.Popen(["powershell", "-NoProfile", "-Command", script],
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                         creationflags=subprocess.CREATE_NO_WINDOW)
    except (OSError, ValueError):
        pass


def _attempt(argv, prompt, events_path, err_path, cwd, timeout_minutes,
             poll_seconds):
    """单次派发：返回 (exit_code, state, duration, cleanup_confirmed)。
    state ∈ running/timeout；句柄在等待结束后显式关闭（无 ResourceWarning）。"""
    started = time.monotonic()
    out_handle = open(events_path, "wb")
    err_handle = open(err_path, "wb")
    try:
        proc = subprocess.Popen(
            argv, stdin=subprocess.PIPE, stdout=out_handle,
            stderr=err_handle, cwd=cwd or None, shell=False)
    except Exception:
        out_handle.close()
        err_handle.close()
        raise
    try:
        proc.stdin.write(prompt.encode("utf-8"))
        proc.stdin.close()
    except OSError:
        pass
    state, exit_code = "running", None
    cleanup_confirmed = False
    deadline = time.monotonic() + timeout_minutes * 60
    try:
        while True:
            exit_code = proc.poll()
            if exit_code is not None:
                cleanup_confirmed = True
                break
            if time.monotonic() > deadline:
                descendants = _descendant_pids(proc.pid)
                rc_ok = kill_tree(proc.pid)
                survivors = [p for p in ([proc.pid] + (descendants or []))
                             if _pid_alive(p) is not False]
                if survivors:
                    # repair pass: finish whatever the tree kill missed
                    for pid in survivors:
                        kill_tree(pid)
                wait_until = time.monotonic() + KILL_WAIT_SECONDS
                while True:
                    alive = [p for p in ([proc.pid] + (descendants or []))
                             if _pid_alive(p) is not False]
                    if not alive and proc.poll() is not None:
                        cleanup_confirmed = True
                        break
                    if time.monotonic() > wait_until:
                        break
                    time.sleep(TREE_POLL_SECONDS)
                if descendants is None or not rc_ok:
                    # 无法枚举子树或杀树异常：保守视作未确认，调用方保留锁
                    cleanup_confirmed = False
                exit_code = proc.poll()
                state = "timeout"
                break
            time.sleep(poll_seconds)
    finally:
        try:
            proc.stdin.close()
        except (OSError, ValueError):
            pass
        out_handle.close()
        err_handle.close()
    return exit_code, state, round(time.monotonic() - started, 2), cleanup_confirmed


def cmd_wake(args):
    home = pathlib.Path(args.home)
    pin_path = home / "session.json"
    session_id = args.session_id
    if not session_id:
        if not pin_path.is_file():
            print(json.dumps({"ok": False, "error": "no pinned session; run pin first"}),
                  file=sys.stderr)
            return EXIT_NO_PIN
        session_id = json.loads(pin_path.read_text(encoding="utf-8"))["session_id"]

    lock = SessionLock(args.home, session_id)
    if not lock.acquire():
        print(json.dumps({"ok": False, "error": "wake already in progress for session",
                          "lock": str(lock.path)}), file=sys.stderr)
        return EXIT_LOCK_BUSY
    cleanup_uncertain = False
    try:
        jobs_dir = home / "jobs"
        jobs_dir.mkdir(parents=True, exist_ok=True)
        claim_path = jobs_dir / ("%s.json" % args.batch)
        try:
            with open(str(claim_path), "x", encoding="utf-8") as handle:
                json.dump({"id": args.batch, "state": "claimed",
                           "sessionId": session_id, "claimedAt": _now_iso()},
                          handle, ensure_ascii=False)
        except FileExistsError:
            print(json.dumps({"ok": False, "state": "already_claimed",
                              "error": "batch already claimed; reuse a new "
                                       "batch id to preserve prior evidence",
                              "jobsRecord": str(claim_path)}), file=sys.stderr)
            return EXIT_BATCH_EXISTS
        newest = find_newest_turn_file(args.codex_home, session_id)
        if newest is not None and not args.skip_stable:
            if not is_stable(newest, args.stable_seconds):
                print(json.dumps({"ok": False, "error": "thread turn file still growing; "
                                  "desktop may be mid-turn", "rollout": str(newest)}),
                      file=sys.stderr)
                return EXIT_THREAD_BUSY

        out_dir = home / "wakes" / ("%s-%s" % (
            datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ"),
            args.batch))
        out_dir.mkdir(parents=True, exist_ok=True)
        if args.log:
            events_path = pathlib.Path(args.log).resolve()
            events_path.parent.mkdir(parents=True, exist_ok=True)
        else:
            events_path = out_dir / "events.jsonl"
        err_path = pathlib.Path(str(events_path) + ".err")
        prompt = read_prompt(args)
        plan = security_plan(args.model, args.reasoning_effort,
                             not args.no_ephemeral, args.allow_feature)
        overrides = {}
        if plan["model"] != DEFAULT_MODEL:
            overrides["model"] = plan["model"]
        if plan["reasoning_effort"] != DEFAULT_REASONING_EFFORT:
            overrides["reasoning_effort"] = plan["reasoning_effort"]
        if not plan["ephemeral"]:
            overrides["ephemeral"] = False
        if plan["allowed_features"]:
            overrides["allowed_features"] = plan["allowed_features"]
        argv = build_argv(args.cli, args.sandbox, session_id, out_dir,
                          add_dirs=[pathlib.Path(p).resolve()
                                    for p in (args.add_dirs or [])],
                          plan=plan, cwd=args.cwd)
        argv_error = validate_codex_argv(argv, plan)
        if argv_error:
            print(json.dumps({"ok": False, "error": argv_error},
                             ensure_ascii=False), file=sys.stderr)
            return EXIT_USAGE

        started_epoch = time.time()
        duration = 0.0
        exit_code, state = None, "failed"
        cleanup_confirmed = True
        writer_busy = False
        started_iso = _now_iso()
        wait_deadline = time.monotonic() + args.wait_writer_minutes * 60
        notified_wait = False
        while True:
            exit_code, state, duration, cleanup_confirmed = _attempt(
                argv, prompt, events_path, err_path, args.cwd,
                args.timeout_minutes, args.poll_seconds)
            if state == "timeout" or exit_code == 0:
                break
            err_text = ""
            try:
                err_text = err_path.read_text(encoding="utf-8", errors="replace")
            except OSError:
                pass
            if WRITER_BUSY_MARKER not in err_text:
                break
            writer_busy = True
            if args.wait_writer_minutes > 0 and time.monotonic() < wait_deadline:
                if args.notify and not notified_wait:
                    notified_wait = True
                    _notify("Codex 唤醒等待中",
                            "目标会话被占用（Desktop 正打开）；切离该会话后自动继续")
                time.sleep(max(args.poll_seconds * 5, 15.0))
                continue
            break

        completed, answer, usage, reported_id = parse_events(events_path)
        git_writes, event_parse_errors = scan_git_writes(events_path)
        risk_activity = scan_risk_activity(events_path, err_path)
        effective_events, effective_event_sources = read_effective_from_events(
            events_path)
        effective_rollout, session_file, rollout_note = (
            read_effective_from_rollout(args.codex_home, session_id,
                                        started_epoch))
        if plan["ephemeral"]:
            if session_file:
                rollout_note = ("ephemeral requested but a new rollout "
                                "appeared: %s" % session_file)
            else:
                rollout_note = "ephemeral session: no rollout is persisted"
        if state == "timeout" and not cleanup_confirmed:
            cleanup_uncertain = True
        if state != "timeout":
            state = "completed" if completed and exit_code == 0 else "failed"
        identity_error = None
        if state == "completed":
            if not reported_id:
                state = "failed"
                identity_error = ("thread identity missing from the event "
                                  "stream; cannot prove the pinned session "
                                  "answered")
            elif reported_id != session_id:
                state = "failed"
                identity_error = ("session identity mismatch: requested %s, "
                                  "thread.started returned %s"
                                  % (session_id, reported_id))
        argv_effective = {
            "model": plan["model"],
            "reasoning_effort": plan["reasoning_effort"],
            "approval_policy": "never",
            "sandbox_policy": args.sandbox,
            "ephemeral": plan["ephemeral"],
            "disabled_plugin_ids": None,
            "disabled_features": plan["disabled_features"],
            "session_file": session_file,
            "session_persisted": bool(session_file),
        }
        observed = {}
        sources = {key: "argv" for key in (
            "model", "reasoning_effort", "approval_policy", "sandbox_policy",
            "ephemeral", "disabled_features", "session_file")}
        for key in ("model", "reasoning_effort", "approval_policy",
                    "sandbox_policy", "disabled_plugin_ids"):
            if key in effective_rollout:
                observed[key] = effective_rollout[key]
                sources[key] = "rollout"
            elif key in effective_events:
                observed[key] = effective_events[key]
                sources[key] = "events"
        effective = dict(argv_effective)
        effective.update(observed)
        feature_state = {}
        for feature in ("memories", "local_thread_store_compression"):
            feature_state[feature] = (
                "disabled" if feature in plan["disabled_features"]
                else "allowed_by_override")
            sources["feature:" + feature] = "argv"
        for finding in risk_activity:
            if finding["kind"] == "feature_enabled":
                feature_state[finding["feature"]] = "enabled"
                sources["feature:" + finding["feature"]] = "events"
        effective["feature_state"] = feature_state
        effective["sources"] = sources
        if session_file:
            sources["session_file"] = "rollout"
            effective["session_dir"] = str(pathlib.Path(session_file).parent)
        effective["rollout_note"] = rollout_note
        if effective_event_sources:
            effective["observed_event_types"] = effective_event_sources
        mismatches = []
        for key, expected_value in (
                ("model", plan["model"]),
                ("reasoning_effort", plan["reasoning_effort"]),
                ("approval_policy", "never"),
                ("sandbox_policy", args.sandbox)):
            if key in observed and observed[key] != expected_value:
                mismatches.append("%s requested=%r effective=%r"
                                  % (key, expected_value, observed[key]))
        if plan["ephemeral"] and session_file:
            mismatches.append("ephemeral requested but rollout written: %s"
                              % session_file)
        invalid_reasons = []
        if git_writes:
            invalid_reasons.append(
                "git write command detected in the event stream: %s"
                % "; ".join(entry["command"] for entry in git_writes[:3]))
        if risk_activity:
            invalid_reasons.append(
                "risk feature activity detected: %s"
                % "; ".join(
                    entry["kind"] + ("=" + entry["feature"]
                                     if entry.get("feature") else "")
                    for entry in risk_activity[:3]))
        if mismatches:
            invalid_reasons.append("effective config mismatch: %s"
                                   % "; ".join(mismatches))
        security_error = None
        if invalid_reasons:
            state = "invalid"
            security_error = ("security policy violation; round is void and "
                              "must not be re-run automatically: %s"
                              % " | ".join(invalid_reasons))
        record = {
            "id": args.batch, "title": args.title, "worktree": args.cwd,
            "state": state, "runner": "run_codex", "sandbox": args.sandbox,
            "mode": "headless", "sessionMode": "resume",
            "resumedFrom": session_id, "sessionId": session_id,
            "returnedSessionId": reported_id,
            "startedAt": started_iso, "finishedAt": _now_iso(),
            "exitCode": exit_code, "durationSeconds": duration,
            "cleanupUncertain": cleanup_uncertain,
            "logPath": str(events_path), "stderrPath": str(err_path),
            "gitWriteViolations": git_writes,
            "riskActivity": risk_activity,
            "effectiveConfig": effective,
            "security": {
                "model": plan["model"],
                "reasoning_effort": plan["reasoning_effort"],
                "ephemeral": plan["ephemeral"],
                "disabled_features": plan["disabled_features"],
                "overrides": overrides,
            },
            "codexArgv": argv,
            "eventParseErrors": event_parse_errors,
            "error": security_error if security_error else
            identity_error if identity_error else
            None if state == "completed" else
            "turn did not complete before timeout" +
            ("" if cleanup_confirmed else "; process cleanup unconfirmed, "
             "session lock retained") if state == "timeout" else
            "thread writer busy (desktop holds the session open)" if writer_busy
            else "codex exited without turn.completed",
            "usage": usage,
        }
        _atomic_write_json(jobs_dir / ("%s.json" % args.batch), record)
        if args.notify:
            if state == "completed":
                preview = (answer or "").strip().replace("\n", " ")[:80]
                _notify("GPT 已应答（%ds）" % round(duration), preview or "无文本答复")
            elif state == "invalid":
                _notify("Codex 派发无效", "安全口径校验未通过；该轮作废，不自动重跑")
            elif state == "timeout":
                _notify("Codex 唤醒超时", "已达 --timeout-minutes 上限，进程树已终止")
            else:
                _notify("Codex 唤醒失败", "writer busy" if writer_busy else "退出码 %s" % exit_code)
        result = {"ok": state == "completed", "state": state,
                  "sandbox": args.sandbox,
                  "securityOverrides": overrides,
                  "effectiveConfig": effective,
                  "riskActivity": risk_activity,
                  "gitWriteViolations": git_writes,
                  "writerBusy": writer_busy, "sessionId": session_id,
                  "returnedSessionId": reported_id,
                  "cleanupUncertain": cleanup_uncertain,
                  "answer": answer,
                  "usage": usage, "durationSeconds": duration,
                  "exitCode": exit_code, "jobsRecord":
                  str(jobs_dir / ("%s.json" % args.batch)),
                  "outDir": str(out_dir)}
        print(json.dumps(result, ensure_ascii=False))
        if state == "completed":
            return EXIT_OK
        if state == "invalid":
            return EXIT_INVALID
        if writer_busy:
            return EXIT_THREAD_BUSY
        return EXIT_TIMEOUT if state == "timeout" else EXIT_EXEC_FAILED
    finally:
        # P2-5: 超时杀树后仍无法确认进程消亡时保留会话锁文件，不盲放行
        # 下一次唤醒；只保留文件、不保留句柄，否则临时目录与凭据清理会被占用。
        lock.release(keep=cleanup_uncertain)


def cmd_pin(args):
    session_id = args.session_id
    if not session_id:
        session_id, turn_path = discover_newest_session(args.codex_home, args.cwd)
        if not session_id:
            print(json.dumps({"ok": False, "error": "no session found for cwd",
                              "cwd": args.cwd}), file=sys.stderr)
            return EXIT_NO_PIN
    else:
        turn_path = find_newest_turn_file(args.codex_home, session_id)
    newest = find_newest_turn_file(args.codex_home, session_id)
    stable = is_stable(newest, args.stable_seconds) if newest else False
    payload = {"session_id": session_id, "cwd": args.cwd,
               "pinnedAt": _now_iso(), "rolloutHint": str(newest) if newest else None,
               "stableAtPin": stable}
    home = pathlib.Path(args.home)
    home.mkdir(parents=True, exist_ok=True)
    _atomic_write_json(home / "session.json", payload)
    print(json.dumps({"ok": True, "sessionId": session_id,
                      "rolloutHint": payload["rolloutHint"],
                      "stable": stable}, ensure_ascii=False))
    return EXIT_OK


def cmd_list(args):
    index_path = pathlib.Path(args.codex_home) / "session_index.jsonl"
    rows = []
    if index_path.is_file():
        with open(index_path, "r", encoding="utf-8") as handle:
            for line in handle:
                line = line.strip()
                if not line:
                    continue
                try:
                    rows.append(json.loads(line))
                except ValueError:
                    continue
    rows = rows[-args.limit:]
    if args.cwd:
        known = {_norm_cwd(args.cwd)}
        matched_ids = set()
        for path in iter_turn_files(args.codex_home, max_depth_days=5):
            try:
                with open(path, "r", encoding="utf-8") as handle:
                    meta = json.loads(handle.readline()).get("payload", {})
            except (OSError, ValueError):
                continue
            meta_cwd = meta.get("cwd")
            if meta_cwd and _norm_cwd(meta_cwd) in known:
                matched_ids.add(meta.get("session_id") or meta.get("id"))
        rows = [row for row in rows if row.get("id") in matched_ids]
    for row in rows:
        print(json.dumps({"id": row.get("id"),
                          "thread_name": (row.get("thread_name") or "")[:60],
                          "updated_at": row.get("updated_at")},
                         ensure_ascii=False))
    return EXIT_OK


def cmd_event_log(args):
    """持久事件登记：以 O_EXCL 认领文件原子授予发送许可。
    同一 event_id 只有一个调用方拿到 duplicate=false；认领即登记，
    登记后发送结果不明也不得盲发第二次。升级前的旧格式日志同样具有
    登记效力：授予许可前先核对；日志损坏无法确认发送状态时保守不重发。"""
    home = pathlib.Path(args.home)
    log = home / "events.jsonl"
    if log.is_file():
        corrupted = False
        try:
            with open(str(log), "r", encoding="utf-8") as handle:
                for line in handle:
                    if not line.strip():
                        continue
                    try:
                        if json.loads(line).get("event_id") == args.event_id:
                            print(json.dumps({"duplicate": True,
                                              "eventId": args.event_id}))
                            return EXIT_OK
                    except ValueError:
                        corrupted = True
                        break
        except OSError:
            corrupted = True
        if corrupted:
            print(json.dumps({"duplicate": True, "eventId": args.event_id,
                              "error": "event log corrupted; resend blocked "
                                       "conservatively"}))
            return EXIT_OK
    digest = hashlib.sha256(args.event_id.encode("utf-8")).hexdigest()[:32]
    claim_dir = home / "events"
    claim_dir.mkdir(parents=True, exist_ok=True)
    claim = claim_dir / (digest + ".claim")
    try:
        with open(str(claim), "x", encoding="utf-8") as handle:
            handle.write(json.dumps({"event_id": args.event_id,
                                     "claimedAt": _now_iso(),
                                     "detail": args.detail or ""},
                                    ensure_ascii=False))
    except FileExistsError:
        print(json.dumps({"duplicate": True, "eventId": args.event_id}))
        return EXIT_OK
    log = home / "events.jsonl"
    with open(str(log), "a", encoding="utf-8") as handle:
        handle.write(json.dumps({"event_id": args.event_id,
                                 "loggedAt": _now_iso(),
                                 "detail": args.detail or ""},
                                ensure_ascii=False) + "\n")
    print(json.dumps({"duplicate": False, "eventId": args.event_id}))
    return EXIT_OK


def build_parser():
    parser = argparse.ArgumentParser(
        description="Wake the pinned Codex session in the same conversation.")
    parser.add_argument("--home", default=default_home(),
                        help="bridge home (default $CODEX_HOME/headroom-cache/codex-bridge)")
    parser.add_argument("--codex-home", default=default_codex_home(),
                        help="Codex home holding sessions/ (default $CODEX_HOME)")
    parser.add_argument("--cli", default=None,
                        help="codex executable (default vendor codex.exe or PATH)")
    sub = parser.add_subparsers(dest="command", required=True)

    p_pin = sub.add_parser("pin", help="pin the shared session id")
    p_pin.add_argument("--session-id", default=None,
                       help="explicit thread id; default: newest session for --cwd")
    p_pin.add_argument("--cwd", default=os.getcwd())
    p_pin.add_argument("--stable-seconds", type=float, default=10.0)
    p_pin.set_defaults(func=cmd_pin)

    p_list = sub.add_parser("list", help="list recent sessions from session_index")
    p_list.add_argument("--cwd", default=None,
                        help="only sessions whose rollout meta cwd matches")
    p_list.add_argument("--limit", type=int, default=10)
    p_list.set_defaults(func=cmd_list)

    p_wake = sub.add_parser("wake", help="inject a prompt into the pinned session")
    p_wake.add_argument("--session-id", default=None,
                        help="override the pinned session id")
    p_wake.add_argument("--prompt-file", required=True,
                        help="prompt text file, or '-' for stdin")
    p_wake.add_argument("--sandbox", choices=SANDBOX_CHOICES, default=None,
                        help="REQUIRED (read-only|workspace-write|"
                             "danger-full-access); a missing value is a usage "
                             "error (exit 7), never a silent default")
    p_wake.add_argument("--model", default=DEFAULT_MODEL,
                        help="forced model (default gpt-6.2-astra); changing "
                             "it is recorded as a security override")
    p_wake.add_argument("--reasoning-effort", default=DEFAULT_REASONING_EFFORT,
                        help="forced reasoning effort (default max); changing "
                             "it is recorded as a security override")
    p_wake.add_argument("--no-ephemeral", action="store_true",
                        help="explicit override: persist the session to "
                             "$CODEX_HOME/sessions (recorded); default keeps "
                             "--ephemeral")
    p_wake.add_argument("--allow-feature", action="append", default=[],
                        choices=DISABLED_FEATURES, dest="allow_feature",
                        help="explicit override: leave one --disable off "
                             "(recorded); repeatable")
    p_wake.add_argument("--batch", default=None,
                        help="registry record id (default wake-<pid>-<ts>)")
    p_wake.add_argument("--title", default="codex wake")
    p_wake.add_argument("--cwd", default=os.getcwd(),
                        help="reported worktree for the registry record")
    p_wake.add_argument("--timeout-minutes", type=float, default=15.0)
    p_wake.add_argument("--wait-writer-minutes", type=float, default=0.0,
                        help="when the thread writer lock is held (desktop has "
                             "the conversation open), retry until released; 0 "
                             "reports busy immediately")
    p_wake.add_argument("--log", type=pathlib.Path, default=None,
                        help="controller-pinned event log path (mirrors run_glm "
                             "--log so jobs records attribute by id/worktree/log)")
    p_wake.add_argument("--add-dir", action="append", type=pathlib.Path,
                        default=[], dest="add_dirs",
                        help="extra writable directory for the codex sandbox "
                             "(e.g. the control job dir holding the report)")
    p_wake.add_argument("--notify", action="store_true",
                        help="Windows balloon toast on waiting/completed/failed "
                             "so the operator can keep the desktop visible")
    p_wake.add_argument("--stable-seconds", type=float, default=30.0)
    p_wake.add_argument("--skip-stable", action="store_true")
    p_wake.add_argument("--poll-seconds", type=float, default=2.0)
    p_wake.set_defaults(func=cmd_wake)

    p_evt = sub.add_parser("event-log",
                           help="register a callback event id (dedup log)")
    p_evt.add_argument("--event-id", required=True)
    p_evt.add_argument("--detail", default="")
    p_evt.set_defaults(func=cmd_event_log)
    return parser


def main(argv=None):
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.cli is None:
        args.cli = default_cli()
    if args.command == "wake" and not args.sandbox:
        print(json.dumps({
            "ok": False,
            "error": "--sandbox is required (read-only|workspace-write|"
                     "danger-full-access); refusing to guess a sandbox tier"},
            ensure_ascii=False), file=sys.stderr)
        return EXIT_USAGE
    if args.command == "wake":
        for name, value in (("--model", args.model),
                            ("--reasoning-effort", args.reasoning_effort)):
            if not SAFE_VALUE_RE.match(value or ""):
                print(json.dumps({"ok": False,
                                  "error": "%s has unsafe characters: %r"
                                           % (name, value)},
                                 ensure_ascii=False), file=sys.stderr)
                return EXIT_USAGE
    if args.command == "wake" and not args.batch:
        args.batch = "wake-%d-%s" % (
            os.getpid(),
            datetime.datetime.now(datetime.timezone.utc).strftime("%H%M%S"))
    if args.command == "wake" and args.timeout_minutes <= 0:
        parser.error("--timeout-minutes must be positive")
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
