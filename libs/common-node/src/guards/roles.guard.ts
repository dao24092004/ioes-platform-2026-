import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { JwtPayload } from '../types/jwt-payload.type';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const user = request.user as JwtPayload | undefined;

    if (!user) {
      throw new ForbiddenException('User not authenticated');
    }

    // BUG #110 fix: support cả single role (backward compat) và multi-role array
    const userRoles: string[] = [];
    if (user.role) userRoles.push(user.role);
    if (user.roles && Array.isArray(user.roles)) userRoles.push(...user.roles);

    if (userRoles.length === 0) {
      throw new ForbiddenException('User has no role assigned');
    }

    // SUPER_ADMIN là role cao nhất trong hệ thống (enum user_role của
    // auth-service: super_admin, admin, instructor, student, guest). Nó phải
    // thừa hưởng mọi quyền của các role thấp hơn, giống cách SecurityConfig
    // của các Java service dùng hasAnyAuthority("admin", "super_admin").
    // Không có mapping này thì super_admin bị chặn ở mọi endpoint có
    // @Roles() vì role trong JWT là 'super_admin' còn guard so sánh UPPERCASE.
    if (userRoles.includes('SUPER_ADMIN')) {
      return true;
    }

    // Check if user has AT LEAST ONE of required roles (OR semantics)
    const hasRole = requiredRoles.some((r) => userRoles.includes(r));

    if (!hasRole) {
      throw new ForbiddenException(
        `Requires one of roles: ${requiredRoles.join(', ')}`,
      );
    }

    return true;
  }
}