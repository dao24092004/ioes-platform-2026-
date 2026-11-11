#!/usr/bin/env bash
#
# Chạy unit test cho các service Node.js của IOES và lưu log.
#
# Usage:
#   scripts/run-unit-tests.sh                       # ghi log + sinh ảnh vào docs/03-development/testing-reports/
#   scripts/run-unit-tests.sh --no-report           # chỉ chạy test, không sinh ảnh
#
# Output:
#   docs/03-development/testing-reports/<date>-unit-test-full-log.txt
#   docs/03-development/testing-reports/<date>-unit-test-{summary,detail,full-log}.png
#   docs/03-development/testing-reports/<date>-unit-test-report.docx
#
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPORT_DIR="$ROOT_DIR/docs/03-development/testing-reports"
DATE="$(date +%Y-%m-%d)"
LOG_FILE="$REPORT_DIR/${DATE}-unit-test-full-log.txt"

SERVICES=(
  "services/exam-suite"
  "services/blockchain-suite"
  "libs/common-node"
)

mkdir -p "$REPORT_DIR"

# Log được commit vào git nên phải DETERMINISTIC — nếu không, mỗi lần chạy
# lại sẽ sinh diff (thứ tự suite, thời gian chạy, timestamp) và gây churn.
# Vì vậy: bỏ timestamp giây, bỏ dòng "Time:", sort các dòng PASS/FAIL theo
# tên file, và bỏ thời gian từng suite "(6.76 s)".
{
  echo "================================================================"
  echo "  IOES Platform — Unit Test Results"
  echo "  Generated: $(date '+%Y-%m-%d')"
  echo "================================================================"
  echo
} > "$LOG_FILE"

overall=0
for svc in "${SERVICES[@]}"; do
  echo "----------------------------------------------------------------" >> "$LOG_FILE"
  echo "▶ $svc" >> "$LOG_FILE"
  echo "----------------------------------------------------------------" >> "$LOG_FILE"
  tmp="$(mktemp)"
  (cd "$ROOT_DIR/$svc" && npx jest --silent 2>&1) > "$tmp" || true
  {
    grep -E "^(PASS|FAIL) " "$tmp" \
      | sed -E 's/ \([0-9.]+ s\)$//' \
      | LC_ALL=C sort
    grep -E "^(Test Suites:|Tests:|Snapshots:)" "$tmp"
  } >> "$LOG_FILE" || true
  rm -f "$tmp"
  echo >> "$LOG_FILE"
done

if grep -q "^FAIL" "$LOG_FILE"; then
  overall=1
fi

if [ "${1:-}" != "--no-report" ]; then
  python3 "$ROOT_DIR/scripts/render-test-report.py" "$LOG_FILE" "$REPORT_DIR"

  # Sinh diagram luồng test (Graphviz) — cần cho tài liệu deep-dive
  if command -v dot >/dev/null 2>&1; then
    python3 "$ROOT_DIR/scripts/render-test-flow-diagrams.py" \
      "$REPORT_DIR/flows" >/dev/null && echo "FLOW: $REPORT_DIR/flows/*.png"
  fi

  # Sinh file Word (.docx) gồm ảnh + mô tả, nếu python-docx khả dụng
  MD_REPORT="$REPORT_DIR/${DATE}-unit-test-report.md"
  if [ -f "$MD_REPORT" ]; then
    python3 "$ROOT_DIR/scripts/render-test-report-docx.py" \
      "$MD_REPORT" "$REPORT_DIR" "$REPORT_DIR/${DATE}-unit-test-report.docx" \
      && echo "DOCX: $REPORT_DIR/${DATE}-unit-test-report.docx" \
      || echo "DOCX: bỏ qua (thiếu python-docx)"

    python3 "$ROOT_DIR/scripts/render-test-deepdive-docx.py" "$REPORT_DIR" \
      && echo "DOCX: $REPORT_DIR/${DATE}-unit-test-deepdive.docx" \
      || echo "DOCX: bỏ qua (thiếu python-docx)"
  fi
fi

echo
echo "Log: $LOG_FILE"
exit "$overall"
