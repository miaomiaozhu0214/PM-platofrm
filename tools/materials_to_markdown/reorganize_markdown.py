#!/usr/bin/env python3
# -*- coding: utf-8 -*-

"""
Reorganize converted Markdown materials into categorized merged Markdown files.

Key constraints:
- Do NOT modify any extracted content lines. We embed source slices verbatim
  inside fenced blocks, and annotate each slice with source file + line range.
- Deduplicate identical (normalized) blocks across files; repeated blocks are
  replaced by a reference to the first occurrence.
"""

from __future__ import annotations

import argparse
import hashlib
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable, Iterator


SKIP_FILES = {"_report.md"}


def read_lines(p: Path) -> list[str]:
    return p.read_text(encoding="utf-8").splitlines(keepends=True)


def write_text(p: Path, s: str) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(s, encoding="utf-8")


def iter_md_files(root: Path) -> Iterator[Path]:
    for dp, dns, fns in os.walk(root):
        dns[:] = [d for d in dns if d not in {".git"}]
        for fn in fns:
            if not fn.lower().endswith(".md"):
                continue
            if fn in SKIP_FILES:
                continue
            yield Path(dp) / fn


def normalize_for_hash(lines: list[str]) -> str:
    """
    Normalize for duplicate detection only.
    Does NOT affect emitted content.
    """
    s = "".join(lines)
    s = s.replace("\r\n", "\n")
    s = re.sub(r"[ \t]+", " ", s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()


def sha1(s: str) -> str:
    return hashlib.sha1(s.encode("utf-8")).hexdigest()


@dataclass(frozen=True)
class Slice:
    src_rel: str
    start_line: int  # 1-based
    end_line: int    # inclusive, 1-based
    lines: list[str]  # exact original lines with newlines


def split_into_blocks(lines: list[str], max_block_lines: int = 220) -> list[tuple[int, int]]:
    """
    Split file into blocks by headings and blank-line paragraphs.
    Returns list of (start_idx, end_idx_exclusive).
    """
    n = len(lines)
    blocks: list[tuple[int, int]] = []

    def is_heading(i: int) -> bool:
        return lines[i].lstrip().startswith("#")

    i = 0
    while i < n:
        # skip leading empty lines
        while i < n and lines[i].strip() == "":
            i += 1
        if i >= n:
            break

        start = i

        # If this is a heading, extend until next heading of same/higher level or EOF
        if is_heading(i):
            i += 1
            while i < n:
                if is_heading(i) and lines[i].lstrip().startswith("#"):
                    break
                i += 1
            end = i
        else:
            # paragraph-ish: extend until blank-line gap >= 2 or heading
            i += 1
            blank_run = 0
            while i < n:
                if is_heading(i):
                    break
                if lines[i].strip() == "":
                    blank_run += 1
                else:
                    blank_run = 0
                i += 1
                if blank_run >= 2:
                    break
            end = i

        # hard cap huge blocks
        if end - start > max_block_lines:
            j = start
            while j < end:
                k = min(end, j + max_block_lines)
                blocks.append((j, k))
                j = k
        else:
            blocks.append((start, end))

    return blocks


def classify(rel_path: str) -> str:
    """
    文件名启发式分类（可按业务需要继续扩充关键词）。
    顺序越靠前优先级越高。
    """
    name = Path(rel_path).name

    # 票交所 / 信息披露：操作类手册（勿与「号」等宽泛规则混淆）
    if "票交所" in name or "信息披露" in name:
        return "01-操作手册"

    # 学习材料 / 题库 / 路演 / 讲解 / 培训课件
    if (
        "学习材料" in name
        or "题库" in name
        or "路演" in name
        or "讲解" in name
        or "培训" in name
        or "业务介绍" in name
    ):
        return "03-培训与宣导"

    # 银行/供票「手册」类（含浙商等未写「操作」字样的手册）
    if "操作手册" in name or "用户手册" in name:
        return "01-操作手册"
    if "手册" in name and any(
        k in name
        for k in (
            "浙商",
            "工行",
            "交行",
            "平安",
            "民生",
            "中信",
            "青岛",
            "供票",
            "银票",
            "商票",
            "承兑",
            "融资",
            "质押",
            "云秒贴",
        )
    ):
        return "01-操作手册"

    # 发票/服务费申请类
    if "发票" in name or "服务费" in name:
        return "01-操作手册"

    if "流程" in name or "节点" in name:
        return "02-流程与规范"
    if "标准" in name or "审批" in name or "归属权" in name:
        return "02-流程与规范"

    if "营销话术" in name:
        return "04-营销与话术"
    if "QA" in name or "问答" in name:
        return "05-QA与常见问题"

    # 制度/公文：避免用单字「号」误伤普通文件名
    if any(k in name for k in ("通知", "公告", "办法", "规定", "细则", "函")):
        return "06-制度与通知"
    if "〔" in name and "〕" in name:
        return "06-制度与通知"

    if "背景资料" in name:
        return "07-背景资料"
    if "数据投喂" in name:
        return "08-数据与对接"
    if "系统支持情况" in name:
        return "08-数据与对接"
    if "资金方" in name:
        return "09-资金方与清单"

    return "99-未分类"


def build_category_plan(md_files: list[Path], src_root: Path) -> dict[str, list[str]]:
    plan: dict[str, list[str]] = {}
    for p in md_files:
        rel = p.relative_to(src_root).as_posix()
        cat = classify(rel)
        plan.setdefault(cat, []).append(rel)
    for cat in plan:
        plan[cat].sort()
    return dict(sorted(plan.items(), key=lambda kv: kv[0]))


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True, help="Source markdown root (票据材料_markdown)")
    ap.add_argument("--out", required=True, help="Output categorized root")
    args = ap.parse_args()

    src_root = Path(args.src).expanduser().resolve()
    out_root = Path(args.out).expanduser().resolve()
    out_root.mkdir(parents=True, exist_ok=True)

    md_files = sorted(iter_md_files(src_root))

    # Index & dedupe map
    first_seen: dict[str, Slice] = {}
    duplicates: list[tuple[Slice, Slice]] = []  # (dup, first)
    categorized: dict[str, list[tuple[Slice, str | None]]] = {}  # cat -> [(slice, ref_hash?)]

    for p in md_files:
        rel = p.relative_to(src_root).as_posix()
        cat = classify(rel)
        lines = read_lines(p)
        blocks = split_into_blocks(lines)
        for (s, e) in blocks:
            slice_lines = lines[s:e]
            if not any(ln.strip() for ln in slice_lines):
                continue
            norm = normalize_for_hash(slice_lines)
            h = sha1(norm)
            sl = Slice(src_rel=rel, start_line=s + 1, end_line=e, lines=slice_lines)
            if h in first_seen:
                duplicates.append((sl, first_seen[h]))
                categorized.setdefault(cat, []).append((sl, h))
            else:
                first_seen[h] = sl
                categorized.setdefault(cat, []).append((sl, None))

    # Write CATEGORY_PLAN.md
    plan = build_category_plan(md_files, src_root)
    plan_md = ["# 建议分类方案（基于文件名与内容类型）\n"]
    plan_md.append("说明：此方案用于组织“分类合并版”输出，不会改动任何源 md 内容；合并时每段都注明来源文件与行号。\n")
    for cat, files in plan.items():
        plan_md.append(f"\n## {cat}\n")
        for rel in files:
            plan_md.append(f"- `{rel}`\n")
    write_text(out_root / "CATEGORY_PLAN.md", "".join(plan_md))

    # Write merged category files
    index_lines = ["# 票据材料（分类合并版）索引\n"]
    index_lines.append(f"\n- 源目录：`{src_root}`\n- 输出目录：`{out_root}`\n")
    index_lines.append("\n## 分类目录\n")

    for cat in sorted(categorized.keys()):
        cat_file = f"{cat}.md"
        index_lines.append(f"- [{cat}]({cat_file})\n")

        parts: list[str] = [f"# {cat}\n"]
        parts.append("\n> 说明：下述每个内容块均从源文件逐行原样摘取（不做任何改写）。\n")

        for sl, dup_hash in categorized[cat]:
            if dup_hash is None:
                parts.append(f"\n## 来源：`{sl.src_rel}` L{sl.start_line}-L{sl.end_line}\n")
                parts.append("```text\n")
                parts.append("".join(sl.lines))
                if not parts[-1].endswith("\n"):
                    parts.append("\n")
                parts.append("```\n")
            else:
                first = first_seen[dup_hash]
                parts.append(f"\n## 重复块（未再次展开）\n")
                parts.append(f"- 当前：`{sl.src_rel}` L{sl.start_line}-L{sl.end_line}\n")
                parts.append(f"- 首次出现：`{first.src_rel}` L{first.start_line}-L{first.end_line}\n")

        write_text(out_root / cat_file, "".join(parts))

    # Write INDEX.md
    write_text(out_root / "INDEX.md", "".join(index_lines))

    # Write MERGE_REPORT.md
    rep: list[str] = ["# 合并/去重报告\n"]
    rep.append(f"\n- 源文件数：{len(md_files)}\n- 内容块总数：{sum(len(v) for v in categorized.values())}\n- 去重命中（重复块数）：{len(duplicates)}\n")
    if duplicates:
        rep.append("\n## 重复块明细（前 200 条）\n")
        for sl, first in duplicates[:200]:
            rep.append(f"- `{sl.src_rel}` L{sl.start_line}-L{sl.end_line}  ↔  `{first.src_rel}` L{first.start_line}-L{first.end_line}\n")
        if len(duplicates) > 200:
            rep.append(f"- ... 另有 {len(duplicates)-200} 条未展开\n")
    write_text(out_root / "MERGE_REPORT.md", "".join(rep))

    return 0


if __name__ == "__main__":
    raise SystemExit(main())

