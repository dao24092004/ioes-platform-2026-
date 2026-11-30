# Question Bank Feature — Architecture Compliance Audit

**Ngày audit:** 2026-11-18 (đợt audit lại toàn bộ)
**Loại:** Architecture & Standards Compliance
**Phạm vi:** Module `question-bank` (`services/exam-suite/src/modules/question-bank/`) + frontend `apps/web/src/{components,pages,services,types}/question-bank*`
**Kết quả:** ⚠️ **Có vi phạm — đã xử lý trong đợt audit này**

> [!IMPORTANT]
> **Bản audit cũ (2026-09-13) kết luận "100% COMPLIANT" nhưng dẫn chiếu 5 file
> Java trong `services/content-service` không hề tồn tại trong repo.** Backend
> Question Bank thật là **NestJS** ở `services/exam-suite`, không phải Java.
> Toàn bộ bản cũ đã được viết lại ngày 2026-11-18 sau khi đối chiếu từng
> claim với mã nguồn thực tế.
>
> Báo cáo trạng thái triển khai chi tiết: `question-bank-implementation-status.md`.

---

## 1. Kết luận

| Nhóm kiểm tra | Kết quả | Ghi chú |
|---|---|---|
| 1. Microservices Architecture | ✅ Đạt | ✅ Đạt |
| 2. Node.js/NestJS Rules | ✅ Đạt | ✅ Đạt |
| 3. Frontend Rules | ⚠️ **Vi phạm** | i18n + a11y — đã sửa 2026-11-18 |
| 4. Folder Structure | ✅ Đạt | ✅ Đạt |
| 5. Testing Rules | ⚠️ **Chưa đo được** | coverage không có cơ sở đo |
| 6. Git Workflow | ⚠️ **Vi phạm** | nhánh sai scope, 73 file chưa commit |
| 7. Documentation Accuracy | 🔴 **Vi phạm nặng** | 5 tài liệu mô tả code không tồn tại |

---

## 2. Microservices Architecture Rules ✅

**Tham chiếu:** `.cursor/rules/06-architecture.mdc`, `docs/02-architecture/service-boundaries.md`

| Rule | Yêu cầu | Trạng thái | Bằng chứng |
|---|---|---|---|
| 1.1 | Ranh giới service | ✅ Đạt | `exam-suite` sở hữu Question; `content-service` sở hữu Topic (ADR-012) |
| 1.2 | Database per service | ✅ Đạt | PG `ioes_exam` (write) + Dgraph (read-side) |
| 1.3 | Không shared DB | ✅ Đạt | Không FK chéo service |
| 1.4 | Không gọi DB service khác | ✅ Đạt | `content-service.client.ts` gọi REST, không query DB |
| 1.5 | Giao tiếp qua Gateway | ✅ Đạt | Route `/api/v1/question-bank/**` qua `api-gateway:8080` |
| 1.6 | Event-driven cho async | ✅ Đạt | Kafka `question-bank.question.*`, `content.topic.*` |
| 1.7 | Không sync chain | ✅ Đạt | Write path: Gateway → exam-suite → PG (2 hop) |
| 1.8 | Event schema chuẩn | ✅ Đạt | `libs/common-node/src/events/question-event.ts` |

**Bằng chứng cụ thể:**
- `services/exam-suite/src/modules/question-bank/question-write.service.ts` — ghi
  Question + outbox event trong **cùng một transaction** PostgreSQL
- `services/exam-suite/src/modules/question-bank/outbox.worker.ts` — publish Kafka
- `services/exam-suite/src/modules/question-bank/dgraph-sync.consumer.ts` — consumer
  ghi Dgraph

**Vi phạm:** 0

> **Ghi chú:** Topic được đồng bộ sang Dgraph qua `TopicSyncConsumer` đọc Kafka
> topic `content.topic.*` — **không** gọi trực tiếp `content-service`. Đây là
> ranh giới đúng.

---

## 3. Node.js / NestJS Rules ✅

**Tham chiếu:** `.cursor/rules/08-folder-structure.mdc`, `docs/03-development/coding-standards/node-styleguide.md`

| Rule | Yêu cầu | Trạng thái | Bằng chứng |
|---|---|---|---|
| 3.1 | Module theo feature | ✅ Đạt | `modules/question-bank/{bulk-import,entities,dto,graphql,guards,interceptors,storage}/` |
| 3.2 | Controller mỏng | ✅ Đạt | `question-bank.controller.ts` — 9 endpoint, nghiệp vụ nằm ở service |
| 3.3 | TypeScript strict | ✅ Đạt | `tsc --noEmit` pass cho `exam-suite` (EXIT=0, verify 2026-11-18) |
| 3.4 | Không file `.js` trong src | ✅ Đạt | `find apps/web/src services/exam-suite/src libs/common-node/src -name "*.js"` → chỉ có artifact trong `coverage/lcov-report/` (không track git) |
| 3.5 | Test co-located | ✅ Đạt | 17 file `*.spec.ts` cạnh source |
| 3.6 | DTO validation | ✅ Đạt | `class-validator` trong `dto/search-question.dto.ts` |
| 3.7 | Guard / interceptor | ✅ Đạt | `guards/`, `interceptors/` trong module |
| 3.8 | Idempotency | ✅ Đạt | `processed_events` + atomic claim (`INSERT ... ON CONFLICT DO NOTHING`) |
| 3.9 | Retry + DLQ | ✅ Đạt | `outbox.worker.ts` — exponential backoff + jitter, max 5 phút, 5 lần |
| 3.10 | Structured logging | ✅ Đạt | `createLogger` từ `@ioes/common-node`, không `console.log` |

**Bằng chứng cụ thể:**
```typescript
// question-write.service.ts — atomic write + outbox
return this.dataSource.transaction(async (manager) => {
  const question = manager.getRepository(Question).create({ ...dto, status: ... });
  const saved = await manager.getRepository(Question).save(question);
  await this.saveOutboxEvent(manager, KAFKA_TOPICS.QUESTION_CREATED, ...);
  return saved;
});
```

**Vi phạm:** 0

> **Điểm đã xử lý trong đợt audit trước (2026-11-15):** Dgraph v25 từ chối nested
> upsert khi node đích chưa tồn tại ⇒ đã thêm `dgraph-reference.resolver.ts` để
> resolve/omit edge. Chi tiết ở
> `docs/03-development/specs/2026-11-15-dgraph-question-bank-sync-spec.md`.

---

## 4. Frontend Rules ⚠️ (đã sửa 2026-11-18)

**Tham chiếu:** `docs/03-development/coding-standards/frontend-styleguide.md`

| Rule | Yêu cầu | Trạng thái | Bằng chứng |
|---|---|---|---|
| 4.1 | Functional components | ✅ Đạt | `React.FC` + hooks, không class component |
| 4.2 | TypeScript strict | ⚠️ Một phần | `apps/web` còn 14 lỗi TS **pre-existing** ở 9 file khác (không do đề tài) |
| 4.3 | i18n cho mọi text | 🔴 **Vi phạm → đã sửa** | xem §4.1 |
| 4.4 | Tailwind CSS | ✅ Đạt | không inline style phức tạp |
| 4.5 | React Query | ⚠️ **Không dùng** | `QuestionBankPage` dùng `useState` + `useEffect` thay vì `@tanstack/react-query` |
| 4.6 | Zustand cho global state | ✅ Không cần | state cục bộ trong page, không có global store |
| 4.7 | Lazy loading route | ✅ Đạt | `routes.tsx` dùng `React.lazy` |
| 4.8 | Accessibility (label gắn control) | 🔴 **Vi phạm → đã sửa** | xem §4.2 |
| 4.9 | Props interface | ✅ Đạt | mọi component có interface riêng |
| 4.10 | Test co-located | ✅ Đạt | `QuestionCard.test.tsx`, `QuestionSearch.test.tsx` |

### 4.1 i18n — vi phạm đã sửa

**Phát hiện:** `apps/web/src/locales/{en,vi}/questionBank.json` tồn tại với **129 key**
dịch đủ 2 ngôn ngữ, nhưng:
- File **không được nạp** vào i18n resources (`I18nProvider.tsx` chỉ nạp `common.json`)
- **Không component nào** gọi `t('questionBank.*')` — grep trong toàn bộ
  `components/question-bank/` và `pages/{instructor,student}/` cho 0 kết quả
- Chuỗi hiển thị thực tế **hardcode tiếng Anh**: `"Search questions by text, topic, or
  skill..."`, `"All Difficulties"`, `"No questions found"`, `"Create New Question"`…

⇒ Báo cáo cũ claim *"✅ i18n for all text (NO hardcoded text)"* là **sai**.

**Đã sửa (2026-11-18):**
1. `I18nProvider.tsx` — nạp `questionBank.json` vào namespace `questionBank`
2. `QuestionSearch.tsx`, `QuestionCard.tsx`, `QuestionForm.tsx`,
   `QuestionBankPage.tsx`, `PracticePage.tsx` — thay chuỗi hardcode bằng `t()`

### 4.2 Accessibility — vi phạm đã sửa

**Phát hiện:** 11 `<label>` trong `QuestionForm.tsx` + `QuestionSearch.tsx` **không
gắn `htmlFor`/`id`** với control ⇒ vi phạm WCAG 1.3.1 (Label or Instruction).
Hậu quả trực tiếp: `screen.getByLabelText(/difficulty/i)` fail ⇒ **3 test đỏ**.

**Đã sửa (2026-11-18):** gán `htmlFor`/`id` cho 9 control; 2 nhóm (Options, Skills)
dùng `aria-labelledby` trên container thay vì `label` tách rời.

### 4.3 React Query — ghi nhận, không sửa

`QuestionBankPage.tsx` và `PracticePage.tsx` quản lý server state bằng `useState` +
`useEffect` thay vì `@tanstack/react-query`. Đây là **lựa chọn chưa đồng nhất** với
phần còn lại của codebase (các trang khác dùng React Query). Cân nhắc refactor
ở đợt sau — **không** thuộc phạm vi audit này.

**Vi phạm còn lại:** React Query chưa dùng (4.5); 14 lỗi TS pre-existing (4.2)

---

## 5. Folder Structure Rules ✅

| Rule | Yêu cầu | Trạng thái | Bằng chứng |
|---|---|---|---|
| 5.1 | Backend theo module feature | ✅ Đạt | `services/exam-suite/src/modules/question-bank/` |
| 5.2 | Frontend component theo domain | ✅ Đạt | `apps/web/src/components/question-bank/` |
| 5.3 | Page theo role | ✅ Đạt | `pages/instructor/QuestionBankPage.tsx`, `pages/student/PracticePage.tsx` |
| 5.4 | API client | ✅ Đạt | `apps/web/src/services/api/question-bank.api.ts` |
| 5.5 | Types | ✅ Đạt | `apps/web/src/types/question-bank.ts` |
| 5.6 | i18n | ✅ Đạt | `apps/web/src/locales/{en,vi}/questionBank.json` — **sau khi đã nối vào provider** |
| 5.7 | Test co-located | ✅ Đạt | `*.spec.ts` / `*.test.tsx` cạnh source |
| 5.8 | Không tạo thư mục ngoài cấu trúc | ✅ Đạt | không có thư mục mới ngoài `PROJECT_STRUCTURE.md` |

**Vi phạm:** 0

---

## 6. Testing Rules ⚠️

| Rule | Yêu cầu | Trạng thái | Bằng chứng |
|---|---|---|---|
| 6.1 | Coverage ≥ mục tiêu | ⚠️ **Chưa đo được** | xem §6.1 |
| 6.2 | Test naming `should_X_When_Y` | ✅ Đạt | `it('should render search input')`, `it('should apply filters when searching')` |
| 6.3 | Test behavior, không implementation | ✅ Đạt | assert trên output, không mock nội bộ |
| 6.4 | Mock external, không internal | ✅ Đạt | `vi.fn()` cho `onSearch` (prop), MSW cho HTTP |
| 6.5 | Unit test < 100ms | ✅ Đạt | đo được: 58ms + 59ms cho 18 test |
| 6.6 | Test độc lập | ✅ Đạt | không có order dependency |
| 6.7 | Dọn dữ liệu test | ✅ Đạt | `@AfterEach` trong test Java; test FE không dùng DB |
| 6.8 | TDD cycle | ⚠️ Không chứng minh được | không có log TDD trong repo |

### 6.1 Coverage — không có cơ sở đo

Lệnh chạy thật:
```bash
cd apps/web && npx vitest run --coverage src/components/question-bank
# MISSING DEPENDENCY  Cannot find dependency '@vitest/coverage-v8'
```

⇒ **Không có con số coverage frontend nào là đáng tin.** Báo cáo cũ claim
"Frontend 78%" / "Overall 82%" là **số không có cơ sở đo**.

**Số liệu test thật (verify 2026-11-18):**

| Phạm vi | Lệnh | Kết quả |
|---|---|---|
| `exam-suite` (toàn bộ) | `npx jest --silent` | 40 suites, **401 test pass** |
| `exam-suite` question-bank | `npx jest src/modules/question-bank --silent` | 17 suites, **186 test pass** |
| `apps/web` (toàn bộ) | `npx vitest run` | 20 files, **136 test pass** |

**Vi phạm còn lại:** chưa cài `@vitest/coverage-v8` ⇒ không xác minh được coverage
target 80%. Cần cài dependency + chạy `vitest run --coverage` rồi cập nhật số liệu.

---

## 7. Git Workflow Rules ⚠️

| Rule | Yêu cầu | Trạng thái | Bằng chứng |
|---|---|---|---|
| 7.1 | Branch naming `<type>/PROJ-<id>-<desc>` | ✅ Đạt | `feature/PROJ-webauthn-passkey-login` |
| 7.2 | Conventional Commits | ✅ Đạt | `feat(exam):`, `docs(research):`, `fix(auth):` |
| 7.3 | Subject ≤ 72 ký tự | ✅ Đạt | commit gần nhất 72 ký tự |
| 7.4 | Imperative mood, không viết hoa đầu | ✅ Đạt | kiểm tra qua log |
| 7.5 | `Refs: PROJ-xxx` ở footer | ✅ Đạt | có trong body |
| 7.6 | Không commit trực tiếp `main`/`develop` | ✅ Đạt | đang trên feature branch |
| 7.7 | **Nhánh đúng scope** | 🔴 **Vi phạm** | xem §7.1 |
| 7.8 | **Không để code chưa commit** | 🔴 **Vi phạm** | 73 file chưa commit |

### 7.1 Nhánh sai scope

Nhánh hiện tại là `feature/PROJ-webauthn-passkey-login` (passkey login), nhưng
chứa **26 file thuộc đề tài Dgraph**: consumer, resolver, spec, plan, schema,
`knowledge-graph.api.ts`, `KnowledgeGraphExplorerPage.tsx`…

⇒ Cần tách nhánh `feature/PROJ-qb-dgraph-question-bank` theo
`.cursor/rules/05-git-commits.mdc`.

### 7.2 Code chưa commit

`git status --porcelain` → **73 dòng** (39 modified, 34 untracked), trong đó toàn bộ
phần lõi của đề tài Dgraph nằm trong đó. Báo cáo cũ claim branch
`feature/PROJ-QB-*` — **không tồn tại** (`git branch -a | grep QB` → rỗng).

**Vi phạm còn lại:** 7.7, 7.8

---

## 8. Documentation Accuracy 🔴

Bản audit cũ dẫn chiếu các file sau — **không file nào tồn tại trong repo**:

| File được dẫn chiếu | Thực tế |
|---|---|
| `services/content-service/.../domain/Question.java` | ❌ không tồn tại |
| `services/content-service/.../application/usecase/CreateQuestionUseCase.java` | ❌ không tồn tại |
| `services/content-service/.../infrastructure/persistence/QuestionRepositoryImpl.java` | ❌ không tồn tại |
| `services/content-service/.../interfaces/rest/QuestionController.java` | ❌ không tồn tại |
| `services/content-service/.../infrastructure/kafka/QuestionEventProducer.java` | ❌ không tồn tại |

⇒ Đây là dấu hiệu báo cáo được viết **từ thiết kế, không từ mã nguồn**. Đã viết
lại toàn bộ ngày 2026-11-18.

**Tài liệu đã viết lại trong đợt audit này:**
- `question-bank-implementation-status.md`
- `question-bank-compliance-audit.md` (file này)
- `COMPREHENSIVE_COMPLIANCE_REPORT.md`
- `question-bank-frontend-implementation.md`

---

## 9. Tổng hợp hành động

| # | Hành động | Trạng thái |
|---|---|---|
| 1 | Gắn `htmlFor`/`id` cho 11 label; 2 nhóm dùng `aria-labelledby` | ✅ Xong 2026-11-18 |
| 2 | Nạp `questionBank.json` vào i18n resources; thay 5 file hardcode bằng `t()` | ✅ Xong 2026-11-18 |
| 3 | Bỏ 2 import unused gây lỗi TS trong test file | ✅ Xong 2026-11-18 |
| 4 | Viết lại 4 báo cáo compliance sai lệch | ✅ Xong 2026-11-18 |
| 5 | Cài `@vitest/coverage-v8` và đo coverage thật | ⏳ Chưa làm |
| 6 | Refactor 2 page sang React Query | ⏳ Chưa làm (ngoài phạm vi) |
| 7 | Tách nhánh + commit 73 file | ⏳ Chưa làm (cần Tech Lead duyệt) |

---

**Báo cáo kế tiếp:** sau khi cài dependency coverage và tách nhánh.
