import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import {
  normalizeThemePreference,
  type SessionUser,
} from '@nodedr-restaurant/types';
import { ExtractJwt, Strategy } from 'passport-jwt';
import {
  effectivePermissions,
  emergencyAccessView,
  sessionPermissionInclude,
} from './effective-permissions';
import { extractSessionToken } from './session-cookie';
import { PrismaService } from '../prisma/prisma.service';

interface JwtPayload {
  sub: string;
  /** Set when the session was created by a phone: that phone's id. */
  did?: string;
  /** Milliseconds since epoch when the session was issued (the library's own `iat` only has 1s resolution). */
  ms?: number;
  /** RestroFlow: last user activity (ms). Only browser staff sessions carry it; see idleTimeoutMs. */
  act?: number;
}

/**
 * RestroFlow staff idle timeout. STAFF_IDLE_TIMEOUT_MINUTES (default 30, 0 = off, max 720).
 * Paired phones (`did` sessions) carry no `act` claim and are exempt: the phone locks itself
 * and the owner can revoke it.
 */
export function idleTimeoutMs(): number {
  const raw = process.env.STAFF_IDLE_TIMEOUT_MINUTES;
  const minutes = raw === undefined || raw.trim() === '' ? 30 : Number(raw);
  if (!Number.isFinite(minutes) || minutes < 0) return 30 * 60_000;
  return Math.min(minutes, 720) * 60_000;
}

export function isIdleExpired(
  lastActivityMs: number | undefined,
  now = Date.now(),
): boolean {
  const limit = idleTimeoutMs();
  return (
    limit > 0 &&
    typeof lastActivityMs === 'number' &&
    now - lastActivityMs > limit
  );
}

/**
 * A session is dead if it was issued before the moment the account's sessions were revoked. Millisecond
 * resolution matters: with whole seconds, signing in right after a password change could land in the same
 * second as the change and be revoked by mistake.
 */
export function isRevoked(
  issuedAtMs: number | undefined,
  validFrom: Date | null | undefined,
): boolean {
  if (!validFrom) return false;
  if (typeof issuedAtMs !== 'number') return true; // issued before this check existed, so before the revocation
  return issuedAtMs < validFrom.getTime();
}

const cookieExtractor = (req: {
  headers?: Record<string, unknown>;
  cookies?: Record<string, string>;
}): string | null => {
  return extractSessionToken(req);
};

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([cookieExtractor]),
      ignoreExpiration: false,
      secretOrKey: config.getOrThrow<string>('JWT_SECRET'),
    });
  }

  async validate(payload: JwtPayload): Promise<SessionUser> {
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: sessionPermissionInclude,
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException('Session no longer valid');
    }

    if (isRevoked(payload.ms, user.sessionsValidFrom)) {
      throw new UnauthorizedException('Session no longer valid');
    }

    if (isIdleExpired(payload.act)) {
      throw new UnauthorizedException({
        message: 'Signed out after a period of inactivity',
        code: 'SESSION_IDLE',
      });
    }

    if (payload.did) {
      const device = await this.prisma.posDevice.findUnique({
        where: {
          restaurantId_deviceId: {
            restaurantId: user.restaurantId,
            deviceId: payload.did,
          },
        },
        select: { revokedAt: true },
      });
      if (device?.revokedAt) {
        throw new UnauthorizedException({
          message: 'This phone was removed by the owner.',
          code: 'DEVICE_REVOKED',
        });
      }
    }

    const themePreference = normalizeThemePreference(user.themePreference);
    if (user.mustChangePassword)
      return {
        id: user.id,
        restaurantId: user.restaurantId,
        name: user.name,
        roleId: user.roleId,
        roleName: user.role.name,
        permissions: [],
        emergencyAccess: null,
        mustChangePassword: true,
        themePreference,
      };

    return {
      id: user.id,
      restaurantId: user.restaurantId,
      name: user.name,
      roleId: user.roleId,
      roleName: user.role.name,
      permissions: effectivePermissions(user),
      emergencyAccess: emergencyAccessView(user),
      themePreference,
    };
  }
}
