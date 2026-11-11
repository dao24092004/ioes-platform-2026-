#!/usr/bin/env python3
"""Sinh file Word (.docx) phân tích chi tiết nội dung & luồng test của các file spec tiêu biểu.

Usage:
    python3 scripts/render-test-deepdive-docx.py [output_dir]
"""

from __future__ import annotations

import sys
from pathlib import Path

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt, RGBColor

ACCENT = RGBColor(0x1F, 0x4E, 0x79)
GREEN_D = RGBColor(0x3C, 0x76, 0x3D)
RED_D = RGBColor(0xA9, 0x44, 0x42)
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
        run.font.size = Pt(8.5)
        run._element.rPr.rFonts.set(qn("w:eastAsia"), "Consolas")
        shade_paragraph(p, CODE_BG)


def add_table(doc: Document, header: list[str], rows: list[list[str]], widths=None) -> None:
    table = doc.add_table(rows=1, cols=len(header))
    table.style = "Table Grid"
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    for idx, name in enumerate(header):
        cell = table.rows[0].cells[idx]
        cell.text = ""
        run = cell.paragraphs[0].add_run(name)
        run.bold = True
        run.font.size = Pt(9)
        set_cell_bg(cell, HEAD_BG)
    for row in rows:
        cells = table.add_row().cells
        for idx, value in enumerate(row):
            cells[idx].text = ""
            para = cells[idx].paragraphs[0]
            # hỗ trợ `code` trong ngoặc vuông để render monospace
            if value.startswith("`") and value.endswith("`"):
                run = para.add_run(value.strip("`"))
                run.font.name = "Consolas"
                run.font.size = Pt(8.5)
            else:
                run = para.add_run(value)
                run.font.size = Pt(9)
    if widths:
        for row in table.rows:
            for idx, w in enumerate(widths):
                row.cells[idx].width = Inches(w)
    doc.add_paragraph()


def add_image(doc: Document, path: Path, max_w: float, max_h: float, caption: str) -> None:
    if not path.exists():
        body(doc, f"[Thiếu ảnh: {path.name}]")
        return
    from PIL import Image

    with Image.open(path) as im:
        w_px, h_px = im.size
    ratio = w_px / h_px
    width = max_w
    height = width / ratio
    if height > max_h:
        height = max_h
        width = height * ratio
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.add_run().add_picture(str(path), width=Inches(width))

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


def body(doc: Document, text: str, bold: bool = False, color=None, size=10.5) -> None:
    p = doc.add_paragraph()
    run = p.add_run(text)
    run.bold = bold
    run.font.size = Pt(size)
    if color is not None:
        run.font.color.rgb = color


def bullet(doc: Document, text: str) -> None:
    p = doc.add_paragraph(text, style="List Bullet")
    p.paragraph_format.space_after = Pt(2)
    for run in p.runs:
        run.font.size = Pt(10)


def kv(doc: Document, label: str, value: str) -> None:
    p = doc.add_paragraph()
    p.paragraph_format.space_after = Pt(2)
    r1 = p.add_run(f"{label}: ")
    r1.bold = True
    r1.font.size = Pt(10)
    r2 = p.add_run(value)
    r2.font.size = Pt(10)
    if value.startswith("services/") or value.startswith("libs/"):
        r2.font.name = "Consolas"
        r2.font.size = Pt(9)


# ---------------------------------------------------------------- content
def build(out_dir: Path) -> None:
    flows = out_dir / "flows"
    doc = Document()
    normal = doc.styles["Normal"]
    normal.font.name = "Calibri"
    normal.font.size = Pt(10.5)

    # ======================= COVER =======================
    title = doc.add_heading("Phân tích chi tiết Unit Test — Luồng test các file tiêu biểu", level=0)
    for run in title.runs:
        run.font.color.rgb = ACCENT
    sub = doc.add_paragraph()
    sr = sub.add_run(
        "IOES Platform · exam-suite · Ngày 2026-11-11 · 77 test case trong 5 file spec tiêu biểu"
    )
    sr.italic = True
    sr.font.size = Pt(9.5)
    sr.font.color.rgb = MUTED

    heading(doc, "Mục lục", 1)
    add_table(
        doc,
        ["#", "File spec", "Test", "Production file được kiểm thử", "Dòng prod"],
        [
            ["1", "`submission.service.spec.ts`", "20", "`submission/submission.service.ts`", "506"],
            ["2", "`session-cache.service.spec.ts`", "21", "`exam-session/session-cache.service.ts`", "168"],
            ["3", "`question-owner.guard.spec.ts`", "9", "`question-bank/guards/question-owner.guard.ts`", "71"],
            ["4", "`dgraph-enum.mapper.spec.ts`", "14", "`question-bank/dgraph-enum.mapper.ts`", "62"],
            ["5", "`exam.controller.spec.ts`", "13", "`exam/exam.controller.ts`", "158"],
            ["", "**Tổng**", "**77**", "**Tổng**", "**965**"],
        ],
        widths=[0.35, 2.0, 0.5, 2.5, 0.75],
    )

    # ======================= PHẦN 0 =======================
    heading(doc, "0. Nguyên tắc thiết kế test áp dụng xuyên suốt", 1)
    body(
        doc,
        "Trước khi đi vào từng file, đây là 5 nguyên tắc được áp dụng nhất quán cho mọi spec mới — "
        "nhờ vậy người đọc file nào cũng nhận ra cùng một khuôn mẫu.",
    )

    heading(doc, "0.1 Cấu trúc 3 tầng: Given → When → Then", 2)
    body(
        doc,
        "Mỗi test case đều chia rõ 3 phần bằng comment trong source. Phần Given dựng dữ liệu và mock, "
        "phần When gọi hàm cần kiểm thử, phần Then là các câu lệnh expect.",
    )
    style_code(
        doc,
        "// Given\n"
        "attemptRepo.findActiveByUserAndExamForUpdate.mockResolvedValue(null);\n\n"
        "// When + Then\n"
        "await expect(\n"
        "  service.submit('exam-1', 'user-1', { answers: [] } as any),\n"
        ").rejects.toThrow(/No active attempt/);",
    )

    heading(doc, "0.2 Tên test theo chuẩn should_X_When_Y", 2)
    body(
        doc,
        "Theo .cursor/rules/07-testing.mdc, tên test phải mô tả HÀNH VI chứ không mô tả implementation. "
        "Nhờ vậy khi test fail, đọc tên là biết ngay hành vi nào bị phá vỡ.",
    )
    add_table(
        doc,
        ["Tên test", "Hành vi được kiểm chứng"],
        [
            ["`should_throw_When_noActiveAttempt`", "Không tìm thấy attempt đang active → ném lỗi domain `AttemptNotFoundError`"],
            ["`should_throwForbidden_When_callerNotAdminNorInstructor`", "Role không hợp lệ → HTTP 403 Forbidden"],
            ["`should_markExpired_When_timeLimitExceeded`", "Vượt thời gian thi → attempt chuyển EXPIRED, `autoSubmitted = true`"],
            ["`should_notBeFinal_When_manualGradingPending`", "Còn câu tự luận chờ chấm → `finalGrading = false`"],
            ["`should_useNxFlag_When_acquiringLock`", "Distributed lock dùng cờ NX để không ghi đè lock đang giữ"],
            ["`should_releaseLockAtomically_When_tokenMatches`", "Lock chỉ được xoá khi token khớp (Lua script atomic)"],
            ["`should_allow_When_adminBypassesOwnershipCheck`", "ADMIN bypass ownership check, KHÔNG query DB"],
            ["`should_mapAllQuestionTypes_When_enumValues`", "Mọi giá trị enum Postgres map sang đúng enum Dgraph"],
        ],
        widths=[2.6, 4.0],
    )

    heading(doc, "0.3 Ranh giới mock: chỉ mock I/O, không mock logic nội bộ", 2)
    body(
        doc,
        "Nguyên tắc quan trọng nhất của đợt này: mock ĐÚNG ranh giới hệ thống, để code business thật sự "
        "chạy. Nếu mock cả logic, test chỉ chứng minh 'mock hoạt động' chứ không chứng minh 'code đúng'.",
    )
    add_image(
        doc,
        flows / "06-mock-strategy.png",
        6.2,
        4.2,
        "Hình A — Ranh giới giữa code thật được kiểm thử và tầng I/O bị mock.",
    )

    heading(doc, "0.4 Đồng nhất về cách dựng dependency", 2)
    body(
        doc,
        "Mọi spec dùng cùng một khuôn mẫu khởi tạo: dựng mock object trước, rồi inject qua "
        "Test.createTestingModule với useValue, cuối cùng lấy instance ra bằng module.get().",
    )
    style_code(
        doc,
        "beforeEach(async () => {\n"
        "  const module: TestingModule = await Test.createTestingModule({\n"
        "    providers: [\n"
        "      QuestionOwnerGuard,\n"
        "      { provide: getRepositoryToken(Question), useValue: repoMock },\n"
        "    ],\n"
        "  }).compile();\n\n"
        "  guard = module.get<QuestionOwnerGuard>(QuestionOwnerGuard);\n"
        "});",
    )

    heading(doc, "0.5 Vì sao dùng factory thay vì hằng số dùng chung", 2)
    body(
        doc,
        "Chi tiết nhỏ nhưng quan trọng: nhiều service mutate chính object được truyền vào (ví dụ "
        "em.save() set status = GRADED). Nếu dùng một hằng số dùng chung cho mọi test case, test đầu "
        "tiên sẽ làm bẩn object đó và các test sau sẽ fail một cách khó hiểu. Vì vậy dùng factory function "
        "tạo object mới cho mỗi test case.",
    )
    style_code(
        doc,
        "// Factory: em.save() mutate chính object attempt → nếu dùng const dùng\n"
        "// chung, status đổi sang GRADED ở test trước làm test sau fail.\n"
        "const makeGradedAttempt = (): ExamAttempt =>\n"
        "  ({\n"
        "    id: 'att-1',\n"
        "    examId: 'exam-1',\n"
        "    userId: 'user-1',\n"
        "    status: AttemptStatus.SUBMITTED,\n"
        "    questionIds: ['q1'],\n"
        "    exam: sampleExam,\n"
        "  } as unknown as ExamAttempt);",
    )

    # ======================= FILE 1 =======================
    doc.add_page_break()
    heading(doc, "1. submission.service.spec.ts — luồng submit & grade bài thi", 1)
    kv(doc, "Production", "services/exam-suite/src/modules/submission/submission.service.ts (506 dòng)")
    kv(doc, "Spec", "services/exam-suite/src/modules/submission/submission.service.spec.ts (429 dòng)")
    kv(doc, "Số test", "20 — chia làm 2 describe: submit() (10) và gradeAttempt() (10)")
    kv(doc, "Tại sao tiêu biểu", "Đây là luồng nghiệp vụ cốt lõi của hệ thống thi: nộp bài, chấm điểm, phát event. Cũng là file có mật độ bug production cao nhất.")

    heading(doc, "1.1 Cách mock — transaction được giả lập thế nào", 2)
    body(
        doc,
        "Toàn bộ logic của service nằm trong một callback transaction của TypeORM. Để test được mà không "
        "cần database, mock DataSource.transaction để gọi thẳng callback với một EntityManager giả.",
    )
    style_code(
        doc,
        "dataSource = {\n"
        "  transaction: jest.fn(async (cb: any) => cb(em)),   // ← chạy thẳng callback\n"
        "} as any;\n\n"
        "const module: TestingModule = await Test.createTestingModule({\n"
        "  providers: [\n"
        "    SubmissionService,\n"
        "    { provide: DataSource,           useValue: dataSource },\n"
        "    { provide: AttemptRepository,    useValue: attemptRepo },\n"
        "    { provide: ExamRepository,       useValue: examRepo },\n"
        "    { provide: GradingService,       useValue: gradingService },\n"
        "    { provide: ExamEventsPublisher,  useValue: eventsPublisher },\n"
        "  ],\n"
        "}).compile();",
    )
    body(
        doc,
        "EntityManager giả cung cấp đúng những method mà service gọi: find (bulk load answers), findOne "
        "(load attempt + relations), create (factory tạo entity), save (persist), createQueryBuilder "
        "(load questions kèm options).",
    )
    style_code(
        doc,
        "em = {\n"
        "  find: jest.fn().mockResolvedValue([]),\n"
        "  findOne: jest.fn().mockResolvedValue(null),\n"
        "  create: jest.fn((_e: any, data: any) => data),\n"
        "  save: jest.fn(async (_e: any, data: any) => data),\n"
        "  createQueryBuilder: jest.fn(() => ({\n"
        "    leftJoinAndSelect: jest.fn().mockReturnThis(),   // ← chaining mock\n"
        "    where: jest.fn().mockReturnThis(),\n"
        "    getMany: jest.fn().mockResolvedValue([]),\n"
        "  })),\n"
        "};",
    )
    body(
        doc,
        "mockReturnThis() là kỹ thuật quan trọng: cho phép mock chuỗi lời gọi TypeORM "
        "leftJoinAndSelect().where().getMany() mà không cần viết lại từng bước.",
        color=MUTED,
        size=10,
    )

    heading(doc, "1.2 Luồng submit() — 10 test case", 2)
    add_image(
        doc,
        flows / "01a-submit-flow.png",
        5.6,
        5.8,
        "Hình B — Luồng submit(): từ khóa attempt FOR UPDATE tới phát event ExamSubmitted.",
    )
    body(
        doc,
        "Điểm quan trọng nhất của luồng này: ba bước kiểm tra bảo mật (tồn tại / sở hữu / còn active) "
        "đều nằm BÊN TRONG transaction. Đây là chốt chặn double-submit — nếu chuyển ra ngoài transaction "
        "thì 2 request song song có thể cùng pass và tạo 2 lần nộp bài.",
    )
    add_table(
        doc,
        ["#", "Test case", "Given", "Assert"],
        [
            ["1", "`should_throw_When_noActiveAttempt`", "`findActiveByUserAndExamForUpdate` → null", "reject `/No active attempt/`"],
            ["2", "`should_throw_When_userNotOwner`", "attempt.userId = 'other-user'", "reject (không đi tiếp)"],
            ["3", "`should_throw_When_attemptNotActive`", "status = SUBMITTED, `isActive()` → false", "reject"],
            ["4", "`should_markSubmitted_When_submitSucceeds`", "attempt hợp lệ + exam có timeLimit", "`data.attemptId === 'att-1'`, `autoSubmitted === false`"],
            ["5", "`should_publishSubmittedEvent_When_submitSucceeds`", "attempt hợp lệ", "`publishSubmittedInTx` được gọi"],
            ["6", "`should_ignoreAnswers_When_questionNotInAttempt`", "answer có questionId không thuộc attempt", "`em.find` KHÔNG được gọi (không filter được gì)"],
            ["7", "`should_markExpired_When_timeLimitExceeded`", "startedAt 2 giờ trước, timeLimit 60 phút", "`data.autoSubmitted === true`"],
            ["8", "`should_markExpired_When_isAutoSubmitFlagSet`", "`dto.isAutoSubmit = true`", "`data.autoSubmitted === true`"],
            ["9", "`should_saveSnapshot_When_submitSucceeds`", "attempt hợp lệ", "`em.create` được gọi với `AnswerSnapshot` + `attemptId: 'att-1'`"],
            ["10", "`should_supportRawAnswersMap_When_answersArrayAbsent`", "dto dùng `rawAnswers` map thay vì mảng", "`em.find` được gọi với `Answer` + `where.attemptId`"],
        ],
        widths=[0.3, 2.2, 2.2, 2.2],
    )
    body(
        doc,
        "Test case 6 và 10 là cặp đối xứng: một bên chứng minh BỎ QUA dữ liệu không hợp lệ, một bên chứng "
        "minh HỖ TRỢ định dạng input thay thế. Cả hai đều test hành vi, không test lỗi trình triển khai.",
    )

    heading(doc, "1.3 Luồng gradeAttempt() — 10 test case", 2)
    add_image(
        doc,
        flows / "01b-grade-flow.png",
        6.2,
        4.6,
        "Hình C — Luồng gradeAttempt(): phân quyền chấm bài, chấm tự động, tính điểm, phát event ExamGraded.",
    )
    body(
        doc,
        "gradeAttempt() là luồng có nhiều nhánh phân quyền nhất trong toàn bộ codebase được test. "
        "Ma trận kiểm thử phân quyền:",
    )
    add_table(
        doc,
        ["Caller", "Kỳ vọng", "Test case"],
        [
            ["`ADMIN`", "Được phép chấm mọi bài, bypass kiểm tra instructor", "`should_allowAdmin_When_callerIsAdmin`"],
            ["`INSTRUCTOR` — là instructor của exam", "Được phép", "`should_computeScore_When_allAutoGraded`"],
            ["`INSTRUCTOR` — của exam khác", "403 `'You are not the instructor of this exam'`", "`should_throwForbidden_When_instructorOfDifferentExam`"],
            ["`STUDENT`", "403 `'Forbidden'`", "`should_throwForbidden_When_callerNotAdminNorInstructor`"],
            ["Bất kỳ — attempt đã GRADED", "Ném `AttemptNotInGradedStateError` (chống re-grade)", "`should_throw_When_alreadyGraded`"],
        ],
        widths=[1.5, 2.6, 2.9],
    )
    body(
        doc,
        "Hai test case còn lại chứng minh logic tính điểm và trạng thái grading:",
    )
    add_table(
        doc,
        ["Test case", "Kịch bản", "Assert"],
        [
            [
                "`should_computeScore_When_allAutoGraded`",
                "1 câu MULTIPLE_CHOICE, autoGrade trả isCorrect=true, pointsEarned=10",
                "score=10, maxScore=10, percentageScore=100, passed=true, autoGradedCount=1, finalGrading=true",
            ],
            [
                "`should_notBeFinal_When_manualGradingPending`",
                "1 câu ESSAY, autoGrade trả requiresManual=true",
                "manualGradedCount=1, finalGrading=false (chờ instructor chấm)",
            ],
            [
                "`should_fail_When_scoreBelowPassingScore`",
                "1 câu trả sai, pointsEarned=0",
                "passed=false, score=0",
            ],
        ],
        widths=[2.2, 2.2, 2.6],
    )
    body(
        doc,
        "Lưu ý về test case `should_allowAdmin_When_callerIsAdmin`: test này cố tình chuẩn bị một "
        "attempt không có câu hỏi, nên kỳ vọng là reject với 'No questions to grade' chứ KHÔNG phải 403. "
        "Mục đích là chứng minh admin ĐÃ đi qua được bước kiểm tra phân quyền — nếu bước phân quyền sai, "
        "lỗi sẽ là 'Forbidden' chứ không phải 'No questions to grade'. Đây là kỹ thuật assert bằng thông "
        "báo lỗi để phân biệt nhánh đã đi qua.",
    )

    # ======================= FILE 2 =======================
    doc.add_page_break()
    heading(doc, "2. session-cache.service.spec.ts — Redis key, TTL và distributed lock", 1)
    kv(doc, "Production", "services/exam-suite/src/modules/exam-session/session-cache.service.ts (168 dòng)")
    kv(doc, "Spec", "services/exam-suite/src/modules/exam-session/session-cache.service.spec.ts (309 dòng)")
    kv(doc, "Số test", "21 — 7 describe theo nhóm chức năng")
    kv(doc, "Tại sao tiêu biểu", "Là nơi chứa trạng thái phiên thi trong Redis, bao gồm cơ chế distributed lock chống double-submit. Sai key là mất trạng thái thi, sai TTL là rò rỉ bộ nhớ.")

    heading(doc, "2.1 Cách mock — token injection thay vì provider token chuẩn", 2)
    body(
        doc,
        "Service dùng @Inject(REDIS_CLIENT) với REDIS_CLIENT là string constant, không phải class token. "
        "Vì vậy mock phải dùng đúng key đó.",
    )
    style_code(
        doc,
        "redis = {\n"
        "  hset: jest.fn().mockResolvedValue(1),\n"
        "  hgetall: jest.fn().mockResolvedValue({}),\n"
        "  del: jest.fn().mockResolvedValue(3),\n"
        "  get: jest.fn().mockResolvedValue(null),\n"
        "  set: jest.fn().mockResolvedValue('OK'),\n"
        "  expire: jest.fn().mockResolvedValue(1),\n"
        "  eval: jest.fn().mockResolvedValue(1),\n"
        "  quit: jest.fn().mockResolvedValue('OK'),\n"
        "};\n\n"
        "const module: TestingModule = await Test.createTestingModule({\n"
        "  providers: [\n"
        "    SessionCacheService,\n"
        "    { provide: REDIS_CLIENT, useValue: redis },   // ← đúng token\n"
        "  ],\n"
        "}).compile();",
    )

    heading(doc, "2.2 Bản đồ key Redis — hàm nào sinh key nào", 2)
    add_image(
        doc,
        flows / "02-session-cache-service.png",
        6.3,
        3.0,
        "Hình D — Bốn namespace key Redis và các operation tương ứng.",
    )
    body(
        doc,
        "Mọi key đều có prefix `ioes:exam:` theo PROJECT_RULES.md, và mọi key đều có TTL để tránh leak. "
        "Test assert CHÍNH XÁC tên key, nên nếu ai đó đổi convention mà quên sửa test, test sẽ đỏ.",
    )
    add_table(
        doc,
        ["Key", "Kiểu", "Operation", "Test case tiêu biểu"],
        [
            [
                "`ioes:exam:session:attempt:{id}`",
                "HASH (8 field)",
                "setSession / getSession / updateStatus / deleteSession",
                "`should_storeSessionState_WithHashFields`, `should_applyTtl_When_storingSession`",
            ],
            [
                "`ioes:exam:timer:attempt:{id}`",
                "STRING",
                "setDeadline / getDeadline",
                "`should_setDeadline_WithTtl`, `should_returnNull_When_keyMissing`",
            ],
            [
                "`ioes:exam:ws:attempt:{id}:student`",
                "STRING",
                "setStudentWsSession / getStudentWsSession",
                "`should_setStudentWsSession_WithTtl`",
            ],
            [
                "`ioes:exam:lock:attempt:{id}:submit`",
                "STRING",
                "acquireSubmitLock / releaseSubmitLock",
                "`should_useNxFlag_When_acquiringLock`, `should_releaseLockAtomically_When_tokenMatches`",
            ],
        ],
        widths=[1.9, 0.8, 1.9, 2.4],
    )

    heading(doc, "2.3 Ba hành vi dễ sai — và test đã bắt được", 2)

    heading(doc, "a) Chuyển đổi kiểu string ↔ typed", 3)
    body(
        doc,
        "Redis chỉ lưu string. Service phải encode boolean thành '1'/'0', số thành chuỗi, và ngược lại "
        "khi đọc. Cặp test chứng minh cả hai chiều:",
    )
    style_code(
        doc,
        "// Ghi — boolean → '1'/'0', number → string\n"
        "expect(redis.hset).toHaveBeenCalledWith(\n"
        "  'ioes:exam:session:attempt:attempt-1',\n"
        "  expect.objectContaining({\n"
        "    deadlineEpochMs: '1700000000000',\n"
        "    screenRecordEnabled: '1',\n"
        "    proctoringRequired: '0',\n"
        "  }),\n"
        ");\n\n"
        "// Đọc — string → typed\n"
        "expect(result).toEqual({\n"
        "  deadlineEpochMs: 1700000000000,       // number\n"
        "  screenRecordEnabled: true,           // boolean\n"
        "  proctoringRequired: false,\n"
        "  wsSessionId: 'ws-42',\n"
        "});",
    )
    body(
        doc,
        "Test `should_returnUndefinedWsSessionId_When_emptyInRedis` kiểm tra edge case: Redis trả về chuỗi "
        "rỗng cho wsSessionId, service phải trả undefined chứ không phải chuỗi rỗng — vì downstream dùng "
        "falsy check, '' và undefined đều falsy nhưng khác nhau khi so sánh.",
    )

    heading(doc, "b) TTL phải được set cho MỌI key", 3)
    body(
        doc,
        "Đây là quy tắc chống rò rỉ bộ nhớ Redis. Test assert riêng cho từng loại key:",
    )
    style_code(
        doc,
        "// session\n"
        "expect(redis.expire).toHaveBeenCalledWith(\n"
        "  'ioes:exam:session:attempt:attempt-1', 1800);\n\n"
        "// timer\n"
        "expect(redis.set).toHaveBeenCalledWith(\n"
        "  'ioes:exam:timer:attempt:attempt-1', '1700000000000', 'EX', 3600);\n\n"
        "// ws\n"
        "expect(redis.set).toHaveBeenCalledWith(\n"
        "  'ioes:exam:ws:attempt:attempt-1:student', 'ws-42', 'EX', 600);",
    )

    heading(doc, "c) Distributed lock — 3 test bắt được 3 lỗi nghiêm trọng", 3)
    body(
        doc,
        "Lock chống double-submit là cơ chế nhạy cảm nhất. Ba test này bảo vệ ba thuộc tính khác nhau:",
    )
    add_table(
        doc,
        ["Test case", "Bảo vệ điều gì", "Nếu thiếu test này"],
        [
            [
                "`should_useNxFlag_When_acquiringLock`",
                "Cờ NX — không ghi đè lock đang giữ",
                "2 request cùng lúc đều ghi được lock → cả 2 cùng nộp bài",
            ],
            [
                "`should_useDefaultTtl_When_notProvided`",
                "TTL mặc định 30 giây — tự giải phóng khi process chết",
                "Lock kẹt vĩnh viễn nếu pod crash giữa chừng → học sinh không nộp được bài",
            ],
            [
                "`should_releaseLockAtomically_When_tokenMatches`",
                "Lua script so khớp token rồi mới xoá, chạy atomic",
                "Xoá nhầm lock của request khác → 2 request cùng giữ lock",
            ],
        ],
        widths=[2.2, 2.4, 2.4],
    )
    style_code(
        doc,
        "expect(redis.eval).toHaveBeenCalledWith(\n"
        "  expect.stringContaining('redis.call(\"get\", KEYS[1])'),\n"
        "  1,                                              // numkeys\n"
        "  'ioes:exam:lock:attempt:attempt-1:submit',\n"
        "  'token-1',                                      // ARGV[1] = token\n"
        ");",
    )
    body(
        doc,
        "Test assert CÓ chứa chuỗi Lua cụ thể — đảm bảo release vẫn là script so-sánh-token chứ không bị "
        "đổi thành GET rồi DEL hai lệnh riêng (mất tính nguyên tử, có race condition).",
    )

    heading(doc, "2.4 Bảng đầy đủ 21 test case", 2)
    add_table(
        doc,
        ["Nhóm", "Test case", "Kiểm chứng"],
        [
            ["setSession", "`should_storeSessionState_WithHashFields`", "Đủ 8 field, đúng tên key, boolean đã encode"],
            ["setSession", "`should_applyTtl_When_storingSession`", "expire() với đúng TTL truyền vào"],
            ["setSession", "`should_storeWsSessionId_When_provided`", "wsSessionId được ghi khi có"],
            ["getSession", "`should_returnNull_When_noSessionStored`", "hgetall rỗng → null"],
            ["getSession", "`should_mapHashToSessionState_When_sessionExists`", "map đầy đủ string → typed"],
            ["getSession", "`should_returnUndefinedWsSessionId_When_emptyInRedis`", "chuỗi rỗng → undefined"],
            ["updateStatus", "`should_updateOnlyStatusField`", "hset đúng 1 field status"],
            ["deleteSession", "`should_deleteSessionTimerAndWsKeys`", "del 3 key cùng lúc (session, timer, ws)"],
            ["deadline", "`should_setDeadline_WithTtl`", "SET với cờ EX"],
            ["deadline", "`should_returnDeadline_When_keyExists`", "GET → number"],
            ["deadline", "`should_returnNull_When_keyMissing`", "GET null → null"],
            ["WS", "`should_setStudentWsSession_WithTtl`", "SET ws key với EX"],
            ["WS", "`should_returnWsSessionId_When_keyExists`", "GET → string"],
            ["WS", "`should_returnNull_When_wsKeyMissing`", "GET null → null"],
            ["lock", "`should_returnTrue_When_lockAcquired`", "set trả 'OK' → true"],
            ["lock", "`should_returnFalse_When_lockAlreadyHeld`", "set trả null → false"],
            ["lock", "`should_useNxFlag_When_acquiringLock`", "có cờ NX"],
            ["lock", "`should_useDefaultTtl_When_notProvided`", "TTL mặc định 30"],
            ["lock", "`should_releaseLockAtomically_When_tokenMatches`", "eval Lua so khớp token"],
            ["destroy", "`should_quitRedis_When_destroyed`", "quit() được gọi"],
            ["destroy", "`should_notThrow_When_quitFails`", "lỗi quit KHÔNG làm nổi onModuleDestroy"],
        ],
        widths=[1.0, 2.9, 3.1],
    )
    body(
        doc,
        "Test `should_notThrow_When_quitFails` đặc biệt quan trọng trong production: nếu Redis đã chết mà "
        "quy trình shutdown vẫn ném lỗi, container sẽ không tắt được và bị SIGKILL. Test chứng minh lỗi "
        "bị nuốt và chỉ log warn.",
        color=MUTED,
        size=10,
    )

    # ======================= FILE 3 =======================
    doc.add_page_break()
    heading(doc, "3. question-owner.guard.spec.ts — kiểm soát quyền sở hữu", 1)
    kv(doc, "Production", "services/exam-suite/src/modules/question-bank/guards/question-owner.guard.ts (71 dòng)")
    kv(doc, "Spec", "services/exam-suite/src/modules/question-bank/guards/question-owner.guard.spec.ts (141 dòng)")
    kv(doc, "Số test", "9 — bảo vệ 5 nhánh quyết định trong canActivate()")
    kv(doc, "Tại sao tiêu biểu", "Đây là tầng bảo mật. Một lỗi ở đây là lộ dữ liệu câu hỏi của giảng viên khác.")

    heading(doc, "3.1 Cách mock — Repository token của TypeORM", 2)
    style_code(
        doc,
        "const module: TestingModule = await Test.createTestingModule({\n"
        "  providers: [\n"
        "    QuestionOwnerGuard,\n"
        "    { provide: getRepositoryToken(Question), useValue: repoMock },\n"
        "  ],\n"
        "}).compile();",
    )
    body(
        doc,
        "Khác với submission.service, guard này dùng @InjectRepository nên phải mock bằng "
        "getRepositoryToken(Question) — helper sinh token chuẩn của @nestjs/typeorm.",
    )

    heading(doc, "3.2 Dựng ExecutionContext giả", 2)
    body(
        doc,
        "Guard chỉ cần context cho một thao tác: lấy request. Vì vậy context được dựng tối giản, chỉ mô "
        "phỏng đúng phần guard dùng — không mock thừa.",
    )
    style_code(
        doc,
        "function createContext(req: any): ExecutionContext {\n"
        "  return {\n"
        "    switchToHttp: () => ({ getRequest: () => req }),\n"
        "    getHandler: () => jest.fn(),\n"
        "    getClass: () => class {},\n"
        "  } as any;\n"
        "}",
    )
    body(
        doc,
        "Người đọc có thể thấy ngay request được dựng thế nào từ test: "
        "{ user: { sub, role }, params: { id } }.",
    )

    heading(doc, "3.3 Luồng quyết định và 9 test tương ứng", 2)
    add_image(
        doc,
        flows / "03-question-owner-guard.png",
        6.2,
        3.2,
        "Hình E — Luồng quyết định của QuestionOwnerGuard.canActivate() và nhánh tương ứng.",
    )
    add_table(
        doc,
        ["Nhánh trong code", "Test case", "Kỳ vọng"],
        [
            [
                "`if (!user) throw ForbiddenException`",
                "`should_throw_When_userNotAuthenticated`\n`should_throw_When_userNotAuthenticated_With_NotAuthenticatedMessage`",
                "Ném `ForbiddenException` với message 'User not authenticated'",
            ],
            [
                "`if (user.role === 'ADMIN') return true`",
                "`should_allow_When_adminBypassesOwnershipCheck`",
                "true, và `repo.findOne` KHÔNG được gọi (bypass hoàn toàn, không tốn query)",
            ],
            [
                "`if (!questionId) return false`",
                "`should_returnFalse_When_idParamMissing`",
                "false (không throw), `repo.findOne` không được gọi",
            ],
            [
                "`if (!question) throw 'Question not found'`",
                "`should_throw_When_questionNotFound`",
                "Ném lỗi với message 'Question not found'",
            ],
            [
                "`if (question.createdBy !== user.sub) throw`",
                "`should_throw_When_userDoesNotOwnTheQuestion`",
                "Ném lỗi 'You do not own this question'",
            ],
            [
                "`return true`",
                "`should_allow_When_userOwnsTheQuestion`",
                "true",
            ],
            [
                "—",
                "`should_queryWithIdAndCreatedBySelect_When_checkingOwnership`",
                "Query CHỈ lấy `select: ['id','createdBy']` — không select cột nhạy cảm khác",
            ],
            [
                "—",
                "`should_allow_When_superAdminOwnsTheQuestion`",
                "SUPER_ADMIN sở hữu câu hỏi → true (bổ sung case role khác ADMIN)",
            ],
        ],
        widths=[1.9, 2.4, 2.7],
    )

    heading(doc, "3.4 Chi tiết đáng chú ý", 2)
    body(
        doc,
        "Test `should_queryWithIdAndCreatedBySelect_When_checkingOwnership` là test chống lỗi rò rỉ dữ liệu: "
        "nếu sau này ai đó đổi thành `select: ['*']` hoặc bỏ select, test sẽ đỏ — buộc phải giữ "
        "nguyên tắc chỉ lấy đúng 2 field cần thiết.",
    )
    style_code(
        doc,
        "expect(repo.findOne).toHaveBeenCalledWith({\n"
        "  where: { id: 'question-1' },\n"
        "  select: ['id', 'createdBy'],\n"
        "});",
    )
    body(
        doc,
        "Hai test bảo vệ cùng một nhánh nhưng ở hai mức khác nhau: một test chỉ assert exception type "
        "(ForbiddenException), một test assert cả message. Cách này giúp khi message bị đổi vì lý do "
        "UX, test type vẫn xanh còn test message đỏ — báo đúng nguyên nhân.",
    )

    # ======================= FILE 4 =======================
    doc.add_page_break()
    heading(doc, "4. dgraph-enum.mapper.spec.ts — mapping enum Postgres → Dgraph", 1)
    kv(doc, "Production", "services/exam-suite/src/modules/question-bank/dgraph-enum.mapper.ts (62 dòng)")
    kv(doc, "Spec", "services/exam-suite/src/modules/question-bank/dgraph-enum.mapper.spec.ts (86 dòng)")
    kv(doc, "Số test", "14 — 7 cho QuestionType, 7 cho Difficulty")
    kv(doc, "Tại sao tiêu biểu", "File test thuần hành — không mock gì, không DI. Chứng minh 2 hình thức test: test hàm thuần và test hàm có side-effect.")

    heading(doc, "4.1 Vì sao file này tồn tại — vấn đề gốc", 2)
    body(
        doc,
        "PostgreSQL lưu enum lowercase, còn Dgraph GraphQL schema khai báo enum UPPERCASE. Gửi lowercase "
        "sang Dgraph sẽ bị reject với lỗi kiểu:",
    )
    style_code(doc, 'Expected type Difficulty!, found "medium". Did you mean the enum value MEDIUM?')
    body(
        doc,
        "File mapper là ranh giới normalize giữa hai hệ thống. Test của nó phải chứng minh 4 điều: map "
        "đúng toàn bộ enum, chấp nhận input lowercase, từ chối input không hợp lệ, và không bao giờ trả về "
        "lowercase.",
    )

    heading(doc, "4.2 Luồng xử lý", 2)
    add_image(
        doc,
        flows / "04-dgraph-enum-mapper.png",
        6.3,
        2.3,
        "Hình F — Luồng normalize enum: guard rỗng → tra bảng map → trả uppercase hoặc undefined.",
    )
    style_code(
        doc,
        "export function toDgraphQuestionType(\n"
        "  value: QuestionType | string | undefined | null,\n"
        "): string | undefined {\n"
        "  if (value === undefined || value === null || value === '') {\n"
        "    return undefined;\n"
        "  }\n"
        "  return QUESTION_TYPE_MAP[value];\n"
        "}",
    )

    heading(doc, "4.3 Bảng 14 test case", 2)
    add_table(
        doc,
        ["#", "Test case", "Kiểm chứng"],
        [
            ["1", "`should_mapAllQuestionTypes_When_enumValues`", "6 giá trị QuestionType → đúng 6 chuỗi UPPERCASE"],
            ["2", "`should_returnUppercase_When_lowercaseInput`", "nhận 'multiple_choice' → 'MULTIPLE_CHOICE'"],
            ["3", "`should_returnUndefined_When_valueIsUndefined`", "undefined → undefined"],
            ["4", "`should_returnUndefined_When_valueIsNull`", "null → undefined"],
            ["5", "`should_returnUndefined_When_valueIsEmptyString`", "'' → undefined"],
            ["6", "`should_returnUndefined_When_valueIsNotInEnum`", "'UNKNOWN_TYPE' → undefined"],
            ["7", "`should_notReturnLowercase_When_enumValueUsed`", "kết quả ≠ giá trị enum gốc (chống trả về lowercase)"],
            ["8", "`should_mapAllDifficulties_When_enumValues`", "5 giá trị Difficulty → UPPERCASE"],
            ["9", "`should_returnUppercase_When_lowercaseInput`", "'very_easy' → 'VERY_EASY'"],
            ["10", "`should_returnUndefined_When_valueIsUndefined`", "undefined → undefined"],
            ["11", "`should_returnUndefined_When_valueIsNull`", "null → undefined"],
            ["12", "`should_returnUndefined_When_valueIsEmptyString`", "'' → undefined"],
            ["13", "`should_returnUndefined_When_valueIsNotInEnum`", "'IMPOSSIBLE' → undefined"],
            ["14", "`should_notReturnLowercase_When_enumValueUsed`", "kết quả ≠ enum gốc"],
        ],
        widths=[0.3, 3.0, 3.4],
    )
    body(
        doc,
        "Test 7 và 14 dùng thủ thuật assert phủ định: thay vì hardcode lại từng giá trị mong đợi, chúng "
        "chỉ assert rằng kết quả KHÁC giá trị enum gốc (vốn là lowercase). Cùng với test 1 và 8 hardcode "
        "đầy đủ, hai lớp assert này bổ trợ nhau — test 1 bắt sai giá trị cụ thể, test 7 bắt lỗi hệ thống "
        "“quên normalize”.",
    )

    heading(doc, "4.4 Bài học rút ra từ file này", 2)
    body(
        doc,
        "Test của hàm thuần không cần mock gì cả — không DI, không TestingModule, chỉ cần import và gọi. "
        "Đây là dạng test rẻ nhất và nhanh nhất, nên khi có một logic mapping/normalize nhỏ, nên tách ra "
        "thành hàm thuần thay vì để lẫn trong service lớn. Đây cũng chính là lý do file mapper tồn tại "
        "riêng thay vì inline vào DgraphSyncConsumer.",
    )

    # ======================= FILE 5 =======================
    doc.add_page_break()
    heading(doc, "5. exam.controller.spec.ts — routing & phân quyền ở tầng controller", 1)
    kv(doc, "Production", "services/exam-suite/src/modules/exam/exam.controller.ts (158 dòng)")
    kv(doc, "Spec", "services/exam-suite/src/modules/exam/exam.controller.spec.ts (170 dòng)")
    kv(doc, "Số test", "13 — ExamController (9) + AttemptController (4)")
    kv(doc, "Tại sao tiêu biểu", "Chứng minh dạng test thứ ba: test controller — kiểm tra việc truyền tham số và vai trò, không kiểm tra business logic.")

    heading(doc, "5.1 Ranh giới trách nhiệm của controller test", 2)
    body(
        doc,
        "Controller chỉ làm 3 việc: nhận request, truyền tham số xuống service, trả kết quả. Test vì vậy "
        "không kiểm tra logic chấm điểm hay truy vấn DB — chỉ kiểm tra service ĐÃ ĐƯỢC GỌI ĐÚNG, với "
        "ĐÚNG thứ tự tham số và ĐÚNG role.",
    )

    heading(doc, "5.2 Luồng ExamController", 2)
    add_image(
        doc,
        flows / "05a-exam-controller.png",
        6.3,
        2.0,
        "Hình G — 7 endpoint của ExamController và việc truyền tham số xuống ExamService.",
    )
    add_table(
        doc,
        ["Endpoint", "Service được gọi", "Test case"],
        [
            ["`list(user)`", "`list(userId, role)`", "`should_delegateToService_When_listingExams`"],
            ["`adminOverview()`", "`adminOverview()`", "`should_delegateToService_When_adminOverviewRequested`"],
            ["`adminStats()`", "`adminStats()`", "`should_delegateToService_When_adminStatsRequested`"],
            ["`gradingQueue(user, limit)`", "`gradingQueue(role, userId, limit)`", "`should_passRoleAndUserId_When_gradingQueueRequested`"],
            ["`gradingStats(user)`", "`gradingStats(role, userId)`", "`should_passRoleAndUserId_When_gradingStatsRequested`"],
            ["`getById(id)`", "`getById(id)`", "`should_delegateToService_When_gettingExamById`"],
            ["`start(id, user)`", "`startExam(id, userId, correlationId?)`", "`should_passUserId_When_startingExam`"],
            ["—", "correlationId được truyền tiếp", "`should_passCorrelationId_When_available`"],
            ["—", "kết quả service được trả nguyên vẹn", "`should_returnServiceResult_When_startingExam`"],
        ],
        widths=[1.6, 2.3, 2.8],
    )

    heading(doc, "5.3 Hai chi tiết dễ bỏ sót", 2)
    body(
        doc,
        "Thứ tự tham số: test assert `toHaveBeenCalledWith('INSTRUCTOR', 'inst-1', 25)` — role ĐỨNG ĐẦU, "
        "userId thứ hai. Nếu controller đảo thứ tự mà service vẫn nhận đúng giá trị (vì đều là string), "
        "test sẽ bắt được. Đây là lý do assert bằng toHaveBeenCalledWith thay vì chỉ kiểm tra "
        "toHaveBeenCalled.",
    )
    style_code(
        doc,
        "expect(examService.gradingQueue).toHaveBeenCalledWith(\n"
        "  'INSTRUCTOR',\n"
        "  'inst-1',\n"
        "  25,\n"
        ");",
    )
    body(
        doc,
        "Correlation ID: khi request có correlationId (trace ID), controller phải truyền xuống service để "
        "event publish giữ được đúng trace. Test dựng một user khác hẳn để kiểm tra đúng nhánh này.",
    )
    style_code(
        doc,
        "const userWithTrace = {\n"
        "  userId: 'student-1',\n"
        "  role: 'STUDENT',\n"
        "  correlationId: 'trace-abc',\n"
        "} as any;\n\n"
        "await controller.start('exam-1', userWithTrace);\n\n"
        "expect(examService.startExam).toHaveBeenCalledWith(\n"
        "  'exam-1', 'student-1', 'trace-abc');",
    )

    heading(doc, "5.4 Luồng AttemptController", 2)
    add_image(
        doc,
        flows / "05b-attempt-controller.png",
        6.2,
        2.1,
        "Hình H — 3 endpoint của AttemptController — luôn chỉ truyền userId của chính người gọi.",
    )
    add_table(
        doc,
        ["Endpoint", "Service được gọi", "Test case"],
        [
            ["`list(user)`", "`listAttemptsByUser(userId)`", "`should_listOwnAttempts_When_userIsStudent`\n`should_listOwnAttempts_When_userIsInstructor`"],
            ["`getById(id, user)`", "`getAttemptForUser(id, userId, role)`", "`should_passRole_When_gettingAttemptDetail`"],
            ["`cancel(id, user)`", "`cancelAttempt(id, userId)`", "`should_passUserId_When_cancellingAttempt`"],
        ],
        widths=[1.4, 2.2, 3.1],
    )
    body(
        doc,
        "Hai test `should_listOwnAttempts_When_userIsStudent` và `..._When_userIsInstructor` cố tình dùng "
        "hai role khác nhau để chứng minh controller luôn truyền userId của CHÍNH người gọi, không dùng "
        "userId nào hardcode — đây là ranh giới chống IDOR.",
    )

    # ======================= TỔNG KẾT =======================
    doc.add_page_break()
    heading(doc, "6. Tổng kết — 4 dạng test và ranh giới của từng dạng", 1)
    add_table(
        doc,
        ["Dạng test", "File tiêu biểu", "Test", "Có mock?", "Bắt được lỗi gì"],
        [
            [
                "Hàm thuần (pure function)",
                "`dgraph-enum.mapper.spec.ts`",
                "14",
                "Không",
                "Sai giá trị mapping, quên normalize, trả undefined khi lẽ ra có giá trị",
            ],
            [
                "Guard / policy",
                "`question-owner.guard.spec.ts`",
                "9",
                "Repository",
                "Bypass quyền, thiếu kiểm tra owner, query lộ cột nhạy cảm",
            ],
            [
                "Service orchestration",
                "`submission.service.spec.ts`",
                "20",
                "DataSource, EntityManager, Repository, GradingService, EventsPublisher",
                "Sai luồng nghiệp vụ, thiếu check phân quyền, tính điểm sai, quên phát event",
            ],
            [
                "Service hạ tầng (Redis)",
                "`session-cache.service.spec.ts`",
                "21",
                "Redis client",
                "Sai key, thiếu TTL, thiếu cờ NX, release lock không atomic",
            ],
            [
                "Controller routing",
                "`exam.controller.spec.ts`",
                "13",
                "Service",
                "Sai thứ tự tham số, mất role, mất correlationId, lộ IDOR",
            ],
        ],
        widths=[1.5, 1.9, 0.5, 1.5, 2.2],
    )

    heading(doc, "6.1 Những gì unit test KHÔNG bắt được", 2)
    body(
        doc,
        "Vì mọi tầng I/O đều bị mock, các lỗi sau chỉ lộ ra khi chạy integration test với hệ thống thật:",
    )
    add_table(
        doc,
        ["Loại lỗi", "Ví dụ cụ thể trong repo", "Cần gì để bắt"],
        [
            [
                "SQL sai cột",
                "`attempt.repository.ts` dùng cột `a.exam_id` trong khi entity map là `examId` — unit test mock không thấy",
                "Integration test với Testcontainers PostgreSQL",
            ],
            [
                "Câu SQL sai cú pháp",
                "`FILTER (WHERE ...)` trong raw query",
                "Integration test + DB thật",
            ],
            [
                "Redis script sai",
                "Lua release lock chạy trên Redis thật",
                "Integration test với Redis container",
            ],
            [
                "GraphQL payload sai",
                "Dgraph từ chối enum lowercase, hoặc thiếu field theo schema v25",
                "Integration test với Dgraph container",
            ],
            [
                "Kafka contract lệch",
                "Event payload không khớp consumer",
                "Contract test (Pact) hoặc test với Kafka broker thật",
            ],
            [
                "Race condition",
                "2 request submit đồng thời — chỉ xảy ra với DB thật có transaction thật",
                "Integration test + test chạy song song",
            ],
        ],
        widths=[1.4, 3.2, 1.9],
    )

    heading(doc, "6.2 Khoảng trống coverage còn lại (đã đánh giá)", 2)
    add_table(
        doc,
        ["Mức", "Hạng mục", "Vấn đề"],
        [
            [
                "🔴 Cao",
                "`exam/repositories/attempt.repository.ts` (349 dòng raw SQL)",
                "Chưa có integration test — rủi ro lỗi cột SQL không được phát hiện",
            ],
            [
                "🔴 Cao",
                "`question-bank/upload.controller.ts` (259 dòng), `question-bank.controller.ts` (224 dòng)",
                "Chưa có test controller nào cho 2 file này",
            ],
            [
                "🔴 Cao",
                "`content-service/MinioBucketInitializer.java`",
                "Chưa có test JUnit; try/catch nuốt lỗi khiến app boot được nhưng upload sẽ fail sau",
            ],
            [
                "🟡 TB",
                "`frame-processor.service.ts`",
                "Khai báo `MULTIPLE_FACES`/`NO_FACE`/`OFF_SCREEN` nhưng không nơi nào xử lý — dữ liệu từ ai-suite bị bỏ qua",
            ],
            [
                "🟡 TB",
                "`blockchain-suite/certificate.service.ts`",
                "Đang là stub — 6 test chỉ chứng minh shape, chưa chứng minh luồng on-chain thật",
            ],
            [
                "🟡 TB",
                "`libs/common-node` — kafka.producer / kafka.consumer",
                "Test dựa trên mock, chưa verify contract với broker thật",
            ],
        ],
        widths=[0.6, 2.4, 3.5],
    )

    heading(doc, "6.3 Cách tái lập các test trong tài liệu này", 2)
    style_code(
        doc,
        "cd services/exam-suite\n\n"
        "# Chạy từng file tiêu biểu\n"
        "npx jest src/modules/submission/submission.service.spec.ts --verbose\n"
        "npx jest src/modules/exam-session/session-cache.service.spec.ts --verbose\n"
        "npx jest src/modules/question-bank/guards/question-owner.guard.spec.ts --verbose\n"
        "npx jest src/modules/question-bank/dgraph-enum.mapper.spec.ts --verbose\n"
        "npx jest src/modules/exam/exam.controller.spec.ts --verbose\n\n"
        "# Chạy toàn bộ + sinh lại ảnh báo cáo\n"
        "scripts/run-unit-tests.sh\n\n"
        "# Sinh lại diagram luồng test\n"
        "python3 scripts/render-test-flow-diagrams.py",
    )

    heading(doc, "6.4 Quy ước đặt tên file artifact", 2)
    body(
        doc,
        "Diagram luồng test được sinh tự động bằng Graphviz từ file scripts/render-test-flow-diagrams.py. "
        "Nếu sửa code hoặc test, chạy lại script để cập nhật diagram.",
    )
    add_table(
        doc,
        ["File diagram", "Nội dung"],
        [
            ["`flows/01a-submit-flow.png`", "Luồng submit() — 10 test case"],
            ["`flows/01b-grade-flow.png`", "Luồng gradeAttempt() — 10 test case"],
            ["`flows/02-session-cache-service.png`", "Bản đồ key Redis + operation"],
            ["`flows/03-question-owner-guard.png`", "Luồng quyết định của ownership guard"],
            ["`flows/04-dgraph-enum-mapper.png`", "Luồng normalize enum Postgres → Dgraph"],
            ["`flows/05a-exam-controller.png`", "Routing của ExamController"],
            ["`flows/05b-attempt-controller.png`", "Routing của AttemptController"],
            ["`flows/06-mock-strategy.png`", "Ranh giới code thật vs I/O bị mock"],
        ],
        widths=[2.6, 3.9],
    )

    out_path = out_dir / "2026-11-11-unit-test-deepdive.docx"
    doc.save(str(out_path))
    print(f"Đã tạo: {out_path}")


if __name__ == "__main__":
    out_dir = (
        Path(sys.argv[1])
        if len(sys.argv) > 1
        else Path("docs/03-development/testing-reports")
    )
    build(out_dir)
