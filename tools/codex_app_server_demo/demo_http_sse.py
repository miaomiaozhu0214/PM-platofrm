#!/usr/bin/env python3
# -*- coding: utf-8 -*-

from __future__ import annotations

import json
import threading
from dataclasses import dataclass
from typing import Any, Dict, Optional

from fastapi import FastAPI, HTTPException, Query
from sse_starlette.sse import EventSourceResponse


def _require_codex() -> None:
    try:
        import codex_app_server  # noqa: F401
    except Exception as e:  # pragma: no cover
        raise SystemExit(
            "未检测到 `codex_app_server`。请先按 openai/codex 仓库文档安装本地 SDK。\n"
            f"import 失败原因: {e}\n"
        )


_require_codex()
from codex_app_server import Codex  # noqa: E402


app = FastAPI(title="codex_app_server demo", version="0.1")


@dataclass
class UserSession:
    codex: Codex
    thread_id: Optional[str] = None
    lock: threading.Lock = threading.Lock()


# 极简内存会话：userId -> (Codex实例, thread)
# 生产上你应该把 thread_id 落库，并且用队列/分布式锁解决并发与多实例问题。
_sessions: Dict[str, UserSession] = {}
_sessions_lock = threading.Lock()


def _get_or_create_session(user_id: str) -> UserSession:
    with _sessions_lock:
        if user_id in _sessions:
            return _sessions[user_id]
        codex = Codex()
        sess = UserSession(codex=codex)
        _sessions[user_id] = sess
        return sess


@app.get("/healthz")
def healthz() -> Dict[str, Any]:
    return {"ok": True}


@app.get("/sse/chat")
def sse_chat(
    userId: str = Query(..., min_length=1),
    message: str = Query(..., min_length=1),
    model: str = Query("gpt-5.4"),
    effort: str = Query("high"),
) -> EventSourceResponse:
    sess = _get_or_create_session(userId)

    def event_iter():
        # 关键点：同一个 Codex 实例一次只能有一个 turn consumer。
        # 这里用 per-user lock 直接串行化。
        with sess.lock:
            try:
                if sess.thread_id is None:
                    thread = sess.codex.thread_start(
                        model=model,
                        config={"model_reasoning_effort": effort} if effort else None,
                    )
                    sess.thread_id = thread.id
                else:
                    thread = sess.codex.thread_resume(sess.thread_id)

                # 用 turn + stream 做 SSE。不同版本的 Notification 结构可能不同；
                # demo 里尽量“有啥发啥”，最后一定发 final。
                handle = thread.turn(
                    [{"text": message}],
                    model=model,
                    effort=effort,
                )

                final_text_parts = []
                for note in handle.stream():
                    payload = _notification_to_payload(note)
                    if payload is None:
                        continue
                    if payload.get("type") == "delta" and payload.get("text"):
                        final_text_parts.append(payload["text"])
                    yield {"event": "message", "data": json.dumps(payload, ensure_ascii=False)}

                # turn 完成后，补一个 final（对前端最稳定）
                final_text = "".join(final_text_parts).strip()
                yield {
                    "event": "message",
                    "data": json.dumps(
                        {"type": "final", "threadId": sess.thread_id, "text": final_text},
                        ensure_ascii=False,
                    ),
                }
            except RuntimeError as e:
                # 通常是并发消费 turn 导致
                yield {"event": "message", "data": json.dumps({"type": "error", "error": str(e)}, ensure_ascii=False)}
            except Exception as e:
                yield {"event": "message", "data": json.dumps({"type": "error", "error": str(e)}, ensure_ascii=False)}

    return EventSourceResponse(event_iter())


def _notification_to_payload(note: Any) -> Optional[Dict[str, Any]]:
    """
    尽可能兼容不同 Notification 结构：
    - 如果能识别到文本增量，输出 {type:"delta", text:"..."}
    - 否则输出 {type:"note", raw:{...}}
    """
    # 1) 尝试常见字段
    try:
        d = note.model_dump()  # pydantic-like
    except Exception:
        try:
            d = dict(note)
        except Exception:
            d = {"repr": repr(note)}

    # 2) 猜测增量字段（不同版本可能不同）
    for path in (
        ("delta", "text"),
        ("text",),
        ("message", "delta", "text"),
        ("data", "delta", "text"),
    ):
        cur = d
        ok = True
        for k in path:
            if isinstance(cur, dict) and k in cur:
                cur = cur[k]
            else:
                ok = False
                break
        if ok and isinstance(cur, str) and cur:
            return {"type": "delta", "text": cur}

    return {"type": "note", "raw": d}


@app.post("/threads/reset")
def reset_thread(userId: str = Query(..., min_length=1)) -> Dict[str, Any]:
    sess = _get_or_create_session(userId)
    with sess.lock:
        sess.thread_id = None
    return {"ok": True}


@app.post("/sessions/close")
def close_session(userId: str = Query(..., min_length=1)) -> Dict[str, Any]:
    with _sessions_lock:
        sess = _sessions.pop(userId, None)
    if sess is None:
        raise HTTPException(status_code=404, detail="session not found")
    # 关闭 Codex 实例
    try:
        sess.codex.close()
    except Exception:
        pass
    return {"ok": True}


def main() -> None:
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8787, log_level="info")


if __name__ == "__main__":
    main()

