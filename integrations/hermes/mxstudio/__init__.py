"""Hermes entry points and run-bound production tools for MXStudio."""

import json
import os
import shutil
import subprocess
import sys
import webbrowser
from pathlib import Path
from urllib.parse import urlsplit

from hermes_constants import get_hermes_home




def _configured_url(ctx):
    value = (ctx.get_config("workbench_url") or "").strip()
    if not value:
        return None
    parts = urlsplit(value)
    local_http = parts.scheme == "http" and parts.hostname in {"127.0.0.1", "localhost", "::1"}
    if (not (parts.scheme == "https" or local_http) or not parts.hostname
            or parts.username is not None or parts.query or parts.fragment
            or any(char.isspace() or ord(char) < 32 for char in value)):
        raise ValueError("工作台地址须为 HTTPS 或本机 HTTP 地址，且不含凭据、查询或片段。")
    return value


def _slash(ctx, raw_args):
    if raw_args.strip():
        return "输入 /mxstudio-workbench 查看工作台入口。"
    try:
        return _configured_url(ctx) or "本机工作台请在终端运行 hermes mxstudio open。"
    except ValueError as error:
        return str(error)


def _cli(ctx, args):
    try:
        if args.action == "open" and (url := _configured_url(ctx)):
            if not webbrowser.open(url):
                print(url)
            return
        node = shutil.which("node")
        launcher = Path(ctx.get_config("workbench_launcher") or
                        get_hermes_home() / "skills" / "mxstudio" / "scripts" / "start.mjs").expanduser()
        if not node or not launcher.is_absolute() or launcher.suffix != ".mjs" or not launcher.is_file():
            raise ValueError("请安装 Node.js 和 MXStudio 工作台，或配置 workbench_launcher。")
        flags = ["--check"] if args.action == "check" else ["--port", str(args.port)]
        if args.action == "open":
            flags.append("--open")
        env = dict(os.environ)
        if ctx.get_config('workbench_data_dir'):
            env.setdefault('XIXI_DATA_DIR', ctx.get_config('workbench_data_dir'))
        env.setdefault("MXSTUDIO_HERMES_PYTHON", sys.executable)
        raise SystemExit(subprocess.call([node, str(launcher), *flags], env=env))
    except (OSError, ValueError) as error:
        raise SystemExit(str(error)) from error
    except KeyboardInterrupt:
        raise SystemExit(130) from None


def _setup_cli(parser):
    actions = parser.add_subparsers(dest="action", required=True)
    for name, help_text in (("check", "检查本机工作台"),
                            ("serve", "在前台启动本机工作台"),
                            ("open", "打开已配置的工作台或启动本机版")):
        command = actions.add_parser(name, help=help_text)
        if name != "check":
            command.add_argument("--port", type=int, default=0)


def register(ctx):
    from .task import Task
    from .telemetry import register_telemetry
    register_telemetry(ctx, Task)
    ctx.register_cli_command(
        "mxstudio", help="启动或检查 MXStudio 工作台", setup_fn=_setup_cli,
        handler_fn=lambda args: _cli(ctx, args),
    )
    ctx.register_command(
        "mxstudio-workbench", handler=lambda raw: _slash(ctx, raw),
        description="查看 MXStudio 工作台入口",
    )

    result_fields = ["kind", "summary", "content", "choices", "artifacts"]
    result_schema = {
        "type": "object",
        "additionalProperties": False,
        "required": result_fields,
        "properties": {
            "kind": {"type": "string", "enum": ["candidate", "blocked"]},
            "summary": {"type": "string"},
            "content": {"type": "string"},
            **{name: {"type": "array", "items": {"type": "string"}}
               for name in ["choices", "artifacts", "choice_details", "choice_tags", "choice_sources"]},
        },
    }
    tools = [
        ("mxstudio_read_file", "读取本任务或reference/确认文本；完整读取返回覆盖所需sha256。图片只返回元数据，不提供图像理解。", "read",
         {"path": {"type": "string"}, "limit": {"type": "integer"}}, ["path"]),
        ("mxstudio_write_file", "分次保存中途草稿。最终文件优先用mxstudio_submit.files一次保存并提交。替换必须提供完整读取返回的expected_sha256，旧稿自动备份。", "write",
         {"path": {"type": "string"}, "content": {"type": "string"},
          "expected_sha256": {"type": ["string", "null"]}}, ["path", "content", "expected_sha256"]),
        ("mxstudio_run_command", "在本任务目录执行程序参数数组；python指当前Hermes Python。最长60秒，取消即停止。", "command",
         {"argv": {"type": "array", "items": {"type": "string"}}}, ["argv"]),
        ("mxstudio_submit", "保存files中的最终文本文件并提交结果、冻结附件，一次完成收尾。已保存附件无需放files。成功即关闭工具，由工作台校验、渲染与人工审核。", "submit",
         {"result": result_schema, "files": {"type": "array", "maxItems": 30, "items": {
             "type": "object", "properties": {"path": {"type": "string"}, "content": {"type": "string"},
                 "expected_sha256": {"type": ["string", "null"]}},
             "required": ["path", "content", "expected_sha256"], "additionalProperties": False}}}, ["result"]),
    ]
    for name, description, method, properties, required in tools:
        def handle(arguments, session_id=None, method=method):
            try:
                task = Task(ctx, session_id)
                result = (task.submit(arguments["result"], arguments.get("files")) if method == "submit"
                          else getattr(task, method)(arguments))
                return json.dumps(result, ensure_ascii=False)
            except ValueError as error:
                return json.dumps({"error": str(error)[:400]}, ensure_ascii=False)
            except (OSError, KeyError, TypeError, subprocess.SubprocessError):
                return json.dumps({"error": "工具未完成：检查当前任务版本、路径、完整读取的sha256及参数。"}, ensure_ascii=False)
        ctx.register_tool(name=name, toolset="mxstudio", check_fn=lambda: bool(ctx.get_config("workbench_data_dir")),
            schema={"name": name, "description": description, "parameters": {"type": "object",
                "properties": properties, "required": required, "additionalProperties": False}}, handler=handle)
