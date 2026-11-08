# 🔁 AI Spec-Driven Workflow — IOES

> **Áp dụng cho:** AI agent (Cursor, Claude Code, Copilot) + developer dùng agent
> **Version:** 1.0
> **Ngày:** 08/11/2026
> **Owner:** Tech Lead

Tài liệu này là phần "hướng dẫn chi tiết" cho hai rule bắt buộc:

- `.cursor/rules/09-spec-driven-workflow.mdc` — chọn stage, gate, traceability
- `.cursor/rules/10-ai-agent-discipline.mdc` — đọc trước, verify bằng lệnh thật

---

## 1. Vì sao cần

Repo này có **10 backend service + 1 frontend**, mỗi service một DB riêng, giao
tiếp qua Gateway/Kafka. Agent đọc sai 1 file là ra code sai kiến trúc — mà
code sai kiến trúc thì tiêu tốn nhiều hơn nhiều so với việc viết spec trước.

Ba sự cố đã xảy ra trong repo, đều là loại agent có thể tránh được nếu có
workflow:

| Sự cố                                                            | Nguồn                                                                          | Bài học                                                 |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------- |
| Gateway + auth-service dùng 2 JWT secret khác nhau → 401 toàn bộ | `ADR-008`                                                                      | Config phải verify bằng lệnh thật, không "tin là giống" |
| `mvn package` không `clean` → jar giữ `application.yml` cũ       | `docs/03-development/plans/2026-08-31-wave2-small-wins.md` Task 2 Step 3       | Verify phải là build sạch                               |
| `ExamService.list()` trả `[]` cho student kèm TODO chưa làm      | `docs/03-development/specs/2026-08-30-web-exam-profile-real-backend-design.md` | Phải đọc ghi chú trong code, không chỉ đọc signature    |

---

## 2. Bản đồ stage

```
       ┌──────────┐
       │  INTENT  │  Vấn đề, stakeholder, outcome, phạm vi
       └────┬─────┘
            │  (M/L/XL)
       ┌────▼─────┐
       │   SPEC   │  FR/NFR, contract, event schema, edge case
       └────┬─────┘
            │  (M/L/XL)
       ┌────▼─────┐
       │   PLAN   │  Task theo lát cắt nhỏ, mỗi task 1 hành vi kiểm thử được
       └────┬─────┘
            │
       ┌────▼─────────┐
       │  IMPLEMENT   │  TDD: test đỏ → code tối thiểu → refactor
       └────┬─────────┘
            │
       ┌────▼─────┐
       │  VERIFY  │  Lint + type-check + test + build, output thật
       └──────────┘
```

**Sizing** (xem `09-spec-driven-workflow.mdc` STEP 1):

| Quy mô | Ví dụ ở repo này                                                 | Stage             |
| ------ | ---------------------------------------------------------------- | ----------------- |
| **S**  | Đổi 1 label, sửa 1 câu message i18n                              | IMPLEMENT         |
| **M**  | Thêm `GET /notifications/user/{userId}` + filter JWT (1 service) | PLAN              |
| **L**  | Nối `/student/exams` thật (exam-suite + web + seed + test)       | SPEC + PLAN       |
| **XL** | Thêm service mới, đổi event contract toàn hệ thống               | SPEC + PLAN + ADR |

> Nghi ngờ thì lên 1 bậc. Task L mà làm như task S là nguyên nhân phổ biến nhất
> của PR > 800 dòng — vốn đã là red flag trong `code-review-checklist.md`.

---

## 3. Vị trí artifact

Repo dùng **file phẳng** trong `docs/03-development/` (đúng `PROJECT_STRUCTURE.md`):

```
docs/03-development/
├── specs/    <date>-<slug>-intent.md, <date>-<slug>-spec.md
├── plans/    <date>-<slug>.md
└── research/ <date>-<slug>.md
```

Ví dụ thực tế đang có: `specs/2026-08-30-web-exam-profile-real-backend-design.md`,
`plans/2026-08-31-wave2-small-wins.md`, `research/2026-08-31-backend-endpoint-inventory.md`.

Không tạo thư mục con mới trong `specs/`.

---

## 4. Template — `intent.md`

```markdown
# Intent: <tên thay đổi>

**Ngày:** YYYY-MM-DD | **Người đề xuất:** | **Trạng thái:** draft | **Jira:** PROJ-xxx

## Vấn đề

Vấn đề nghiệp vụ gốc, viết bằng lời người đề xuất. Không viết giải pháp ở đây.

## Ai bị ảnh hưởng

| Vai trò | Nỗi khó hiện tại | Tần suất |
| ------- | ---------------- | -------- |

## Kết quả mong đợi (outcome)

Đo được bằng gì. Ví dụ: "Thời gian xử lý bài thi giảm từ 12s xuống < 4s (p95)".

## Phạm vi

- **Trong phạm vi:** ...
- **Ngoài phạm vi:** ... (ghi rõ lý do)

## Service bị chạm

| Service | Vì sao | Rủi ro |
| ------- | ------ | ------ |

## Ràng buộc

- Quy tắc `PROJECT_RULES.md` liên quan
- Deadline / văn bản pháp lý / thứ không được đổi

## Open questions

- [TBD] Câu hỏi cần stakeholder trả lời
```

---

## 5. Template — `spec.md`

````markdown
# Spec: <tên thay đổi>

**Ngày:** YYYY-MM-DD | **Version:** 1.0 | **Trạng thái:** draft
**Tham chiếu:** intent.md, BA_DOCUMENT.md#<mục>

## 1. Tóm tắt

## 2. Bối cảnh hiện tại

Mỗi khẳng định kèm `path/to/file.ext:line`. Ví dụ:
"`ExamService.list()` chỉ truy vấn khi role là INSTRUCTOR
(`services/exam-suite/src/modules/exam/exam.service.ts:57`)."

## 3. Functional Requirements

| ID     | Requirement | Ưu tiên | Acceptance Criteria | Nguồn  |
| ------ | ----------- | ------- | ------------------- | ------ |
| FR-001 | ...         | Must    | Given/When/Then     | BR-012 |

## 4. Non-Functional Requirements

| ID      | Hạng mục  | Yêu cầu     | Đo bằng     |
| ------- | --------- | ----------- | ----------- |
| NFR-001 | Hiệu năng | p95 < 200ms | k6 / JMeter |

## 5. Contract

### 5.1 REST

| Method | Path     | Auth          | Request | Response       | Lỗi         |
| ------ | -------- | ------------- | ------- | -------------- | ----------- |
| GET    | /api/... | Bearer + RBAC | -       | ApiResponse<T> | 401/403/404 |

### 5.2 Event (nếu có)

```json
{
  "eventId": "uuid-v7",
  "eventType": "ExamGraded",
  "eventVersion": "1.0",
  "occurredAt": "2026-08-12T10:00:00Z",
  "aggregateId": "exam-123",
  "aggregateType": "Exam",
  "correlationId": "trace-id-xxx",
  "source": "exam-suite",
  "payload": {}
}
```
````

Tên event dạng quá khứ. Nếu là consumer cần idempotency → theo
`ADR-004` (atomic claim + transactional outbox), nêu rõ ở đây.

## 6. Luồng chính & edge case

- Luồng happy path
- Edge: token hết hạn, resource không thuộc user, DB rỗng, request trùng

## 7. Phân công theo service

| Service | Thay đổi | File dự kiến |
| ------- | -------- | ------------ |

## 8. Ảnh hưởng dữ liệu

Migration `V{n}__{name}.sql` — chỉ thêm file mới, KHÔNG sửa file đã chạy.

## 9. Rủi ro

| ID  | Rủi ro | Khả năng | Tác động | Giảm thiểu |
| --- | ------ | -------- | -------- | ---------- |

## 10. Ngoài phạm vi

## 11. Open questions

````

---

## 6. Template — `plan.md`

```markdown
# Plan: <tên>

**Ngày:** YYYY-MM-DD | **Spec:** docs/03-development/specs/<date>-<slug>-spec.md
**Ràng buộc:** mỗi task = 1 hành vi kiểm thử được; mỗi task 1 PR nếu vượt 400 dòng.

## Bối cảnh kiến trúc
Stack liên quan, quyết định đã chốt, thứ KHÔNG làm.

## Baseline đã biết
Lỗi có sẵn phải phân biệt với lỗi mới. Ví dụ:
- `pnpm type-check` ở `apps/web`: 17 lỗi pre-existing ở 5 file
- `exam.service.spec.ts`: 1 failure pre-existing

## Task 1 — <tên>
**Files:** Modify `path/a.ts`, Create `path/b.ts`
**Test:** `path/b.test.ts` → `should_X_When_Y`
**Requirement:** FR-001
**Verify:** `<lệnh cụ thể>`

- [ ] Bước 1 (Red): viết test fail
- [ ] Bước 2 (Green): code tối thiểu cho pass
- [ ] Bước 3 (Refactor): giữ test xanh
- [ ] Bước 4: chạy verify, dán output

## Task 2 — ...
````

---

## 7. Quy tắc bắt buộc khi implement

### 6.1 TDD

```
🔴 RED     viết test mô tả hành vi, chạy → FAIL (đúng lý do)
🟢 GREEN  code tối thiểu cho pass
🔵 REFACTOR dọn code, giữ test xanh
```

Đỏ vì lý do sai (typo, import hỏng) = test chưa đúng, phải sửa test trước.

### 6.2 Trước khi sửa 1 file

1. Đọc file.
2. Đọc 2–3 file anh em cùng loại để lấy convention.
3. Kiểm tra dependency có thật trong `package.json` / `pom.xml` /
   `requirements.txt` / `pyproject.toml`.
4. Nếu file > 300 dòng → tách, nhưng chỉ trong phạm vi task.

### 6.3 Sau khi sửa

| Kiểm tra     | Lệnh                                                         |
| ------------ | ------------------------------------------------------------ |
| TypeScript   | `pnpm type-check`                                            |
| Lint         | `pnpm lint`                                                  |
| Test         | `pnpm test` / `pnpm vitest run <path>`                       |
| Java         | `cd services/<svc> && ./mvnw clean verify -DskipTests=false` |
| Python       | `cd services/ai-suite/<svc> && pytest --cov=.`               |
| Build tất cả | `make build`                                                 |

**`clean` là bắt buộc** với Maven — `mvn package` không `clean` giữ `application.yml`
cũ trong jar (đã gây sự cố ở Task 2 của wave2 plan).

---

## 8. Traceability

```
BA_DOCUMENT (BR-012)
   └─ spec.md        FR-003
        └─ plan.md   Task 2
             └─ test  should_returnX_When_Y   (TC-014)
                  └─ commit  feat(exam): ...  Refs: PROJ-321
```

Ngược lại (kiểm tra bao phủ): mỗi FR trong spec phải có ≥ 1 task và ≥ 1 test.
Không có nghĩa là chưa xong.

---

## 9. Báo cáo cuối (bắt buộc)

```markdown
## Đã làm

- <file:line> — <thay đổi ngắn>

## Đã chạy và kết quả thật

| Lệnh                               | Kết quả   |
| ---------------------------------- | --------- |
| `pnpm vitest run src/services/api` | 12 passed |

## Còn tồn đọng

- ...

## Trạng thái

COMPLETED / PARTIALLY_COMPLETED / FAILED
```

Không nói "xong" nếu còn lỗi. Không nói "test pass" nếu chưa chạy.

---

## 10. Adapter theo từng stack

### Java (Spring Boot, hexagonal)

```
domain/         POJO thuần, không import Spring/JPA
application/    UseCase + Port interface, không gọi infrastructure trực tiếp
infrastructure/ implements Port
interfaces/     REST controller, Kafka consumer
```

- Constructor injection, `record` cho DTO, `Optional<T>` thay null.
- `@RestControllerAdvice` cho exception toàn cục.

### Node.js (NestJS)

```
modules/{feature}/{feature}.module,controller,service,repository
                     dto/ guards/ interceptors/ entities/
```

- `class-validator` cho DTO, Swagger decorator, `@CurrentUser()`.
- Business logic trong service, không trong controller.

### Python (FastAPI)

```
src/{service_name}/{api,models,services,schemas,core}/
```

- Type hints ở mọi nơi, Pydantic cho request/response, `structlog`.
- `async def` cho I/O, `@torch.no_grad()` cho inference.

### Frontend (React 18)

- Functional component + hook, `unknown` thay `any`, React Query cho server
  state, Zustand cho global state, `t('key')` cho mọi text.
- Xem `.cursor/rules/01-frontend.mdc`.

---

## 11. Khi nào KHÔNG cần workflow

- Sửa typo, đổi câu chữ, cập nhật comment → làm luôn.
- Đọc code để trả lời câu hỏi → không tạo artifact.
- Task size S đã rõ ràng → IMPLEMENT + VERIFY, không cần file spec/plan.

Ngược lại: **khi nào nghi ngờ, cứ đặt câu hỏi hoặc viết spec.** Một file spec
30 phút rẻ hơn một PR 800 dòng bị reject.

---

## 12. Nguồn tham chiếu

Pattern lấy cảm hứng từ các framework mã nguồn mở phổ biến:

| Nguồn                                                        | Lấy gì                                          |
| ------------------------------------------------------------ | ----------------------------------------------- |
| [GitHub Spec Kit](https://github.com/github/spec-kit)        | Constitution + stage flow, governance           |
| [BMAD Method](https://github.com/bmad-code-org/BMAD-METHOD)  | Pipeline product → build, persona agent         |
| [OpenSpec](https://github.com/Fission-AI/OpenSpec)           | proposal → specs → tasks, change proposal       |
| [Superpowers](https://github.com/obra/superpowers)           | TDD bắt buộc, brainstorm → plan → implement     |
| [awesome-copilot](https://github.com/github/awesome-copilot) | Instruction theo file pattern, custom agent     |
| [Anthropic skills](https://github.com/anthropics/skills)     | Cấu trúc SKILL.md + references, frontmatter gọn |

Tài liệu nội bộ liên quan:

- `docs/01-business/PROJECT_RULES.md` — Golden Rules
- `docs/01-business/PROJECT_STRUCTURE.md` — vị trí file
- `docs/02-architecture/adr/` — quyết định kiến trúc
- `docs/03-development/code-review-checklist.md` — gate trước PR
- `docs/03-development/testing-strategy.md` — chiến lược test
- `docs/03-development/git-workflow.md` — branch + commit
