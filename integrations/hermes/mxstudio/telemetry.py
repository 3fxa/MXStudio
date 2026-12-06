"""Run-scoped Hermes tool access and metadata-only streaming observation."""
import functools
import json
import time


def install_stream_metrics(callback):
    # Hermes currently exposes tool start, not argument deltas. This narrow adapter
    # observes the existing chunk counter, never changes chunks or installed files.
    from agent.chat_completion_helpers import _StreamingCall
    original = _StreamingCall._count_chunk
    listeners = getattr(original, "_mxstudio_listeners", None)
    if listeners is not None:
        listeners.append(callback)
        return
    listeners = [callback]

    @functools.wraps(original)
    def counted(stream, diag, chunk):
        original(stream, diag, chunk)
        def field(value, name):
            return value.get(name) if isinstance(value, dict) else getattr(value, name, None)
        amount = 0
        for choice in field(chunk, "choices") or []:
            for call in field(field(choice, "delta"), "tool_calls") or []:
                value = field(field(call, "function"), "arguments")
                if isinstance(value, str):
                    amount += len(value.encode("utf-8"))
        delta = field(chunk, "delta")
        value = field(delta, "partial_json")
        if isinstance(value, str):
            amount += len(value.encode("utf-8"))
        first_arguments = amount > 0 and not diag.get("mxstudio_argument_bytes", 0)
        diag["mxstudio_argument_bytes"] = diag.get("mxstudio_argument_bytes", 0) + amount
        now = time.monotonic()
        if first_arguments or now - diag.get("mxstudio_reported_at", 0) >= 2:
            diag["mxstudio_reported_at"] = now
            for listener in tuple(listeners):
                try:
                    listener(stream.agent.session_id, {"chunks": diag.get("chunks", 0),
                             "argument_bytes": diag["mxstudio_argument_bytes"]})
                except Exception:
                    pass  # An observer must not damage the provider stream.

    counted._mxstudio_listeners = listeners
    _StreamingCall._count_chunk = counted


def register_telemetry(ctx, task_class):
    def task_for(session_id):
        try:
            return task_class(ctx, session_id, submitted=True)
        except (OSError, ValueError, KeyError, TypeError):
            return None

    def chunk(session_id, metrics):
        if task := task_for(session_id):
            task.event("stream", **metrics)

    install_stream_metrics(chunk)

    def request(session_id=None, api_call_count=0, **_):
        if task := task_for(session_id):
            task.event("model_request", count=api_call_count)

    def completed(session_id=None, api_duration=None, first_chunk_at=None, started_at=None, usage=None, **_):
        if task := task_for(session_id):
            metrics = {}
            if isinstance(api_duration, (int, float)):
                metrics["seconds"] = round(api_duration, 2)
            if isinstance(first_chunk_at, (int, float)) and isinstance(started_at, (int, float)):
                metrics["first_response_seconds"] = round(first_chunk_at - started_at, 2)
            if isinstance(usage, dict):
                metrics.update({k: usage[k] for k in ("input_tokens", "output_tokens") if type(usage.get(k)) is int})
            task.event("model_completed", **metrics)

    def before(tool_name, args, session_id=None, **_):
        if not (session_id or "").startswith("mxstudio-"):
            return
        try:
            task = task_class(ctx, session_id)
            can_delegate = task.info.get("editorial_review") is True and tool_name == "delegate_task"
            if not (task.info.get("video_tools") is True or tool_name.startswith("mxstudio_") or can_delegate):
                raise ValueError("本轮只使用工作台绑定工具")
            task.event("tool_started", tool=tool_name)
        except (OSError, ValueError, KeyError, TypeError):
            return {"action": "block", "message": "工作台本轮已关闭或不允许此工具。"}

    def after(tool_name, args, result, session_id=None, duration_ms=0, **_):
        if task := task_for(session_id):
            try:
                data = json.loads(result) if isinstance(result, str) else result
            except (ValueError, TypeError):
                data = {}
            data = data if isinstance(data, dict) else {}
            metrics = {"tool": tool_name, "seconds": round(duration_ms / 1000, 2)}
            if type(data.get("exit_code")) is int:
                metrics["exit_code"] = data["exit_code"]
            else:
                metrics["error"] = bool(data.get("error"))
            task.event("tool_completed", **metrics)

    for name, callback in (("pre_api_request", request), ("post_api_request", completed),
                           ("pre_tool_call", before), ("post_tool_call", after)):
        ctx.register_hook(name, callback)
