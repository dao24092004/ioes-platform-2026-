/**
 * Role hierarchy helpers.
 *
 * <p>Nguồn sự thật: enum `user_role` của auth-service trong
 * `database/migrations/auth-service/` — `super_admin`, `admin`, `instructor`,
 * `student`, `guest`.
 *
 * <p>JWT guard (`libs/common-node/src/guards/jwt-auth.guard.ts`) đưa role về
 * chữ HOA trước khi set vào request, nên role trong `@CurrentUser()` luôn là
 * `SUPER_ADMIN` / `ADMIN` / ... So sánh trực tiếp với `'ADMIN'` sẽ bỏ sót
 * `SUPER_ADMIN` — đó là lý do `super_admin` bị chặn ở các endpoint chỉ yêu
 * cầu admin.
 */

/** Thứ tự quyền, số càng lớn càng quyền cao hơn. */
const ROLE_RANK: Record<string, number> = {
  GUEST: 0,
  STUDENT: 1,
  INSTRUCTOR: 2,
  ADMIN: 3,
  SUPER_ADMIN: 4,
};

/** Chuẩn hoá role về dạng UPPER_SNAKE (chấp nhận cả `super_admin` lẫn `SUPER_ADMIN`). */
export function normalizeRole(role: string | undefined | null): string {
  if (!role) return '';
  return role.trim().toUpperCase().replace(/[-\s]+/g, '_');
}

/**
 * True nếu `role` có quyền tối thiểu bằng `requiredRole`.
 *
 * <p>Dùng cho các check admin-only trong service (thay vì `role === 'ADMIN'`)
 * để `SUPER_ADMIN` thừa hưởng quyền của `ADMIN`, giống cách
 * `RolesGuard` và `SecurityConfig` của các Java service xử lý.
 */
export function hasAtLeastRole(
  role: string | undefined | null,
  requiredRole: string,
): boolean {
  const actual = ROLE_RANK[normalizeRole(role)];
  const required = ROLE_RANK[normalizeRole(requiredRole)];
  if (actual === undefined || required === undefined) return false;
  return actual >= required;
}

/** True nếu user là admin (bao gồm super_admin). */
export function isAdmin(role: string | undefined | null): boolean {
  return hasAtLeastRole(role, 'ADMIN');
}
