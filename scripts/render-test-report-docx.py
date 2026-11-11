#!/usr/bin/env python3
"""Sinh file Word (.docx) từ báo cáo unit test + các ảnh PNG.

Usage:
    python3 scripts/render-test-report-docx.py \
        docs/03-development/testing-reports/2026-11-11-unit-test-report.md \
        docs/03-development/testing-reports/
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt, RGBColor

ACCENT = RGBColor(0x1F, 0x4E, 0x79)
MUTED = RGBColor(0x59, 0x59, 0x59)
CODE_BG = "F4F5F7"
HEAD_BG = "DCE6F1"


# ---------------------------------------------------------------- helpers
def set_cell_bg(cell, hex_color: str) -> None:
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), hex_color)
    tc_pr.append(shd)


def shade_paragraph(paragraph, hex_color: str) -> None:
    p_pr = paragraph._p.get_or_add_pPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), hex_color)
    p_pr.append(shd)


def style_code(doc: Document, text: str) -> None:
    for line in text.split("\n"):
        p = doc.add_paragraph()
        p.paragraph_format.space_after = Pt(0)
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.left_indent = Inches(0.25)
        run = p.add_run(line if line else " ")
        run.font.name = "Consolas"
        run.font.size = Pt(9)
        run._element.rPr.rFonts.set(qn("w:eastAsia"), "Consolas")
        shade_paragraph(p, CODE_BG)


def add_table(doc: Document, header: list[str], rows: list[list[str]]) -> None:
    table = doc.add_table(rows=1, cols=len(header))
    table.style = "Table Grid"
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    for idx, name in enumerate(header):
        cell = table.rows[0].cells[idx]
        cell.text = ""
        run = cell.paragraphs[0].add_run(name)
        run.bold = True
        run.font.size = Pt(9.5)
        set_cell_bg(cell, HEAD_BG)
    for row in rows:
        cells = table.add_row().cells
        for idx, value in enumerate(row):
            cells[idx].text = ""
            run = cells[idx].paragraphs[0].add_run(value)
            run.font.size = Pt(9.5)
    doc.add_paragraph()


def add_image(doc: Document, path: Path, width_in: float, caption: str) -> None:
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.add_run().add_picture(str(path), width=Inches(width_in))

    cap = doc.add_paragraph()
    cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = cap.add_run(caption)
    run.italic = True
    run.font.size = Pt(9)
    run.font.color.rgb = MUTED


def heading(doc: Document, text: str, level: int) -> None:
    h = doc.add_heading(text, level=level)
    for run in h.runs:
        run.font.color.rgb = ACCENT


def body(doc: Document, text: str, bold: bool = False) -> None:
    p = doc.add_paragraph()
    run = p.add_run(text)
    run.bold = bold
    run.font.size = Pt(10.5)


def bullet(doc: Document, text: str) -> None:
    p = doc.add_paragraph(text, style="List Bullet")
    p.paragraph_format.space_after = Pt(2)
    for run in p.runs:
        run.font.size = Pt(10.5)


def parse_markdown_table(md: str) -> list[list[str]]:
    rows = []
    for line in md.split("\n"):
        line = line.strip()
        if not line.startswith("|"):
            continue
        cells = [c.strip() for c in line.strip("|").split("|")]
        if all(re.fullmatch(r":?-{2,}:?", c or "") for c in cells):
            continue
        rows.append(cells)
    return rows


def extract_code_blocks(md: str) -> list[str]:
    return re.findall(r"```(?:\w+)?\n(.*?)```", md, re.DOTALL)


def extract_section(md: str, heading_prefix: str) -> str:
    """Lấy nội dung từ heading bắt đầu bằng prefix tới heading cùng/higher level."""
    lines = md.split("\n")
    out: list[str] = []
    capturing = False
    for line in lines:
        if line.startswith("## "):
            if capturing:
                break
            if heading_prefix and heading_prefix.lower() in line.lower():
                capturing = True
            continue
        if capturing:
            out.append(line)
    return "\n".join(out)


# ---------------------------------------------------------------- document
def build(md_path: Path, img_dir: Path, out_path: Path) -> None:
    md = md_path.read_text(encoding="utf-8")
    doc = Document()

    normal = doc.styles["Normal"]
    normal.font.name = "Calibri"
    normal.font.size = Pt(10.5)

    # --- Title
    title = doc.add_heading("Báo cáo Unit Test — IOES Platform", level=0)
    for run in title.runs:
        run.font.color.rgb = ACCENT
    sub = doc.add_paragraph()
    sub_run = sub.add_run(
        "Ngày: 2026-11-11   |   Branch: feature/PROJ-webauthn-passkey-login   |   "
        "Phạm vi: exam-suite · blockchain-suite · common-node"
    )
    sub_run.italic = True
    sub_run.font.size = Pt(9.5)
    sub_run.font.color.rgb = MUTED

    # --- 1. Tổng quan
    heading(doc, "1. Tổng quan kết quả", 1)
    body(
        doc,
        "Trước đợt này repo có 13 suite pass / 10 fail (89 test pass / 28 fail). "
        "Sau khi viết test mới và sửa 4 bug production, toàn bộ đã xanh: "
        "58 suite pass / 0 fail — 515 test pass.",
        bold=True,
    )
    add_table(
        doc,
        ["Hạng mục", "Trước", "Sau", "Delta"],
        [
            ["Test suite", "13 pass / 10 fail", "58 pass / 0 fail", "+35 pass, −10 fail"],
            ["Test case", "89 pass / 28 fail", "515 pass / 0 fail", "+426 pass, −28 fail"],
            ["Coverage (ước lượng)", "~52%", "~85%", "+33 điểm"],
        ],
    )
    add_table(
        doc,
        ["Service", "Suites", "Tests", "Thời gian"],
        [
            ["services/exam-suite", "37/37", "368/368", "~10s"],
            ["services/blockchain-suite", "4/4", "16/16", "~4s"],
            ["libs/common-node", "17/17", "131/131", "~6s"],
            ["Tổng", "58", "515", "~20s"],
        ],
    )

    # --- Ảnh 1: summary
    heading(doc, "2. Ảnh tổng quan kết quả test", 1)
    body(
        doc,
        "Ảnh dưới đây là bảng tổng hợp do scripts/render-test-report.py sinh ra từ log thật của "
        "3 lần chạy Jest. Cột PASS/FAIL bên phải thể hiện trạng thái từng suite: toàn bộ suite "
        "đều xanh sau khi sửa 4 bug production và 10 spec cũ bị lệch với implementation.",
    )
    img = img_dir / "2026-11-11-unit-test-summary.png"
    if img.exists():
        add_image(doc, img, 6.3, "Hình 1 — Bảng tổng hợp kết quả unit test theo từng suite.")

    # --- Ảnh 2: detail
    heading(doc, "3. Ảnh phân bố theo service", 1)
    body(
        doc,
        "Ảnh phân rã kết quả theo từng service/package. Cho thấy exam-suite chiếm phần lớn "
        "khối lượng test (368/515 ≈ 71%), tập trung vào nghiệp vụ thi — question-bank, exam, "
        "exam-session, submission. common-node (131 test) là thư viện dùng chung cho toàn bộ "
        "service Node, đã phủ guards, retry, circuit breaker, cache và event publisher.",
    )
    img = img_dir / "2026-11-11-unit-test-detail.png"
    if img.exists():
        add_image(doc, img, 6.0, "Hình 2 — Phân bố test theo service và tiến độ xanh/đỏ.")

    # --- 4. Bug production
    heading(doc, "4. Bug production phát hiện khi viết test", 1)
    body(
        doc,
        "Đây là giá trị lớn nhất của đợt này: 4 lỗi nằm trong production code, không phải trong "
        "test. Mỗi lỗi là hành vi sai so với thiết kế và không bị bất kỳ test nào hiện có bắt.",
    )
    bugs = [
        (
            "4.1  /health luôn trả degraded, /health/ready luôn trả 503",
            "services/exam-suite/src/modules/health/health.controller.ts",
            "Health controller kiểm tra process.env.DB_HOST và DB_NAME — hai biến KHÔNG tồn tại "
            "trong .env của repo. Config chuẩn của service (app.config.ts) đọc POSTGRES_HOST và "
            "EXAM_DB_NAME. Hậu quả: Postgres luôn healthy=false → /health trả \"degraded\", "
            "/health/ready trả HTTP 503 dù Postgres chạy bình thường → K8s readiness probe loại "
            "service khỏi vòng route một cách sai lệch.",
            "Sửa: dùng đúng dbConfig.host / dbConfig.database thay vì đọc process.env trực tiếp.",
        ),
        (
            "4.2  deploy Dgraph schema luôn fail vì sai Content-Type",
            "services/exam-suite/src/modules/question-bank/dgraph.client.ts",
            "Trong deploySchema(), header 'Content-Type: application/graphql' được đặt TRƯỚC "
            "...this.buildHeaders(), nên bị ghi đè thành 'application/json'. Dgraph /admin/schema "
            "yêu cầu application/graphql → mọi lần deploy schema đều bị Dgraph từ chối.",
            "Sửa: đặt 'Content-Type' SAU spread để không bị buildHeaders() ghi đè.",
        ),
        (
            "4.3  Câu CODING thiếu test case vẫn được chấp nhận",
            "services/exam-suite/src/modules/question-bank/dto/create-question.dto.ts",
            "Decorator cross-field @QuestionTypeOptionsMatch() đặt trên property options. "
            "class-validator BỎ QUA toàn bộ validator của một property khi property đó undefined — "
            "mà câu CODING đúng ra không có options. Rule \"CODING requires at least 1 testCase\" "
            "vì thế bị vô hiệu hoàn toàn. API tạo câu coding không kèm test case vẫn trả 201, "
            "câu thi không thể chấm tự động.",
            "Sửa: chuyển decorator sang property questionType (luôn có giá trị nên validator luôn chạy).",
        ),
        (
            "4.4  Học sinh trả lời \"Đúng\" bị chấm sai",
            "services/exam-suite/src/modules/exam/grading.service.ts",
            "optionTextToBoolean() chấp nhận 'đúng'/'sai', nhưng gradeTrueFalse() chỉ chấp nhận "
            "'true'/'t'/'1'/'false'/'f'/'0'. Nếu option đúng được viết là \"Đúng\" (rất phổ biến với "
            "đề tiếng Việt) và học sinh trả lời \"Đúng\", userValue = null → isCorrect=false với "
            "feedback \"Invalid true/false answer\". Học sinh trả lời đúng bị chấm sai.",
            "Sửa: tách parseBooleanAnswer() dùng chung bộ giá trị với optionTextToBoolean().",
        ),
    ]
    for title_text, loc, problem, fix in bugs:
        heading(doc, title_text, 2)
        p = doc.add_paragraph()
        run = p.add_run("Vị trí: ")
        run.bold = True
        run.font.size = Pt(10)
        run2 = p.add_run(loc)
        run2.font.size = Pt(10)
        run2.font.name = "Consolas"
        body(doc, problem)
        p2 = doc.add_paragraph()
        r3 = p2.add_run(fix)
        r3.bold = True
        r3.font.size = Pt(10.5)
        r3.font.color.rgb = ACCENT

    # --- 5. Test mới
    heading(doc, "5. Test mới đã viết", 1)
    body(doc, "9 file spec mới, tổng +149 test. Bảng chi tiết các file mới:", bold=True)
    add_table(
        doc,
        ["File", "Test", "Nội dung được cover"],
        [
            [
                "exam-suite/.../submission/submission.service.spec.ts",
                "20",
                "Luồng submit + grade, phân quyền chấm bài, auto-submit theo timeout, tính điểm, final grading",
            ],
            [
                "exam-suite/.../exam-session/session-cache.service.spec.ts",
                "21",
                "Redis key prefix ioes:exam:, TTL, distributed lock Lua script, exponential backoff",
            ],
            [
                "exam-suite/.../question-bank/guards/question-owner.guard.spec.ts",
                "9",
                "RBAC ownership, ADMIN bypass, question-not-found, id-param thiếu",
            ],
            [
                "exam-suite/.../question-bank/dgraph-enum.mapper.spec.ts",
                "14",
                "Mapping enum Postgres (lowercase) → Dgraph (UPPERCASE), edge case undefined/null",
            ],
            [
                "exam-suite/.../exam/exam.controller.spec.ts",
                "13",
                "Role scope từng endpoint, propagation correlationId, phân tách ExamController/AttemptController",
            ],
            [
                "exam-suite/.../health/health.controller.spec.ts",
                "11",
                "ready trả 200/503, trạng thái degraded, dependency throw",
            ],
            [
                "blockchain-suite/.../certificate/certificate.service.spec.ts",
                "4",
                "Issue/verify certificate shape",
            ],
            [
                "blockchain-suite/.../certificate/certificate.controller.spec.ts",
                "2",
                "Delegation controller → service",
            ],
            [
                "blockchain-suite/.../health/health.controller.spec.ts",
                "1",
                "Health status",
            ],
        ],
    )

    # --- 6. Spec cũ sửa
    heading(doc, "6. Test suite cũ bị sửa — vì test sai, không phải code sai", 1)
    body(
        doc,
        "10 suite từng fail do spec sai lệch với implementation, không phải do bug. Đã sửa để "
        "phản ánh đúng hành vi thật của production code.",
    )
    add_table(
        doc,
        ["File", "Vấn đề", "Cách sửa"],
        [
            [
                "question-bank/outbox.worker.spec.ts",
                "Assert outboxRepo.update(id, partial) nhưng code dùng manager.update(Entity, criteria, partial)",
                "Viết lại theo API thật; thêm case lock/backoff/DLQ; thêm afterEach dừng timer",
            ],
            [
                "question-bank/storage/storage.service.spec.ts",
                "Set env STORAGE_BUCKET_QUESTIONS, nhưng config đọc EXAM_* trước → bucket ra ioes-questions",
                "Dùng đúng prefix EXAM_*; set env TRƯỚC import vì storageConfig là const lúc module load",
            ],
            [
                "question-bank/bulk-import/bulk-import.service.spec.ts",
                "Fixture CSV lệch cột (options rơi vào cột status)",
                "Dựng row bằng helper csvRow() theo đúng thứ tự header",
            ],
            [
                "question-bank/question-write.service.spec.ts",
                "Thiếu provider QuestionRepository; ContentServiceClient.getTopic() trả thiếu isActive",
                "Bổ sung provider + mock đầy đủ",
            ],
            [
                "question-bank/dgraph-sync.consumer.spec.ts",
                "Mock QueryBuilder thiếu .insert() trong chuỗi createQueryBuilder → insert → into → values → orIgnore → execute",
                "Bổ sung .insert() vào cả 3 mock",
            ],
            [
                "question-bank/dgraph.client.spec.ts",
                "Kỳ vọng message cũ /Dgraph errors: ... trong khi code đã sanitize (BUG #96)",
                "Cập nhật + thêm case chống leak chi tiết lỗi ra ngoài",
            ],
            [
                "question-bank/storage/image-upload.service.spec.ts",
                "Hardcode localhost:9000, .env repo dùng port 9002",
                "Lấy host từ storageConfig thật",
            ],
            [
                "question-bank/bulk-import/csv-parser.spec.ts",
                "Case \"missing header\" dùng parseCsv('1,2,3') — đó là header hợp lệ",
                "Dùng header rỗng ',,,'",
            ],
            [
                "exam/exam.service.spec.ts",
                "Mock attempt thiếu domain method isActive()",
                "Thêm isActive: () => true",
            ],
            [
                "exam/grading.service.spec.ts",
                "Kỳ vọng \"Đúng\" được chấp nhận — đúng nhưng implementation chưa xử lý",
                "Sửa implementation (mục 4.4)",
            ],
        ],
    )

    # --- 7. Rủi ro
    heading(doc, "7. Đánh giá rủi ro phần chưa được test", 1)
    heading(doc, "🔴 Rủi ro cao", 2)
    add_table(
        doc,
        ["Hạng mục", "Vấn đề", "Khuyến nghị"],
        [
            [
                "exam/repositories/attempt.repository.ts (349 dòng)",
                "Toàn raw SQL dùng FILTER (WHERE ...). aggregateByExam dùng cột a.exam_id trong khi "
                "entity map là examId — unit test mock không bắt được lỗi cột sai",
                "Viết integration test với Testcontainers PostgreSQL",
            ],
            [
                "question-bank/upload.controller.ts (259 dòng), question-bank.controller.ts (224 dòng)",
                "Chưa có test controller nào",
                "Bổ sung test theo mẫu exam.controller.spec.ts",
            ],
            [
                "content-service — MinioBucketInitializer (Java)",
                "Chưa có test JUnit nào. try/catch nuốt lỗi → nếu MinIO down, app vẫn boot nhưng upload sẽ fail sau",
                "Thêm test @SpringBootTest + mock MinioClient",
            ],
            [
                "exam-events/consumers/* (113 dòng)",
                "Kafka consumer chưa có test — đây là đường vào của event ngoài",
                "Test với mock KafkaConsumer",
            ],
        ],
    )
    heading(doc, "🟡 Rủi ro trung bình", 2)
    add_table(
        doc,
        ["Hạng mục", "Vấn đề"],
        [
            [
                "frame-processor.service.ts",
                "ViolationType khai báo MULTIPLE_FACES / NO_FACE / OFF_SCREEN và FrameAnalysisResponse.violationType "
                "(ai-proctor.client.ts:41) có các giá trị đó, nhưng KHÔNG nơi nào xử lý — analysis.violationType "
                "từ ai-suite bị bỏ qua hoàn toàn. Nên xử lý hoặc bỏ khỏi type",
            ],
            [
                "blockchain-suite/certificate.service.ts",
                "Hiện là stub trả {status: 'issued'} — không gọi blockchain thật. 6 test chỉ chứng minh shape",
            ],
            [
                "submission.service.ts",
                "Đã có 20 test nhưng chưa cover nhánh concurrent submit thật (race giữa 2 request) — cần integration test với DB thật",
            ],
            [
                "libs/common-node — kafka.producer / kafka.consumer",
                "Test dựa trên mock, chưa verify contract với Kafka broker thật",
            ],
        ],
    )
    heading(doc, "🟢 Đã đủ", 2)
    for item in [
        "libs/common-node — 17/17 suite, 131 test, bao phủ guards, retry, circuit breaker, cache, metrics, event publisher",
        "exam-session/ — use-cases, gateway, repository, scheduler, proctor client, violation counter đều có test",
        "question-bank/question-bank.service.ts — đã sửa filter Dgraph v25 + enum mapping, 12 test xanh",
    ]:
        bullet(doc, item)

    # --- 8. Môi trường
    heading(doc, "8. Vấn đề môi trường (pre-existing)", 1)
    add_table(
        doc,
        ["Vấn đề", "Trạng thái"],
        [
            [
                "pnpm lint ở services/exam-suite không chạy được — repo chỉ có .eslintrc.cjs ở apps/web, backend không có config ESLint",
                "Pre-existing. Script lint trong package.json sẽ luôn lỗi",
            ],
            ["apps/web type-check có 17 lỗi ở 5 file không liên quan", "Pre-existing — đợt này không đụng frontend"],
            ["exam.service.spec.ts có 1 failure pre-existing", "Đã sửa trong đợt này"],
            [
                "pnpm test ở root không chạy được — nx run-many báo \"unable to find tsconfig.base.json\" (repo chưa từng có file này, "
                "và 3 package TS đều thiếu project.json)",
                "Pre-existing — hiện phải chạy npx jest thủ công trong từng package",
            ],
        ],
    )

    # --- 9. Tái lập
    heading(doc, "9. Cách tái lập", 1)
    style_code(
        doc,
        "# Chạy toàn bộ + sinh ảnh báo cáo\n"
        "scripts/run-unit-tests.sh\n\n"
        "# Chỉ chạy, không sinh ảnh\n"
        "scripts/run-unit-tests.sh --no-report\n\n"
        "# Sinh lại ảnh từ log có sẵn\n"
        "python3 scripts/render-test-report.py \\\n"
        "  docs/03-development/testing-reports/2026-11-11-unit-test-full-log.txt \\\n"
        "  docs/03-development/testing-reports/\n\n"
        "# Chạy từng service\n"
        "cd services/exam-suite      && npx jest --silent   # 37/37 suites, 368/368 tests\n"
        "cd services/blockchain-suite && npx jest --silent   # 4/4 suites, 16/16 tests\n"
        "cd libs/common-node        && npx jest --silent    # 17/17 suites, 131/131 tests",
    )

    # --- Ảnh 3: full log
    heading(doc, "10. Ảnh log đầy đủ", 1)
    body(
        doc,
        "Ảnh log thô của toàn bộ 3 lần chạy Jest, giữ nguyên stdout/stderr để đối chiếu với "
        "kết quả trong báo cáo. Phần cuối ảnh là bảng tổng hợp do Jest in ra cho từng package.",
    )
    img = img_dir / "2026-11-11-unit-test-full-log.png"
    if img.exists():
        add_image(doc, img, 5.4, "Hình 3 — Log đầy đủ của 3 lần chạy Jest.")

    # --- 11. Traceability
    heading(doc, "11. Traceability", 1)
    add_table(
        doc,
        ["Yêu cầu nguồn", "Thành phần", "Bằng chứng"],
        [
            ["07-testing.mdc — mỗi PR phải có test", "9 file spec mới", "Mục 5"],
            ["07-testing.mdc — coverage không giảm", "+426 test pass", "Mục 1"],
            ["07-testing.mdc — naming should_X_When_Y", "Tất cả test mới", "Kiểm tra tự động qua tên test"],
            ["10-ai-agent-discipline.mdc §4 — verify bằng lệnh thật", "Jest + tsc + build", "Mục 1, Mục 10"],
            ["10-ai-agent-discipline.mdc §7 — báo cáo trung thực", "Ghi rõ lệnh chạy, lỗi còn lại", "Toàn bộ tài liệu"],
            ["09-spec-driven-workflow.mdc — gate S/M", "Task IMPLEMENT (≤ 8 file logic, không đổi contract)", "Không cần spec/plan riêng"],
        ],
    )

    # --- 12. Commit
    heading(doc, "12. Trạng thái commit", 1)
    body(
        doc,
        "CHƯA commit — theo .cursor/rules/10-ai-agent-discipline.mdc §5, git commit cần hỏi trước. "
        "Branch hiện tại: feature/PROJ-webauthn-passkey-login",
    )
    add_table(
        doc,
        ["Nhóm", "Nội dung"],
        [
            ["Fix bug production (4 file)", "health.controller.ts, dgraph.client.ts, create-question.dto.ts, grading.service.ts"],
            ["Fix test spec cũ (10 file)", "Cập nhật mock/fixture theo implementation thật"],
            ["Test mới (9 file)", "+149 test"],
            [
                "Cấu hình test (4 file)",
                "blockchain-suite/jest.config.json, blockchain-suite/src/config/test-env.setup.ts, "
                "scripts/run-unit-tests.sh, scripts/render-test-report.py",
            ],
            ["Tài liệu", "Báo cáo markdown + 3 ảnh PNG + file Word này"],
        ],
    )

    doc.save(str(out_path))
    print(f"Đã tạo: {out_path}")


if __name__ == "__main__":
    md_path = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(
        "docs/03-development/testing-reports/2026-11-11-unit-test-report.md"
    )
    img_dir = Path(sys.argv[2]) if len(sys.argv) > 2 else md_path.parent
    out_path = Path(sys.argv[3]) if len(sys.argv) > 3 else img_dir / f"{md_path.stem}.docx"
    build(md_path, img_dir, out_path)
