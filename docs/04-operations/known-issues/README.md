# Known Issues

> Tập hợp các vấn đề đã biết trong hệ thống IOES
> **Last Updated:** 18/11/2026 23:55 ICT

---

## 📋 DANH SÁCH ISSUES

### ✅ Recently Completed

| Issue | File | Status | Completion Date |
|-------|------|--------|-----------------|
| **Question Bank Implementation** | [question-bank-implementation-status.md](./question-bank-implementation-status.md) | ✅ 95% Complete | 13/09/2026 |

### 🔴 Critical / High

| Issue | File | Status | Assigned |
|-------|------|--------|----------|
| **Attempt Score Trigger hỏng SQL** (làm hỏng transaction chấm điểm) | [exam-attempt-score-trigger-broken.md](./exam-attempt-score-trigger-broken.md) | 🔴 Đã có V6, **cần apply khi deploy** | Backend Team |

### 🟢 Low Priority (Monitoring)

| Issue | File | Status | Assigned |
|-------|------|--------|----------|
| Question Bank E2E Tests | [question-bank-implementation-status.md](./question-bank-implementation-status.md) | 🟢 60% (Target: 80%) | QA Team |
| API Gateway JWT & TimeLimiter | [api-gateway-jwt-va-timelimiter.md](./api-gateway-jwt-va-timelimiter.md) | ✅ Resolved | - |
| Exam Service Migration Drift | [exam-service-migration-drift.md](./exam-service-migration-drift.md) | 🟡 Monitoring | Backend Team |

---

## 📂 FILE STRUCTURE

```
known-issues/
├── README.md                                          # Index file này
├── question-bank-implementation-status.md             # Question Bank status
├── question-bank-frontend-implementation.md           # Frontend chi tiết
├── question-bank-compliance-audit.md                  # Architecture audit
├── COMPREHENSIVE_COMPLIANCE_REPORT.md                # Full compliance verification
├── NEXT_STEPS_ROADMAP.md                             # Detailed roadmap to production
├── api-gateway-jwt-va-timelimiter.md                 # JWT & timeout issue (đã fix)
├── exam-service-migration-drift.md                   # Migration drift issue
├── exam-attempt-score-trigger-broken.md              # 🔴 Trigger chấm điểm hỏng SQL (2026-11-18)
└── fix-gateway-jwt-and-timelimiter.patch             # Patch file
```

---

## 📌 Tổng hợp lỗi logic nghiệp vụ luồng thi (18/11/2026)

Audit ngày 18/11/2026 trên luồng `exam` → `submission` → `grading` phát hiện 8
lỗi, đã sửa 6 lỗi (B-0..B-6) và còn tồn đọng 2 lỗi (B-7, B-8).

| ID | Mức độ | Tóm tắt | Trạng thái |
|---|---|---|---|
| B-0 | 🔴 Blocker | Trigger `calculate_attempt_score()` lỗi SQL ⇒ rollback toàn bộ transaction chấm điểm | ✅ V6 |
| B-1 | 🔴 | Câu hỏi không có đáp án đúng bị chấm "đúng" (điểm đầy) | ✅ |
| B-2 | 🔴 | `gradeShortAnswer` treo vô hạn khi `explanation` là text parse được thành JSON | ✅ |
| B-3 | 🔴 | Không có luồng chấm tay ⇒ đề có essay/coding kẹt `submitted` vĩnh viễn | ✅ |
| B-4 | 🟠 | `startExam` ném 410 thay vì auto-submit khi hết hạn | ✅ |
| B-5 | 🟠 | `max_score` thiếu điểm câu bị bỏ trống ⇒ phần trăm điểm bị thổi phồng | ✅ |
| B-6 | 🟠 | Trigger là nguồn sự thật thứ hai cho `score`/`passed` | ✅ (V6) |
| B-7 | 🟡 | Module `exam-session` dùng 3 bảng không tồn tại ⇒ luồng chết | ⏳ Cần ADR |
| B-8 | 🟡 | Chuỗi migration `exam-service` dừng ở V2 trên DB rỗng | ⏳ Đã có doc drift |

**Tài liệu:** [SPEC](../../03-development/specs/2026-11-18-exam-grading-business-logic-fixes-spec.md) ·
[PLAN](../../03-development/plans/2026-11-18-exam-grading-business-logic-fixes.md) ·
[Known issue trigger](./exam-attempt-score-trigger-broken.md)

---

## 🎯 CÁC LOẠI ISSUES

### 1. Implementation Status Reports
Báo cáo tiến độ triển khai các feature lớn chưa hoàn thành 100%

**Format:** `{feature-name}-implementation-status.md`

**Example:**
- `question-bank-implementation-status.md` - Question Bank với Dgraph (75% done)

### 2. Known Bugs
Bugs đã phát hiện, đang theo dõi hoặc đã fix

**Format:** `{service-name}-{bug-description}.md`

**Example:**
- `api-gateway-jwt-va-timelimiter.md`
- `exam-service-migration-drift.md`

### 3. Technical Debt
Nợ kỹ thuật cần refactor/cải thiện

**Format:** `{component}-technical-debt.md`

---

## 📝 TEMPLATE

Khi tạo issue mới, sử dụng template sau:

```markdown
# Issue: [Tên issue ngắn gọn]

> **Severity:** 🔴 Critical | 🟡 Medium | 🟢 Low
> **Status:** Open | In Progress | Resolved | Monitoring
> **Reported:** DD/MM/YYYY
> **Assigned:** Team/Person

---

## 🎯 TÓM TẮT

[Mô tả ngắn gọn issue]

---

## 📋 CHI TIẾT

### Hiện trạng
[Tình trạng hiện tại]

### Tác động
[Tác động đến hệ thống]

### Root Cause
[Nguyên nhân gốc rễ]

---

## ✅ GIẢI PHÁP

### Đề xuất
[Các giải pháp đề xuất]

### Action Items
- [ ] Task 1
- [ ] Task 2

---

## 📚 TÀI LIỆU LIÊN QUAN

- [Link 1]
- [Link 2]
```

---

## 🔗 LIÊN HỆ

- **Ops Team:** ops@ioes.com
- **Tech Lead:** tech-lead@ioes.com
- **Slack:** #ioes-ops-issues

---

**Maintained by:** Operations Team
