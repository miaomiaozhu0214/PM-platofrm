#!/usr/bin/env python3
# -*- coding: utf-8 -*-

"""
Scan markdown files for external image URLs, download them into _media, and
rewrite links to local relative paths.
"""

from __future__ import annotations

import argparse
import hashlib
import os
import re
import ssl
import urllib.parse
import urllib.request
from pathlib import Path


IMG_RE = re.compile(r"!\[([^\]]*)\]\((https?://[^)]+)\)")

SKIP_MD_FILES = {"_report.md", "_external_images_report.md"}


def sha1_bytes(b: bytes) -> str:
    return hashlib.sha1(b).hexdigest()


def safe_name(s: str) -> str:
    s = s.strip()
    s = re.sub(r"\s+", "_", s)
    s = re.sub(r"[^\w\u4e00-\u9fff\-.()]+", "_", s)
    return s.strip("._") or "image"


def guess_ext(url: str, content_type: str | None) -> str:
    if content_type:
        ct = content_type.split(";")[0].strip().lower()
        if ct == "image/png":
            return ".png"
        if ct == "image/jpeg":
            return ".jpg"
        if ct == "image/gif":
            return ".gif"
        if ct == "image/webp":
            return ".webp"
    path = urllib.parse.urlparse(url).path
    ext = Path(path).suffix
    if ext.lower() in {".png", ".jpg", ".jpeg", ".gif", ".webp", ".tif", ".tiff", ".bmp"}:
        return ".jpg" if ext.lower() == ".jpeg" else ext.lower()
    return ".png"


def download(url: str, timeout: int = 30, insecure: bool = False) -> tuple[bytes, str | None]:
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    ctx = None
    if insecure:
        ctx = ssl._create_unverified_context()
    with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
        data = resp.read()
        return data, resp.headers.get("Content-Type")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", required=True, help="Markdown root directory")
    ap.add_argument("--insecure", action="store_true", help="Disable SSL certificate verification for downloads")
    args = ap.parse_args()

    root = Path(args.root).expanduser().resolve()
    media_root = root / "_media"
    media_root.mkdir(parents=True, exist_ok=True)

    md_files = [p for p in root.rglob("*.md") if p.name not in SKIP_MD_FILES]
    changed = 0
    downloaded = 0
    failed: list[str] = []

    for md in md_files:
        text = md.read_text(encoding="utf-8", errors="ignore")
        matches = list(IMG_RE.finditer(text))
        if not matches:
            continue

        new_text = text
        # store under _media/<relative-dir>/ to keep structure
        rel_dir = md.parent.relative_to(root)
        out_dir = media_root / rel_dir
        out_dir.mkdir(parents=True, exist_ok=True)

        for m in matches:
            alt = m.group(1)
            url = m.group(2)
            try:
                data, ct = download(url, insecure=args.insecure)
                digest = sha1_bytes(data)[:12]
                ext = guess_ext(url, ct)
                base = safe_name(md.stem + "_" + (alt or "img"))
                filename = f"{base}_{digest}{ext}"
                out_path = out_dir / filename
                if not out_path.exists():
                    out_path.write_bytes(data)
                    downloaded += 1

                rel_link = os.path.relpath(out_path, md.parent).replace(os.sep, "/")
                new_text = new_text.replace(m.group(0), f"![{alt}]({rel_link})")
            except Exception as e:
                failed.append(f"{md.relative_to(root)} :: {url} :: {e}")

        if new_text != text:
            md.write_text(new_text, encoding="utf-8")
            changed += 1

    report = [
        "# 外链图片本地化报告",
        f"- root: {root}",
        f"- md_files_scanned: {len(md_files)}",
        f"- md_files_changed: {changed}",
        f"- images_downloaded: {downloaded}",
        f"- failed: {len(failed)}",
        "",
    ]
    if failed:
        report.append("## 失败明细（前 200 条）")
        report.extend([f"- {x}" for x in failed[:200]])
        if len(failed) > 200:
            report.append(f"- ... 另有 {len(failed)-200} 条未展示")
    (root / "_external_images_report.md").write_text("\n".join(report).strip() + "\n", encoding="utf-8")

    return 0 if not failed else 1


if __name__ == "__main__":
    raise SystemExit(main())

