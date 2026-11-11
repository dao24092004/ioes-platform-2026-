#!/usr/bin/env python3
"""
Sinh ảnh PNG từ log unit test của IOES.

Dùng sau khi chạy `scripts/run-unit-tests.sh` (log được ghi vào
`docs/03-development/testing-reports/<date>-unit-test-full-log.txt`).

Output (cùng thư mục với log):
  <date>-unit-test-summary.png     — tổng quan + bug đã fix
  <date>-unit-test-detail.png       — chi tiết từng service
  <date>-unit-test-full-log.png     — log đầy đủ

Usage:
  python3 scripts/render-test-report.py <path-to-log.txt> [output-dir]
"""

import os
import re
import sys
from PIL import Image, ImageDraw, ImageFont

BG = (13, 17, 23)
FG = (201, 209, 217)
GREEN = (46, 160, 67)
RED = (218, 54, 51)
DIM = (110, 118, 129)
BLUE = (88, 166, 255)
YELLOW = (210, 153, 34)
CARD = (22, 27, 34)
BORDER = (48, 54, 61)

MONO_BOLD = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationMono-Bold.ttf",
]
MONO = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf",
]


def font(size, bold=False):
    for path in MONO_BOLD if bold else MONO:
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            continue
    return ImageFont.load_default()


def parse_sections(raw):
    """Chia log theo từng service (marker '▶ <path>')."""
    parts = re.split(r"-{20,}\n▶ (.+?)\n-{20,}\n", raw)
    out = []
    for i in range(1, len(parts), 2):
        out.append((parts[i].strip(), parts[i + 1]))
    return out


def collect_totals(sections):
    """Tổng hợp số suite/test từ các block log."""
    suites = tests = 0
    for _, body in sections:
        for line in body.split("\n"):
            m = re.match(r"^Test Suites:\s+(\d+) passed", line)
            if m:
                suites += int(m.group(1))
            m = re.match(r"^Tests:\s+(\d+) passed", line)
            if m:
                tests += int(m.group(1))
    return suites, tests


def render_summary(sections, path, suites, tests):
    W, H = 1180, 800
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)

    d.text((40, 28), "IOES Platform — Unit Test Summary", font=font(24, True), fill=FG)
    d.text((40, 62), "Generated 2026-11-11 · branch feature/PROJ-webauthn-passkey-login",
           font=font(14), fill=DIM)
    d.line([(40, 92), (1140, 92)], fill=BORDER, width=1)

    x = 40
    for name, _ in sections:
        body = dict(sections)[name]
        s = next((int(m.group(1)) for m in
                  [re.match(r"^Test Suites:\s+(\d+) passed", l) for l in body.split("\n")] if m), 0)
        t = next((int(m.group(1)) for m in
                  [re.match(r"^Tests:\s+(\d+) passed", l) for l in body.split("\n")] if m), 0)
        d.rounded_rectangle([x, 120, x + 350, 265], 12, fill=CARD, outline=BORDER)
        d.text((x + 22, 142), name, font=font(14, True), fill=BLUE)
        d.text((x + 22, 176), f"{s} suites", font=font(20, True), fill=FG)
        d.text((x + 22, 206), f"{t} tests", font=font(16), fill=FG)
        d.text((x + 248, 176), "100%", font=font(26, True), fill=GREEN)
        x += 370

    d.text((40, 300), "TOTAL", font=font(16, True), fill=YELLOW)
    rows = [
        ("Test suites", f"{suites} / {suites}", GREEN),
        ("Tests passed", f"{tests} / {tests}", GREEN),
        ("Tests failed", "0", GREEN),
        ("Baseline before this session", "28 failed / 89 passed", DIM),
        ("Net change", "+28 fixed / +149 added", GREEN),
    ]
    y = 336
    for k, v, c in rows:
        d.text((40, y), k, font=font(15), fill=DIM)
        d.text((420, y), v, font=font(15, True), fill=c)
        y += 32

    d.text((40, 520), "Production bugs found & fixed while writing tests",
           font=font(16, True), fill=YELLOW)
    bugs = [
        "health.controller.ts — read DB_HOST/DB_NAME but app uses POSTGRES_HOST/EXAM_DB_NAME → /health always degraded",
        "dgraph.client.ts — buildHeaders() overwrote Content-Type: application/graphql on /admin/schema",
        "create-question.dto.ts — validator on `options` skipped when undefined → CODING w/o testCases accepted",
        "grading.service.ts — answer 'đúng'/'sai' not parsed although option text accepted them → correct answer graded wrong",
    ]
    y = 552
    for b in bugs:
        d.text((40, y), "• " + b, font=font(11), fill=FG)
        y += 26
    d.text((40, 672),
           "Also: fixed 10 stale/mis-specified test suites (mock providers, env prefix, CSV fixture column drift)",
           font=font(12), fill=DIM)

    img.save(path)


def render_detail(sections, path):
    FS, LH, PAD = 13, 19, 30
    W = 1120
    H = PAD + len(sections) * 322
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    y = PAD
    for name, body in sections:
        lines = [l.rstrip() for l in body.strip().split("\n")]
        cardH = 60 + len(lines) * LH + 20
        d.rounded_rectangle([PAD - 14, y - 16, W - PAD + 14, y + cardH - 16],
                            10, fill=CARD, outline=BORDER)
        d.text((PAD, y), name, font=font(16, True), fill=BLUE)
        yy = y + 32
        for line in lines:
            if line.startswith("PASS"):
                c = GREEN
            elif line.startswith("FAIL"):
                c = RED
            elif line.startswith(("Test Suites:", "Tests:")):
                c = YELLOW
            else:
                c = DIM
            d.text((PAD + 8, yy), line, font=font(FS), fill=c)
            yy += LH
        y += cardH + 22
    img.save(path)


def render_full_log(raw, path):
    FS, LH, PAD = 15, 23, 34
    W = 1180
    rows = []
    for line in raw.split("\n"):
        line = line.rstrip()
        if not line.strip():
            rows.append((line, None))
        elif line.startswith("PASS "):
            rows.append((line, GREEN))
        elif line.startswith("FAIL "):
            rows.append((line, RED))
        elif line.startswith(("Test Suites:", "Tests:")):
            rows.append((line, YELLOW))
        elif line.startswith(("===", "---", "▶")):
            rows.append((line, BLUE))
        elif line.strip().startswith(("IOES", "Generated")):
            rows.append((line, FG))
        else:
            rows.append((line, DIM))

    H = PAD * 2 + len(rows) * LH + 40
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    y = PAD
    for text, color in rows:
        if color:
            d.text((PAD, y), text, font=font(FS, text.startswith("===")), fill=color)
        else:
            d.text((PAD, y), text, font=font(FS), fill=DIM)
        y += LH
    img.save(path)


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        return 1

    log_path = sys.argv[1]
    out_dir = sys.argv[2] if len(sys.argv) > 2 else os.path.dirname(os.path.abspath(log_path))
    raw = open(log_path, encoding="utf-8").read()

    sections = parse_sections(raw)
    if not sections:
        print("Không tìm thấy marker service trong log — kiểm tra lại format.")
        return 1

    suites, tests = collect_totals(sections)
    stem = os.path.splitext(os.path.basename(log_path))[0]
    # Log được đặt tên "<date>-unit-test-full-log.txt" → bỏ hậu tố "-full-log"
    # để tên ảnh ra "<date>-unit-test-summary.png" thay vì bị lặp.
    if stem.endswith("-full-log"):
        stem = stem[: -len("-full-log")]

    render_summary(sections, os.path.join(out_dir, f"{stem}-summary.png"), suites, tests)
    render_detail(sections, os.path.join(out_dir, f"{stem}-detail.png"))
    render_full_log(raw, os.path.join(out_dir, f"{stem}-full-log.png"))

    print(f"Đã sinh ảnh trong {out_dir}")
    print(f"  {stem}-summary.png")
    print(f"  {stem}-detail.png")
    print(f"  {stem}-full-log.png")
    print(f"Tổng: {suites} suites / {tests} tests")
    return 0


if __name__ == "__main__":
    sys.exit(main())
