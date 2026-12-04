"""Run-bound file tools. No process-global cwd or SDK read-tracking state."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import threading
import time

UUID = r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"
_lock = threading.RLock()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def atomic_write(file, data):
    file.parent.mkdir(parents=True, exist_ok=True)
    fd, temp = tempfile.mkstemp(dir=file.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
        os.replace(temp, file)
    finally:
        Path(temp).unlink(missing_ok=True)


def safe(root, relative, *, existing=False):
    resolved_root = root.resolve(strict=True)
    if resolved_root != root:
        raise ValueError("拒绝链接目录")
    file = root / relative
    if Path(relative).is_absolute() or ':' in relative or any(p in {"..", ".git"} for p in Path(relative).parts):
        raise ValueError("路径必须在本轮目录内")
    resolved = file.resolve(strict=existing)
    if resolved != file or not resolved.is_relative_to(root) or resolved == root:
        raise ValueError("拒绝越界路径或链接")
    if existing and not resolved.is_file():
        raise ValueError("需要普通文件")
    return resolved


class Task:
    def __init__(self, ctx, session_id, *, submitted=False):
        match = re.fullmatch("mxstudio-(" + UUID + ")", session_id or "")
        if not match:
            raise ValueError("需要工作台派发的会话")
        configured = ctx.get_config("workbench_data_dir")
        if not configured or not Path(configured).is_absolute():
            raise ValueError("插件未配置工作台数据目录")
        root = Path(configured).resolve(strict=True)
        self.binding = safe(root, "hermes-plugin-runs/" + match[1] + ".json", existing=True)
        self.info = json.loads(self.binding.read_text(encoding="utf-8"))
        task_id = self.info["task_id"]
        if not re.fullmatch(UUID, task_id):
            raise ValueError("无效任务")
        self.directory = root / "tasks" / task_id
        self.run = self.directory / "runs" / match[1]
        if self.run.resolve(strict=True) != self.run:
            raise ValueError("无效执行目录")
        self.workspace = self.directory / "workspace"
        if self.workspace.resolve(strict=True) != self.workspace:
            raise ValueError("拒绝链接工作目录")
        self.id = match[1]
        self.allow_submitted = submitted
        self.check()

    def check(self):
        state = json.loads((self.directory / "task.json").read_text(encoding="utf-8"))
        if (not self.binding.is_file() or state["run_id"] != self.id or state["status"] != "running"
                or state["stage"] != self.info["stage"] or state["revision"] != self.info["revision"]):
            raise ValueError("本轮已停止或版本已更新")
        if time.time() > self.info["deadline"]:
            raise ValueError("本阶段已达到执行时限；草稿保留")
        if not self.allow_submitted and (self.run / "submission/result.json").exists():
            raise ValueError("成果已提交，本轮工具已关闭")
        return state

    def event(self, kind, **data):
        # Only caller-built metadata, never arguments, model text or tool output.
        row = {"kind": kind, "at": time.time(), **data}
        with _lock, (self.run / "plugin-progress.jsonl").open("a", encoding="utf-8") as stream:
            stream.write(json.dumps(row, ensure_ascii=True) + "\n")

    def read(self, args):
        self.check()
        relative = args["path"]
        if relative.startswith("reference/"):
            file = safe(self.run / "references", relative[len("reference/"):], existing=True)
        else:
            file = safe(self.workspace, relative, existing=True)
        if file.stat().st_size > 2_000_000:
            raise ValueError("文件超过文本读取上限")
        data = file.read_bytes()
        if len(data) > 2_000_000:
            raise ValueError("文件超过文本读取上限")
        image_type = ("image/png" if data.startswith(b"\x89PNG\r\n\x1a\n") else
                      "image/jpeg" if data.startswith(b"\xff\xd8\xff") else None)
        if image_type:
            return {"content": "这是供人工审阅的图片，本工具只返回文件元数据，不提供图像理解。"
                    "请依据已确认候选的画面说明、对应SVG正文或用户明确的视觉规格制作；"
                    "不要用终端扫描像素、OCR或探查依赖来猜图。缺少必要设计信息时明确说明缺口。",
                    "media_type": image_type, "bytes": len(data), "complete": False, "sha256": None}
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            raise ValueError("该附件不是UTF-8文本；请依据附件清单与确认说明核对，不扫描二进制内容") from None
        limit = min(max(int(args.get("limit", 100000)), 1), 200000)
        complete = len(text) <= limit
        return {"content": text[:limit], "complete": complete,
                "sha256": digest(data) if complete else None}

    def write(self, args):
        file = safe(self.workspace, args["path"])
        content = args["content"]
        if not isinstance(content, str) or len(content.encode("utf-8")) > 2_000_000:
            raise ValueError("需要不超过2MB的UTF-8正文")
        with _lock:
            old = file.read_bytes() if file.exists() else None
            if (digest(old) if old is not None else None) != args.get("expected_sha256"):
                raise ValueError("文件已变化，或未完整读取；请重新读取后提交对应sha256")
            self.check()
            # Keep every replaced draft, including before the first candidate exists.
            if old is not None:
                backup = self.run / "drafts" / digest(old)
                if not backup.exists():
                    atomic_write(backup, old)
            atomic_write(file, content.encode("utf-8"))
        return {"saved": args["path"], "sha256": digest(content.encode("utf-8")),
                "next_action": "已保存；不要读回或运行重复自检。剩余最终文本可放入mxstudio_submit.files，一次提交result和所有附件，由工作台校验、渲染。"}

    def submit(self, result, pending=None):
        if len(json.dumps(result, ensure_ascii=False).encode('utf-8')) > 180000:
            raise ValueError("提交正文超过大小上限")
        schema = self.info["schema"]
        if not isinstance(result, dict) or set(result) != set(schema["required"]):
            raise ValueError("提交字段不符合本阶段结构")
        for key, field in schema["properties"].items():
            value = result.get(key)
            if field["type"] == "string":
                if not isinstance(value, str):
                    raise ValueError("文本字段无效")
            elif not isinstance(value, list) or not all(isinstance(v, str) for v in value):
                raise ValueError("列表字段无效")
        if result["kind"] not in {"candidate", "blocked"} or not result["summary"].strip() or not result["content"].strip():
            raise ValueError("需要有效候选或明确阻塞说明")
        artifacts = result["artifacts"]
        if len(artifacts) > 30 or len(set(artifacts)) != len(artifacts):
            raise ValueError("附件列表重复或超限")
        pending = [] if pending is None else pending
        if not isinstance(pending, list) or len(pending) > 30:
            raise ValueError("待保存文件列表超限")
        with _lock:
            self.check()
            updates = {}
            for item in pending:
                if not isinstance(item, dict) or set(item) != {"path", "content", "expected_sha256"}:
                    raise ValueError("待保存文件须包含path、content和expected_sha256")
                name, content = item["path"], item["content"]
                if name not in artifacts or name in updates or not isinstance(content, str):
                    raise ValueError("待保存文件须唯一且列入artifacts")
                data = content.encode("utf-8")
                if len(data) > 2_000_000:
                    raise ValueError("单个待保存文件超过2MB")
                file = safe(self.workspace, name)
                old = file.read_bytes() if file.exists() else None
                if (digest(old) if old is not None else None) != item["expected_sha256"]:
                    raise ValueError("文件已变化，或未完整读取；请重新读取后提交对应sha256")
                updates[name] = data
            if sum(map(len, updates.values())) > 8_000_000:
                raise ValueError("本次待保存文件超过8MB；请先分次保存")
            files, total = {}, 0
            for name in artifacts:
                if name in updates:
                    data = updates[name]
                else:
                    file = safe(self.workspace, name, existing=True)
                    if file.stat().st_size > 64 * 1024 * 1024:
                        raise ValueError("附件超过64MB")
                    data = file.read_bytes()
                    if digest(file.read_bytes()) != digest(data):
                        raise ValueError("附件正在被其他程序修改；请等待保存结束后重试")
                total += len(data)
                if total > 256 * 1024 * 1024 or not data:
                    raise ValueError("附件总量超限或为空")
                files[name] = data
            if result["kind"] == "candidate":
                for name in self.info.get("required_artifacts", []):
                    if name not in files:
                        raise ValueError("缺少本阶段附件：" + name)
                if self.info["stage"] == 7 or (self.info["stage"] == 6 and self.info.get("video_flow") == "mx-studio-short-preview"):
                    for fmt in self.info["formats"]:
                        # Reused draft paths are valid: run identity is enforced
                        # by the binding and frozen submission, not the filename.
                        plans = [n for n in files if n.startswith("motion/") and n.endswith(f"/{fmt}.json")]
                        if len(plans) != 1:
                            raise ValueError(f"artifacts须且只能列一份motion目录内的{fmt}.json最终清单；可复用旧草稿路径")
                        plan = json.loads(files[plans[0]].decode("utf-8-sig"))
                        if plan.get("schema_version") != 2 or plan.get("engine") != "mx-studio":
                            raise ValueError("新制作须提交 mx-studio v2 场景工程，旧 SVG 分层工程仅保留历史预览")
                        scene, assets = plan.get("scene"), plan.get("assets")
                        if not isinstance(scene, str) or not scene.endswith(".js") or not isinstance(assets, list):
                            raise ValueError("需要 scene.js 和 assets 依赖清单")
                        for name in [scene, *assets, *([plan["audio"]] if plan.get("audio") else [])]:
                            if not isinstance(name, str) or name not in files:
                                raise ValueError("请同时提交场景、资源和音轨，供冻结版本使用")
            # Validate the entire handoff before changing drafts. A failed handoff
            # never publishes a candidate; replacements retain the same hash guard.
            for item in pending:
                self.write(item)
            target = self.run / "submission"
            (target / 'files').mkdir(parents=True, exist_ok=True)
            for name, data in files.items():
                atomic_write(safe(target / "files", name), data)
            self.check()
            atomic_write(target / "result.json", json.dumps({"schema_version": 1, "result": result,
                "hashes": {name: digest(data) for name, data in files.items()}}, ensure_ascii=False).encode("utf-8"))
            self.event("submitted", artifacts=len(files))
        return {"submitted": True, "message": "本阶段已交接给工作台，工具已关闭。"}

    def command(self, args):
        if self.info.get("permissions") != "full-access":
            raise ValueError("本任务未启用终端权限")
        argv = args["argv"]
        if not isinstance(argv, list) or not argv or not all(isinstance(v, str) and "\0" not in v for v in argv):
            raise ValueError("需要程序与参数数组")
        if argv[0] == "python":
            argv = [sys.executable, *argv[1:]]
        env = {k: v for k, v in os.environ.items() if not re.search(r"(?:KEY|TOKEN|SECRET|PASSWORD)$", k, re.I)}
        env.update(PYTHONUTF8="1", PYTHONIOENCODING="utf-8")
        with tempfile.TemporaryFile() as output:
            proc = subprocess.Popen(argv, cwd=self.workspace, env=env, stdout=output, stderr=output,
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
                start_new_session=os.name != "nt")
            try:
                end = time.monotonic() + 60
                while proc.poll() is None:
                    self.check()
                    if time.monotonic() > end or os.fstat(output.fileno()).st_size > 2_000_000:
                        raise ValueError("命令超过60秒或输出上限，已停止")
                    time.sleep(.2)
                output.seek(0)
                return {"exit_code": proc.returncode, "cwd": str(self.workspace), "output": output.read(16000).decode("utf-8", errors="replace")}
            finally:
                if proc.poll() is None:
                    if os.name == "nt":
                        subprocess.run(["taskkill.exe", "/PID", str(proc.pid), "/T", "/F"], capture_output=True,
                                       creationflags=subprocess.CREATE_NO_WINDOW, timeout=5)
                    else:
                        import signal
                        os.killpg(proc.pid, signal.SIGKILL)
                    proc.wait(timeout=5)
