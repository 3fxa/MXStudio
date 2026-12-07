"""Private, bounded and credential-redacted diagnostic trace for one run."""
import json
import os
import re
import threading
import time
from pathlib import Path

_LOCK = threading.Lock()
_MAX_TEXT = 250000
_SECRET_KEY = re.compile(r'(?i)^(authorization|api[_-]?key|access[_-]?token|refresh[_-]?token|password|secret|cookie|set-cookie|run_token)$')
_REASONING_KEY = re.compile(r'(?i)^(reasoning|reasoning_content|reasoning_details|thinking|thinking_blocks)$')
_SECRET_TEXT = re.compile(r'(?i)(sk-or-v1-[a-z0-9]{16,}|sk-[a-z0-9_-]{16,}|bearer\s+[a-z0-9._~+/-]{12,}|(?:api[_-]?key|access[_-]?token|run[_-]?token|token|password|secret|authorization)\s*[=:]\s*["\']?[^\s,;"\']{8,})')
_THINK = re.compile(r'(?is)<(?:think|thinking|analysis)>.*?</(?:think|thinking|analysis)>')


def clean(value, key='', depth=0):
    if _SECRET_KEY.match(str(key)):
        return '[已脱敏]'
    if _REASONING_KEY.match(str(key)):
        return '[未记录内部推理]'
    if depth > 20:
        return '[层级过深，已截断]'
    if value is None or isinstance(value, (bool, int, float)):
        return value
    if isinstance(value, str):
        if value[:1] in ('{', '['):
            try:
                parsed = json.loads(value)
                if isinstance(parsed, (dict, list)):
                    return clean(parsed, depth=depth+1)
            except (ValueError, TypeError):
                pass
        value = _SECRET_TEXT.sub('[已脱敏]', _THINK.sub('[未记录内部推理]', value))
        return value if len(value) <= _MAX_TEXT else value[:_MAX_TEXT] + f'...[截断 {len(value)-_MAX_TEXT} 字符]'
    if isinstance(value, dict):
        return {str(k): clean(v, str(k), depth+1) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [clean(v, depth=depth+1) for v in value]
    if isinstance(value, (bytes, bytearray)):
        return f'[二进制数据 {len(value)} 字节]'
    if hasattr(value, 'model_dump'):
        return clean(value.model_dump(), depth=depth+1)
    return clean(str(value), depth=depth+1)


def append_trace(path, kind, **data):
    if not path:
        return
    row = {'schema_version': 1, 'at': time.time(), 'type': kind, **clean(data)}
    encoded = json.dumps(row, ensure_ascii=False, default=str)
    if len(encoded.encode('utf-8')) > 2000000:
        row = {'schema_version': 1, 'at': time.time(), 'type': kind,
               'truncated': True, 'original_bytes': len(encoded.encode('utf-8')),
               'preview': encoded[:300000]}
        encoded = json.dumps(row, ensure_ascii=False)
    with _LOCK:
        fd = os.open(Path(path), os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
        with os.fdopen(fd, 'a', encoding='utf-8') as f:
            f.write(encoded + '\n')
