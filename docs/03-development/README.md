# 🛠️ Development Documentation

Hướng dẫn phát triển cho developers.

## Cấu trúc

| Thư mục | Nội dung |
|---------|----------|
| [coding-standards/](./coding-standards/) | Style guides (Frontend, Java, Node, Python) |
| [ai-spec-driven-workflow.md](./ai-spec-driven-workflow.md) | Quy trình AI agent: intent → spec → plan → implement → verify |
| [git-workflow.md](./git-workflow.md) | GitFlow & branching strategy |
| [code-review-checklist.md](./code-review-checklist.md) | PR review checklist |
| [testing-strategy.md](./testing-strategy.md) | Unit, integration, E2E tests |
| [debugging-guide.md](./debugging-guide.md) | Debug techniques |
| [troubleshooting.md](./troubleshooting.md) | Common issues & fixes |

### Thư mục con

| Thư mục | Nội dung |
|---------|----------|
| [specs/](./specs/) | Spec thiết kế cho thay đổi lớn (`<date>-<slug>-spec.md`) |
| [plans/](./plans/) | Kế hoạch triển khai theo task (`<date>-<slug>.md`) |
| [research/](./research/) | Khảo sát hiện trạng (endpoint inventory, repo rules) |

## Status

✅ Documentation đã được triển khai cho Java service (style guide v1.1 — 28/08/2026).
Các style guide khác (Frontend, Node, Python) đang được cập nhật.

### Cập nhật gần đây

| Ngày | File | Nội dung |
|---|---|---|
| 08/11/2026 | [specs/2026-11-08-webauthn-passkey-login-intent.md](./specs/2026-11-08-webauthn-passkey-login-intent.md) | Intent — đăng nhập bằng passkey (WebAuthn/FIDO2) |
| 08/11/2026 | [specs/2026-11-08-webauthn-passkey-login-spec.md](./specs/2026-11-08-webauthn-passkey-login-spec.md) | Spec — hợp đồng API, luồng ceremony, quyết định kiến trúc |
| 08/11/2026 | [plans/2026-11-08-webauthn-passkey-login.md](./plans/2026-11-08-webauthn-passkey-login.md) | Kế hoạch triển khai theo task (backend + frontend) |
| 08/11/2026 | [ai-spec-driven-workflow.md](./ai-spec-driven-workflow.md) | Quy trình spec-driven cho AI agent (intent → spec → plan → implement → verify) + template |
| 28/08/2026 | [coding-standards/java-styleguide.md](./coding-standards/java-styleguide.md) | §7.4 PostgreSQL Native Types (ltree, citext, hstore); §7.5 Dev Profile — `ddl-auto` theo môi trường |
