#!/usr/bin/env python3
# -*- coding: utf-8 -*-

from __future__ import annotations

import argparse
import sys
from dataclasses import dataclass
from typing import Optional


def _require_codex() -> None:
    try:
        import codex_app_server  # noqa: F401
    except Exception as e:  # pragma: no cover
        raise SystemExit(
            "未检测到 `codex_app_server`。请先按 openai/codex 仓库文档安装本地 SDK。\n"
            f"import 失败原因: {e}\n"
        )


@dataclass
class ChatConfig:
    model: Optional[str]
    effort: Optional[str]


def cmd_chat(args: argparse.Namespace) -> int:
    _require_codex()
    from codex_app_server import Codex

    cfg = ChatConfig(model=args.model, effort=args.effort)

    with Codex() as codex:
        thread = codex.thread_start(model=cfg.model, config={"model_reasoning_effort": cfg.effort} if cfg.effort else None)
        print(f"[thread] {thread.id}")
        print("输入 /exit 退出；输入 /id 查看 thread id。\n")

        while True:
            try:
                user = input("you> ").strip()
            except (EOFError, KeyboardInterrupt):
                print()
                return 0

            if not user:
                continue
            if user == "/exit":
                return 0
            if user == "/id":
                print(f"thread_id={thread.id}")
                continue

            try:
                result = thread.run(
                    user,
                    model=cfg.model,
                    effort=cfg.effort,
                )
            except Exception as e:
                print(f"[error] {e}", file=sys.stderr)
                continue

            text = result.final_response
            if text is None:
                print("assistant> [无 final_response；请查看 items]")
            else:
                print(f"assistant> {text}")

    return 0


def cmd_resume(args: argparse.Namespace) -> int:
    _require_codex()
    from codex_app_server import Codex

    with Codex() as codex:
        thread = codex.thread_resume(args.thread_id)
        result = thread.run(args.message, model=args.model, effort=args.effort)
        print(result.final_response or "")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description="codex_app_server SDK demo (CLI)")
    sub = ap.add_subparsers(dest="cmd", required=True)

    ap_chat = sub.add_parser("chat", help="Start a new thread and chat interactively")
    ap_chat.add_argument("--model", default="gpt-5.4")
    ap_chat.add_argument("--effort", default="high", choices=["low", "medium", "high"])
    ap_chat.set_defaults(func=cmd_chat)

    ap_resume = sub.add_parser("resume", help="Resume an existing thread and run one turn")
    ap_resume.add_argument("--thread-id", required=True)
    ap_resume.add_argument("message")
    ap_resume.add_argument("--model", default="gpt-5.4")
    ap_resume.add_argument("--effort", default="high", choices=["low", "medium", "high"])
    ap_resume.set_defaults(func=cmd_resume)

    args = ap.parse_args()
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())

