#!/usr/bin/env python3
# -*- coding: utf-8 -*-

from __future__ import annotations

import argparse
import base64
import hashlib
import html
import io
import os
import re
import shutil
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable

import mammoth
import pandas as pd
import fitz  # PyMuPDF
from PIL import Image
from pptx import Presentation


SUPPORTED_EXTS = {".docx", ".pdf", ".pptx", ".xlsx", ".xlsm", ".xltx", ".xltm", ".xls"}
SKIP_PREFIXES = ("~$",)


def sha1_bytes(data: bytes) -> str:
    return hashlib.sha1(data).hexdigest()


def safe_slug(name: str) -> str:
    name = name.strip().replace(os.sep, "_")
    name = re.sub(r"\s+", " ", name)
    name = re.sub(r"[^\w\u4e00-\u9fff\-\. ()]+", "_", name, flags=re.UNICODE)
    name = name.strip(" ._")
    return name or "untitled"


def ensure_dir(p: Path) -> None:
    p.mkdir(parents=True, exist_ok=True)


def relpath_posix(path: Path, start: Path) -> str:
    # Use filesystem relpath instead of Path.relative_to so we can compute
    # relative paths across different sibling directories safely.
    return Path(os.path.relpath(path, start)).as_posix()


@dataclass(frozen=True)
class OutputLayout:
    out_root: Path
    media_root: Path  # global media root under out_root


def write_text(path: Path, text: str) -> None:
    ensure_dir(path.parent)
    path.write_text(text, encoding="utf-8")


def write_bytes(path: Path, data: bytes) -> None:
    ensure_dir(path.parent)
    path.write_bytes(data)


def normalize_img_ext(ext: str) -> str:
    ext = ext.lower().lstrip(".")
    if ext in {"jpeg", "jpg"}:
        return "jpg"
    if ext in {"png"}:
        return "png"
    if ext in {"gif"}:
        return "gif"
    if ext in {"webp"}:
        return "webp"
    if ext in {"tif", "tiff"}:
        return "tif"
    return ext or "bin"


def save_image_bytes(
    layout: OutputLayout,
    src_rel_dir: Path,
    stem: str,
    data: bytes,
    ext: str,
) -> Path:
    ext = normalize_img_ext(ext)
    digest = sha1_bytes(data)[:12]
    filename = f"{safe_slug(stem)}_{digest}.{ext}"
    out_path = layout.media_root / src_rel_dir / filename
    if not out_path.exists():
        write_bytes(out_path, data)
    return out_path


def html_to_markdown_simple(s: str) -> str:
    """
    Mammoth gives HTML; we do a small, safe subset conversion good enough
    for docs/ops manuals. This intentionally avoids complex HTML semantics.
    """
    s = s.replace("\r\n", "\n")
    # Unescape entities early
    s = html.unescape(s)

    # Replace headings
    for i in range(6, 0, -1):
        s = re.sub(rf"<h{i}>(.*?)</h{i}>", lambda m: ("\n" + "#" * i + " " + m.group(1) + "\n"), s, flags=re.S)

    # Bold / italic
    s = re.sub(r"<strong>(.*?)</strong>", r"**\1**", s, flags=re.S)
    s = re.sub(r"<b>(.*?)</b>", r"**\1**", s, flags=re.S)
    s = re.sub(r"<em>(.*?)</em>", r"*\1*", s, flags=re.S)
    s = re.sub(r"<i>(.*?)</i>", r"*\1*", s, flags=re.S)

    # Links
    s = re.sub(r'<a\s+href="([^"]+)".*?>(.*?)</a>', r"[\2](\1)", s, flags=re.S)

    # Line breaks and paragraphs
    s = s.replace("<br />", "\n").replace("<br/>", "\n").replace("<br>", "\n")
    s = re.sub(r"</p>\s*<p>", "\n\n", s)
    s = re.sub(r"<p>", "", s)
    s = re.sub(r"</p>", "\n\n", s)

    # Lists (very simplified)
    s = re.sub(r"<ul>\s*", "\n", s)
    s = re.sub(r"</ul>\s*", "\n", s)
    s = re.sub(r"<ol>\s*", "\n", s)
    s = re.sub(r"</ol>\s*", "\n", s)
    s = re.sub(r"<li>\s*", "- ", s)
    s = re.sub(r"\s*</li>", "\n", s)

    # Images: keep as-is; we replace separately
    # Tables: keep HTML; we strip tags later lightly.

    # Strip remaining tags conservatively (keeps table text)
    s = re.sub(r"</?(span|div|section|article|header|footer)[^>]*>", "", s)
    s = re.sub(r"</?(tbody|thead|tr|td|th|table)[^>]*>", lambda m: "\n" if m.group(0).lower().startswith("</tr") else "", s)
    s = re.sub(r"<[^>]+>", "", s)

    # Cleanup excessive whitespace
    s = re.sub(r"\n{3,}", "\n\n", s)
    s = re.sub(r"[ \t]+\n", "\n", s)
    return s.strip() + "\n"


def convert_docx(docx_path: Path, src_root: Path, layout: OutputLayout) -> Path:
    src_rel = docx_path.relative_to(src_root)
    out_md = layout.out_root / src_rel.with_suffix(".md")
    src_rel_dir = src_rel.parent

    def image_handler(image: mammoth.images.Image) -> dict:
        # mammoth Image provides .open() which returns a file-like object
        # (not all versions expose .read()).
        with image.open() as img_fp:
            data = img_fp.read()
        ext = image.content_type.split("/")[-1] if "/" in image.content_type else "bin"
        saved = save_image_bytes(layout, src_rel_dir, docx_path.stem, data, ext)
        rel = relpath_posix(saved, out_md.parent)
        return {"src": rel}

    with docx_path.open("rb") as f:
        result = mammoth.convert_to_html(f, convert_image=mammoth.images.img_element(image_handler))
    md = html_to_markdown_simple(result.value)

    # Ensure title header
    title = docx_path.stem
    if not md.lstrip().startswith("#"):
        md = f"# {title}\n\n" + md

    write_text(out_md, md)
    return out_md


def convert_pdf(pdf_path: Path, src_root: Path, layout: OutputLayout, max_pages: int | None = None) -> Path:
    src_rel = pdf_path.relative_to(src_root)
    out_md = layout.out_root / src_rel.with_suffix(".md")
    src_rel_dir = src_rel.parent

    doc = fitz.open(pdf_path)
    pages = range(doc.page_count if max_pages is None else min(doc.page_count, max_pages))

    md_parts: list[str] = [f"# {pdf_path.stem}\n"]
    for i in pages:
        page = doc.load_page(i)
        text = page.get_text("text").strip()
        md_parts.append(f"\n## 第 {i+1} 页\n")
        if text:
            md_parts.append(text + "\n")
        else:
            md_parts.append("_（本页无可提取文本，可能是扫描件或图片型 PDF）_\n")

        # Extract images on page
        for img_index, img in enumerate(page.get_images(full=True), start=1):
            xref = img[0]
            pix = fitz.Pixmap(doc, xref)
            try:
                if pix.n - pix.alpha >= 4:
                    pix = fitz.Pixmap(fitz.csRGB, pix)
                img_bytes = pix.tobytes("png")
            finally:
                pix = None
            saved = save_image_bytes(layout, src_rel_dir, f"{pdf_path.stem}_p{i+1}_{img_index}", img_bytes, "png")
            rel = relpath_posix(saved, out_md.parent)
            md_parts.append(f"\n![{pdf_path.stem}-p{i+1}-{img_index}]({rel})\n")

    write_text(out_md, "\n".join(md_parts).strip() + "\n")
    return out_md


def _render_pptx_slide_to_png(slide) -> bytes:
    """
    python-pptx doesn't render slides. We approximate by creating a white image with
    slide title + notes, and export embedded pictures/shapes as separate images.
    For training materials, embedded images are usually the key assets.
    """
    img = Image.new("RGB", (1600, 900), "white")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def convert_pptx(pptx_path: Path, src_root: Path, layout: OutputLayout) -> Path:
    src_rel = pptx_path.relative_to(src_root)
    out_md = layout.out_root / src_rel.with_suffix(".md")
    src_rel_dir = src_rel.parent

    prs = Presentation(str(pptx_path))
    md_parts: list[str] = [f"# {pptx_path.stem}\n"]

    for idx, slide in enumerate(prs.slides, start=1):
        md_parts.append(f"\n## 第 {idx} 页\n")
        # Title extraction
        title = ""
        try:
            if slide.shapes.title and slide.shapes.title.text:
                title = slide.shapes.title.text.strip()
        except Exception:
            title = ""
        if title:
            md_parts.append(f"**{title}**\n")

        # Notes
        try:
            notes = slide.notes_slide.notes_text_frame.text.strip()
        except Exception:
            notes = ""
        if notes:
            md_parts.append(notes + "\n")

        # Embedded pictures (python-pptx may throw on some uncommon shape types)
        pic_count = 0
        for shape in slide.shapes:
            try:
                if getattr(shape, "shape_type", None) != 13:  # PICTURE
                    continue
                image = getattr(shape, "image", None)
                if image is None:
                    continue
                data = image.blob
                ext = getattr(image, "ext", None) or "bin"
                pic_count += 1
                saved = save_image_bytes(layout, src_rel_dir, f"{pptx_path.stem}_s{idx}_{pic_count}", data, ext)
                rel = relpath_posix(saved, out_md.parent)
                md_parts.append(f"\n![{pptx_path.stem}-s{idx}-{pic_count}]({rel})\n")
            except Exception:
                # Skip unrecognized/unsupported shapes; keep the rest of the slide
                continue

        # Fallback: create a placeholder slide image so each page has an artifact
        placeholder = _render_pptx_slide_to_png(slide)
        saved = save_image_bytes(layout, src_rel_dir, f"{pptx_path.stem}_slide_{idx}", placeholder, "png")
        rel = relpath_posix(saved, out_md.parent)
        md_parts.append(f"\n![{pptx_path.stem}-slide-{idx}]({rel})\n")

    write_text(out_md, "\n".join(md_parts).strip() + "\n")
    return out_md


def convert_xlsx(xlsx_path: Path, src_root: Path, layout: OutputLayout, max_rows: int = 200) -> Path:
    src_rel = xlsx_path.relative_to(src_root)
    out_md = layout.out_root / src_rel.with_suffix(".md")

    md_parts: list[str] = [f"# {xlsx_path.stem}\n"]
    try:
        xls = pd.ExcelFile(xlsx_path)
    except Exception as e:
        write_text(out_md, f"# {xlsx_path.stem}\n\n无法读取该表格文件：{e}\n")
        return out_md

    for sheet_name in xls.sheet_names:
        md_parts.append(f"\n## {sheet_name}\n")
        try:
            df = xls.parse(sheet_name=sheet_name, dtype=str)
        except Exception as e:
            md_parts.append(f"\n无法解析该工作表：{e}\n")
            continue

        if df.empty:
            md_parts.append("\n_（空表）_\n")
            continue

        df = df.fillna("")
        if len(df) > max_rows:
            df_show = df.head(max_rows)
            md_parts.append(f"\n_（仅展示前 {max_rows} 行，共 {len(df)} 行）_\n")
        else:
            df_show = df
        md_parts.append("\n" + df_show.to_markdown(index=False) + "\n")

    write_text(out_md, "\n".join(md_parts).strip() + "\n")
    return out_md


def should_skip(path: Path) -> bool:
    return path.name.startswith(SKIP_PREFIXES) or path.name == ".DS_Store"


def iter_files(root: Path) -> Iterable[Path]:
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in {".git", ".DS_Store"}]
        for fn in filenames:
            p = Path(dirpath) / fn
            if should_skip(p):
                continue
            yield p


def main() -> int:
    ap = argparse.ArgumentParser(description="Convert materials to Markdown with extracted media.")
    ap.add_argument("--src", required=True, help="Source directory")
    ap.add_argument("--out", required=True, help="Output directory (markdown root)")
    ap.add_argument("--max-pdf-pages", type=int, default=0, help="0 means all pages")
    ap.add_argument("--max-xlsx-rows", type=int, default=200)
    args = ap.parse_args()

    src_root = Path(args.src).expanduser().resolve()
    out_root = Path(args.out).expanduser().resolve()
    media_root = out_root / "_media"
    ensure_dir(out_root)
    ensure_dir(media_root)

    layout = OutputLayout(out_root=out_root, media_root=media_root)

    converted = 0
    copied_images = 0
    skipped = 0
    failed: list[tuple[Path, str]] = []

    max_pages = None if args.max_pdf_pages == 0 else args.max_pdf_pages

    for p in iter_files(src_root):
        try:
            ext = p.suffix.lower()
            if ext in {".png", ".jpg", ".jpeg", ".gif", ".webp", ".tif", ".tiff", ".bmp"}:
                # Copy image assets to media folder, preserving structure
                rel = p.relative_to(src_root)
                dest = media_root / rel
                ensure_dir(dest.parent)
                shutil.copy2(p, dest)
                copied_images += 1
                continue

            if ext not in SUPPORTED_EXTS:
                skipped += 1
                continue

            if ext == ".docx":
                convert_docx(p, src_root, layout)
            elif ext == ".pdf":
                convert_pdf(p, src_root, layout, max_pages=max_pages)
            elif ext == ".pptx":
                convert_pptx(p, src_root, layout)
            elif ext in {".xlsx", ".xlsm", ".xltx", ".xltm", ".xls"}:
                convert_xlsx(p, src_root, layout, max_rows=args.max_xlsx_rows)
            else:
                skipped += 1
                continue
            converted += 1
        except Exception as e:
            failed.append((p, str(e)))

    report_lines = [
        "# 转换报告",
        f"- src: {src_root}",
        f"- out: {out_root}",
        f"- converted: {converted}",
        f"- copied_images: {copied_images}",
        f"- skipped: {skipped}",
        f"- failed: {len(failed)}",
    ]
    if failed:
        report_lines.append("\n## 失败文件")
        for fp, err in failed[:200]:
            report_lines.append(f"- {fp.relative_to(src_root)}: {err}")
        if len(failed) > 200:
            report_lines.append(f"- ... 另有 {len(failed) - 200} 个失败未展示")

    write_text(out_root / "_report.md", "\n".join(report_lines).strip() + "\n")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())

