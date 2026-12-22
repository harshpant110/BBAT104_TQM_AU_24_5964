import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  NotFoundException,
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSIONS,
  RETIRED_STAFF_ROLES,
  ROLE_LABELS,
  ROLE_PRESET_VERSION,
  STAFF_ROLES,
  TAX_REGIME_PRESETS,
  normalizeThemePreference,
  type LoginDto,
  type PinLoginDto,
  type RegisterDto,
  type SessionUser,
  type ThemeMode,
  type UpdateThemePreferenceDto,
} from '@nodedr-restaurant/types';
import * as bcrypt from 'bcrypt';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { TwoFactorService } from './two-factor.service';
import { SetupTokenService } from './setup-token.service';
import { AttemptLimiter } from './attempt-limiter';

// Arbitrary constant: the Postgres advisory lock that serialises sign-ups.
const SIGNUP_LOCK_KEY = 7_402_911_001;
import {
  effectivePermissions,
  emergencyAccessView,
  sessionPermissionInclude as permissionInclude,
  type PermissionSource,
} from './effective-permissions';

// A PIN is 4-8 digits, so guessing it must be slowed per account, not only per address.
const PIN_MAX_FAILURES = 8;
const PIN_WINDOW_MS = 15 * 60_000;

/** Upstream's multi-restaurant sign-up switch, kept only for the test suite. */
export function multiTenantSignupAllowed(): boolean {
  return (
    process.env.NODE_ENV === 'test' &&
    process.env.ALLOW_PUBLIC_SIGNUP === 'true'
  );
}

@Injectable()
export class AuthService {
  private readonly pinAttempts = new AttemptLimiter(
    PIN_MAX_FAILURES,
    PIN_WINDOW_MS,
  );

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly twoFactor: TwoFactorService,
    private readonly setupToken: SetupTokenService,
    private readonly audit: AuditService,
  ) {}

  private toSessionUser(user: {
    id: string;
    restaurantId: string;
    name: string;
    roleId: string;
    role: { name: string; permissions: { permission: { key: string } }[] };
    permissionOverrides?: PermissionSource['permissionOverrides'];
    emergencyAccessGrants?: PermissionSource['emergencyAccessGrants'];
    mustChangePassword?: boolean;
    themePreference?: string | null;
    themeMode?: string | null;
  }): SessionUser {
    const themePreference = normalizeThemePreference(user.themePreference);
    const themeMode = (user.themeMode ?? null) as ThemeMode;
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
        themeMode,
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
      themeMode,
    };
  }

  /**
   * Delete my own account (an app-store requirement). The person's details are
   * erased and the login closed; order and payment rows that point at the user
   * stay, because tax records must be kept. The last active owner cannot do
   * this, or the restaurant would be locked out.
   */
  async deleteOwnAccount(userId: string, password: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { role: true },
    });
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      throw new UnauthorizedException('Password is incorrect');
    }
    if (user.role.name === 'OWNER') {
      const otherOwners = await this.prisma.user.count({
        where: {
          restaurantId: user.restaurantId,
          isActive: true,
          id: { not: user.id },
          role: { name: 'OWNER' },
        },
      });
      if (otherOwners === 0) {
        throw new ConflictException(
          'You are the only owner. Make someone else an owner first, or contact support to close the restaurant.',
        );
      }
    }
    const scrambled = await bcrypt.hash(
      `${userId}:${Date.now()}:${Math.random()}`,
      10,
    );
    await this.prisma.$transaction([
      this.prisma.deviceToken.deleteMany({ where: { userId } }),
      this.prisma.notification.deleteMany({
        where: { recipientUserId: userId },
      }),
      this.prisma.user.update({
        where: { id: userId },
        data: {
          name: 'Deleted user',
          email: null,
          phone: null,
          passwordHash: scrambled,
          pinHash: null,
          isActive: false,
          riderOnline: false,
          riderLat: null,
          riderLng: null,
          riderLocationAt: null,
          dashboardPrefs: Prisma.JsonNull,
          twoFactorSecret: null,
          twoFactorEnabled: false,
          twoFactorRecoveryHashes: [],
        },
      }),
    ]);
    return { ok: true };
  }

  /**
   * Change my own password (RestroFlow). The current password is required;
   * every other session of this account is signed out, and this one gets a
   * fresh session. The audit entry never contains either password.
   */
  async changeOwnPassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: permissionInclude,
    });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('Session no longer valid');
    }
    if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
      throw new BadRequestException('Current password is incorrect');
    }
    if (await bcrypt.compare(newPassword, user.passwordHash)) {
      throw new BadRequestException(
        'The new password must differ from the current one',
      );
    }
    const passwordHash = await bcrypt.hash(newPassword, 12);
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash,
        sessionsValidFrom: new Date(),
        mustChangePassword: false,
      },
      include: permissionInclude,
    });
    await this.audit.record({
      userId,
      action: 'auth.password_changed',
      entity: 'User',
      entityId: userId,
      metadata: { self: true, otherSessionsSignedOut: true },
    });
    return this.issueSession(updated);
  }

  async ownProfile(userId: string) {
    const profile = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        themePreference: true,
      },
    });
    return {
      ...profile,
      themePreference: normalizeThemePreference(profile.themePreference),
    };
  }

  /** Return the authenticated user's persisted colour theme and light/dark mode. */
  async getOwnThemePreference(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { themePreference: true, themeMode: true, isActive: true },
    });
    if (!user?.isActive) {
      throw new UnauthorizedException('Session no longer valid');
    }
    return {
      themePreference: normalizeThemePreference(user.themePreference),
      themeMode: (user.themeMode ?? null) as ThemeMode,
    };
  }

  /** Persist the authenticated user's colour theme without touching other accounts or fields. */
  async updateOwnThemePreference(
    userId: string,
    choice: UpdateThemePreferenceDto,
  ) {
    const before = await this.getOwnThemePreference(userId);
    await this.prisma.user.update({
      where: { id: userId },
      data: choice,
      select: { id: true },
    });
    if (before.themePreference !== choice.themePreference) {
      await this.audit.record({
        userId,
        action: 'user.theme_updated',
        entity: 'User',
        entityId: userId,
        metadata: { self: true, themePreference: choice.themePreference },
      });
    }
    return choice;
  }

  /** Change my own name and phone (RestroFlow ALL-006). Email, role and limits stay with managers. */
  async updateOwnProfile(
    userId: string,
    dto: { name: string; phone?: string | null },
  ) {
    const before = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { name: true, phone: true, isActive: true },
    });
    if (!before?.isActive) {
      throw new UnauthorizedException('Session no longer valid');
    }
    const phone = dto.phone === undefined ? before.phone : dto.phone || null;
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { name: dto.name, phone },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        themePreference: true,
      },
    });
    const changed = (['name', 'phone'] as const).filter(
      (k) => before[k] !== updated[k],
    );
    if (changed.length) {
      await this.audit.record({
        userId,
        action: 'user.profile_updated',
        entity: 'User',
        entityId: userId,
        metadata: { self: true, changed },
      });
    }
    return {
      ...updated,
      themePreference: normalizeThemePreference(updated.themePreference),
    };
  }

  async login(dto: LoginDto) {
    const include = permissionInclude;
    const id = dto.email.trim();
    let user: Awaited<ReturnType<typeof this.findLoginCandidate>> = null;
    // An email address, or a phone number as the login ID (delivery riders).
    // Every failure gives the same message so nothing reveals which IDs exist.
    if (id.includes('@')) {
      // An email is unique per restaurant, not across the server, so try every active account with it and take
      // the one whose password matches. Picking an arbitrary first row let a second restaurant's staff account
      // with the same email shadow the real one and lock its owner out.
      const candidates = await this.prisma.user.findMany({
        where: { email: id, isActive: true },
        include,
        orderBy: { createdAt: 'asc' },
        take: 10,
      });
      for (const u of candidates) {
        if (await bcrypt.compare(dto.password, u.passwordHash)) {
          user = u;
          break;
        }
      }
    } else {
      user = await this.findLoginCandidate(id, dto.password);
    }
    if (!user) {
      // Spend comparable time when the ID is unknown, so timing does not reveal it.
      await bcrypt.compare(
        dto.password,
        '$2b$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidi',
      );
      throw new UnauthorizedException('Invalid login ID or password');
    }

    // Only asked for after the password is right, so the response never
    // reveals which emails exist or which accounts use two-factor.
    if (user.twoFactorEnabled) {
      await this.twoFactor.verifyLogin(user, dto.totp);
    }

    // A phone that was removed by the owner cannot sign in again until it is allowed back.
    if (dto.deviceId) {
      const d = await this.prisma.posDevice.findUnique({
        where: {
          restaurantId_deviceId: {
            restaurantId: user.restaurantId,
            deviceId: dto.deviceId,
          },
        },
        select: { revokedAt: true },
      });
      if (d?.revokedAt) {
        throw new ForbiddenException({
          message: 'This phone was removed by the owner.',
          code: 'DEVICE_REVOKED',
        });
      }
    }
    return this.issueSession(user, dto.deviceId);
  }

  /** Phone-number login: compare real digits, then the password, against every active match. */
  private async findLoginCandidate(id: string, password: string) {
    const tail = id.replace(/\D/g, '').slice(-10);
    if (tail.length < 6) return null;
    const candidates = await this.prisma.user.findMany({
      where: { isActive: true, phone: { endsWith: tail.slice(-6) } },
      include: permissionInclude,
      take: 10,
    });
    for (const u of candidates) {
      if ((u.phone ?? '').replace(/\D/g, '').slice(-10) !== tail) continue;
      if (await bcrypt.compare(password, u.passwordHash)) return u;
    }
    return null;
  }

  async register(dto: RegisterDto) {
    // Sign-up is first-run setup. Once the server has a restaurant, anyone on
    // the network creating another would get an OWNER role - which carries the
    // instance-wide backup, update and sync permissions - so it stays closed
    // RestroFlow runs exactly one restaurant: the upstream multi-tenant opt-in
    // (ALLOW_PUBLIC_SIGNUP=true) is honoured only by the automated test suite
    // (NODE_ENV=test), whose fixtures create extra restaurants; the database
    // refuses a second restaurant as well (migration 20261217090000).
    // The very first owner always needs the server-side setup token, so a
    // freshly exposed install cannot be claimed by whoever finds the URL.
    const allowPublic = multiTenantSignupAllowed();
    const hasRestaurant = await this.hasAnyRestaurant();
    if (hasRestaurant && !allowPublic) {
      throw new ForbiddenException(
        'Sign-up is closed on this server. Ask the restaurant owner to create your account.',
      );
    }
    if (!hasRestaurant && !this.setupToken.verify(dto.setupToken)) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        code: 'SETUP_TOKEN_REQUIRED',
        message:
          'A valid setup token is required to set up this server. The server operator can find it in the server console or setup-token file.',
      });
    }
    const existing = await this.prisma.user.findFirst({
      where: { email: dto.email },
    });
    if (existing) {
      throw new BadRequestException(
        'An account with this email already exists',
      );
    }

    // Permissions are global, not per-tenant — upsert (idempotent) outside
    // the transaction below rather than re-creating them per restaurant.
    for (const permission of PERMISSIONS) {
      await this.prisma.permission.upsert({
        where: { key: permission.key },
        update: {},
        create: permission,
      });
    }
    const allPermissions = await this.prisma.permission.findMany();
    const permissionByKey = new Map(allPermissions.map((p) => [p.key, p]));

    const passwordHash = await bcrypt.hash(dto.password, 12);

    const region = dto.regionalSettings;
    const owner = await this.prisma.$transaction(async (tx) => {
      // Serialise every sign-up: two simultaneous first-run requests must not
      // both pass the "no restaurant yet" check above.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SIGNUP_LOCK_KEY})`;
      const count = await tx.restaurant.count();
      if (count > 0 && (!allowPublic || !hasRestaurant)) {
        throw new ForbiddenException(
          'Sign-up is closed on this server. Ask the restaurant owner to create your account.',
        );
      }
      const restaurant = await tx.restaurant.create({
        data: {
          // Roles below are created straight from the RestroFlow defaults.
          rolePresetVersion: ROLE_PRESET_VERSION,
          name: dto.restaurantName,
          currency: region?.currency,
          timezone: region?.timezone,
        },
      });
      const branch = await tx.branch.create({
        data: {
          restaurantId: restaurant.id,
          isPrimary: true,
          name: dto.branchName,
          country: region?.country,
          taxRegime: region?.taxRegime,
          taxMode: region && TAX_REGIME_PRESETS[region.taxRegime].defaultMode,
        },
      });

      let ownerRoleId = '';
      for (const roleName of STAFF_ROLES) {
        const role = await tx.role.create({
          data: {
            restaurantId: restaurant.id,
            name: roleName,
            label: ROLE_LABELS[roleName],
            retiredAt: RETIRED_STAFF_ROLES.includes(roleName)
              ? new Date()
              : null,
          },
        });
        if (roleName === 'OWNER') ownerRoleId = role.id;

        const grantedKeys = DEFAULT_ROLE_PERMISSIONS[roleName];
        await tx.rolePermission.createMany({
          data: grantedKeys
            .map((key) => permissionByKey.get(key))
            .filter((p): p is NonNullable<typeof p> => Boolean(p))
            .map((permission) => ({
              roleId: role.id,
              permissionId: permission.id,
            })),
        });
      }

      const user = await tx.user.create({
        data: {
          restaurantId: restaurant.id,
          roleId: ownerRoleId,
          name: dto.ownerName,
          email: dto.email,
          passwordHash,
        },
        include: permissionInclude,
      });

      await tx.userBranch.create({
        data: { userId: user.id, branchId: branch.id },
      });

      return user;
    });

    if (!hasRestaurant) this.setupToken.invalidate();
    return this.issueSession(owner);
  }

  /** What the sign-up UI may know. Reveals nothing about the restaurant. */
  async signupState() {
    const isSetup = await this.hasAnyRestaurant();
    const publicSignup = multiTenantSignupAllowed();
    return {
      isSetup,
      signupOpen: !isSetup || publicSignup,
      setupTokenRequired: !isSetup,
    };
  }

  async hasAnyRestaurant(): Promise<boolean> {
    const restaurant = await this.prisma.restaurant.findFirst({
      select: { id: true },
    });
    return restaurant !== null;
  }

  async pinLogin(dto: PinLoginDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: dto.userId },
      include: permissionInclude,
    });

    if (!user || !user.isActive || !user.pinHash) {
      throw new UnauthorizedException('PIN login not available for this user');
    }
    // A 4-8 digit PIN must not be a way around the second factor.
    if (user.twoFactorEnabled) {
      throw new UnauthorizedException(
        'PIN login is off for accounts with two-factor authentication — sign in with your password',
      );
    }

    const wait = this.pinAttempts.retryAfterSeconds(user.id);
    if (wait > 0) {
      throw new HttpException(
        `Too many incorrect PINs. Try again in ${Math.ceil(wait / 60)} min, or sign in with your password.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const valid = await bcrypt.compare(dto.pin, user.pinHash);
    if (!valid) {
      this.pinAttempts.recordFailure(user.id);
      throw new UnauthorizedException('Incorrect PIN');
    }
    this.pinAttempts.reset(user.id);

    return this.issueSession(user);
  }

  /**
   * Public demo only (DEMO_MODE=true on the demo server; refused everywhere else). Signs a visitor in as the configured demo
   * user with no password. The session carries `demo: true`, which the demo guard uses to block anything dangerous.
   */
  async demoLogin() {
    if (process.env.DEMO_MODE !== 'true')
      throw new NotFoundException('Not found');
    const email = process.env.DEMO_USER_EMAIL;
    if (!email) throw new NotFoundException('The demo user is not configured');
    const user = await this.prisma.user.findFirst({
      where: { email, isActive: true },
      include: permissionInclude,
    });
    if (!user)
      throw new NotFoundException(
        'The demo is being reset. Please try again in a minute.',
      );
    const sessionUser = this.toSessionUser(user);
    const token = await this.jwt.signAsync(
      { sub: user.id, demo: true, ms: Date.now() },
      { expiresIn: '3h' },
    );
    return { token, user: sessionUser };
  }

  private async issueSession(
    user: Parameters<AuthService['toSessionUser']>[0],
    deviceId?: string,
  ) {
    const sessionUser = this.toSessionUser(user);
    // `did` binds the session to one phone: JwtStrategy refuses it once that phone is removed.
    const now = Date.now();
    // `act` (last activity) turns on the staff idle timeout; phones are exempt.
    const token = await this.jwt.signAsync(
      deviceId
        ? { sub: user.id, did: deviceId, ms: now }
        : { sub: user.id, ms: now, act: now },
    );
    return { token, user: sessionUser };
  }

  /** Signing out: this one session's token stops working, the account's other sessions go on. */
  async endSession(token: string) {
    const claims = await this.jwt
      .verifyAsync<{ sub: string; ms?: number; exp: number }>(token)
      .catch(() => null);
    if (typeof claims?.ms !== 'number') return; // already dead, or from before sessions had an issue time
    await this.prisma.revokedSession.deleteMany({
      where: { expiresAt: { lt: new Date() } },
    });
    await this.prisma.revokedSession.createMany({
      data: {
        userId: claims.sub,
        issuedAtMs: claims.ms,
        expiresAt: new Date(claims.exp * 1000),
      },
      skipDuplicates: true,
    });
  }

  /**
   * RestroFlow: the browser reports real user activity (keyboard, pointer, touch). Re-signs the
   * same session with a fresh `act`, keeping its issue time (revocation) and expiry (absolute
   * lifetime). Background polling never calls this, so an unattended screen still times out.
   * Returns null when the session has no idle timeout to extend.
   */
  async touchSession(token: string) {
    const claims = await this.jwt.verifyAsync<{
      sub: string;
      ms?: number;
      act?: number;
      exp: number;
    }>(token);
    if (typeof claims.act !== 'number') return null;
    const remaining = claims.exp - Math.floor(Date.now() / 1000);
    if (remaining <= 0) return null;
    const fresh = await this.jwt.signAsync(
      { sub: claims.sub, ms: claims.ms, act: Date.now() },
      { expiresIn: remaining },
    );
    return { token: fresh, maxAgeMs: remaining * 1000 };
  }
}
