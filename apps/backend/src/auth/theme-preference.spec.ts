/* eslint-disable @typescript-eslint/unbound-method, @typescript-eslint/no-unsafe-assignment -- hand-built Prisma fake, guard metadata read from the prototype */
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import {
  DEFAULT_THEME_PREFERENCE,
  THEME_PREFERENCES,
  normalizeThemePreference,
  updateThemePreferenceSchema,
  type SessionUser,
} from '@nodedr-restaurant/types';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import type { AuditService } from '../audit/audit.service';
import type { PrismaService } from '../prisma/prisma.service';

type FakeUser = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  isActive: boolean;
  themePreference: string;
  dashboardPrefs: Record<string, unknown> | null;
};

function makeHarness(initialUsers: FakeUser[]) {
  const users = new Map(initialUsers.map((u) => [u.id, { ...u }]));
  const auditCalls: unknown[] = [];

  const prisma = {
    user: {
      findUnique: jest.fn(({ where: { id } }) => {
        const u = users.get(id);
        return Promise.resolve(u ? { ...u } : null);
      }),
      findUniqueOrThrow: jest.fn(({ where: { id } }) => {
        const u = users.get(id);
        if (!u) throw new Error('Not found');
        return Promise.resolve({ ...u });
      }),
      update: jest.fn(({ where: { id }, data }) => {
        const u = users.get(id);
        if (!u) throw new Error('Not found');
        const next = { ...u, ...data };
        users.set(id, next);
        return Promise.resolve({ ...next });
      }),
    },
  } as unknown as PrismaService;

  const audit = {
    record: jest.fn((entry: unknown) => {
      auditCalls.push(entry);
      return Promise.resolve();
    }),
  } as unknown as AuditService;

  const service = new AuthService(
    prisma,
    {} as never,
    {} as never,
    {} as never,
    audit,
  );
  const controller = new AuthController(service, {} as never);

  return { users, auditCalls, prisma, audit, service, controller };
}

function makeSessionUser(id: string): SessionUser {
  return {
    id,
    restaurantId: 'rest-1',
    name: `User ${id}`,
    roleId: 'role-1',
    roleName: 'WAITER',
    permissions: [],
    emergencyAccess: null,
  };
}

describe('Per-user theme preferences', () => {
  it('accepts all five supported theme values', () => {
    expect(THEME_PREFERENCES).toEqual([
      'default-light',
      'midnight-dark',
      'ocean-blue',
      'emerald-green',
      'violet',
    ]);
    for (const theme of THEME_PREFERENCES) {
      expect(normalizeThemePreference(theme)).toBe(theme);
    }
    expect(normalizeThemePreference('neon-pink')).toBe(
      DEFAULT_THEME_PREFERENCE,
    );
    expect(normalizeThemePreference(null)).toBe(DEFAULT_THEME_PREFERENCE);
    expect(DEFAULT_THEME_PREFERENCE).toBe('midnight-dark');
  });

  it('persists preferences independently per user without altering unrelated fields', async () => {
    const { users, auditCalls, controller } = makeHarness([
      {
        id: 'user-a',
        name: 'Alice',
        email: 'a@test.local',
        phone: '111',
        isActive: true,
        themePreference: 'default-light',
        dashboardPrefs: { window: '7d' },
      },
      {
        id: 'user-b',
        name: 'Bob',
        email: 'b@test.local',
        phone: '222',
        isActive: true,
        themePreference: 'emerald-green',
        dashboardPrefs: { window: '30d' },
      },
    ]);

    const resA = await controller.updateThemePreference(
      makeSessionUser('user-a'),
      {
        themePreference: 'ocean-blue',
        themeMode: 'dark',
      },
    );
    expect(resA).toEqual({ themePreference: 'ocean-blue', themeMode: 'dark' });

    // User A updated; User B and User A's profile/dashboardPrefs stay untouched.
    expect(users.get('user-a')?.themePreference).toBe('ocean-blue');
    expect(users.get('user-a')?.name).toBe('Alice');
    expect(users.get('user-a')?.phone).toBe('111');
    expect(users.get('user-a')?.dashboardPrefs).toEqual({ window: '7d' });
    expect(users.get('user-b')?.themePreference).toBe('emerald-green');
    expect(auditCalls).toHaveLength(1);
    expect(auditCalls[0]).toMatchObject({
      userId: 'user-a',
      action: 'user.theme_updated',
      entityId: 'user-a',
      metadata: { self: true, themePreference: 'ocean-blue' },
    });

    // Updating to the same theme does not emit duplicate audit rows.
    await controller.updateThemePreference(makeSessionUser('user-a'), {
      themePreference: 'ocean-blue',
      themeMode: 'dark',
    });
    expect(auditCalls).toHaveLength(1);

    // Reading returns each user's own preference independently.
    expect(
      await controller.getThemePreference(makeSessionUser('user-a')),
    ).toEqual({
      themePreference: 'ocean-blue',
      themeMode: 'dark',
    });
    expect(
      await controller.getThemePreference(makeSessionUser('user-b')),
    ).toEqual({
      themePreference: 'emerald-green',
      themeMode: null,
    });
  });

  it('rejects invalid theme values and extra fields such as client-supplied userId', () => {
    const pipe = new ZodValidationPipe(updateThemePreferenceSchema);
    const meta = { type: 'body' as const };
    expect(() =>
      pipe.transform({ themePreference: 'invalid-theme' }, meta),
    ).toThrow(BadRequestException);
    expect(() =>
      pipe.transform({ themePreference: 'violet', userId: 'user-b' }, meta),
    ).toThrow(BadRequestException);
    expect(pipe.transform({ themePreference: 'midnight-dark' }, meta)).toEqual({
      themePreference: 'midnight-dark',
      themeMode: null,
    });
  });

  it('falls back safely when a stored theme value is invalid and rejects inactive users', async () => {
    const { service } = makeHarness([
      {
        id: 'user-corrupt',
        name: 'Corrupt',
        email: 'c@test.local',
        phone: null,
        isActive: true,
        themePreference: 'legacy-unknown',
        dashboardPrefs: null,
      },
      {
        id: 'user-inactive',
        name: 'Inactive',
        email: 'i@test.local',
        phone: null,
        isActive: false,
        themePreference: 'ocean-blue',
        dashboardPrefs: null,
      },
    ]);

    expect(await service.getOwnThemePreference('user-corrupt')).toEqual({
      themePreference: DEFAULT_THEME_PREFERENCE,
      themeMode: null,
    });
    expect(await service.ownProfile('user-corrupt')).toMatchObject({
      themePreference: DEFAULT_THEME_PREFERENCE,
    });
    await expect(
      service.updateOwnThemePreference('user-inactive', {
        themePreference: 'violet',
        themeMode: null,
      }),
    ).rejects.toThrow(UnauthorizedException);
    await expect(
      service.getOwnThemePreference('user-inactive'),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('protects theme preference routes with JwtAuthGuard', () => {
    const getGuards = Reflect.getMetadata(
      '__guards__',
      AuthController.prototype.getThemePreference,
    ) as unknown[];
    const patchGuards = Reflect.getMetadata(
      '__guards__',
      AuthController.prototype.updateThemePreference,
    ) as unknown[];
    expect(getGuards?.length).toBeGreaterThan(0);
    expect(patchGuards?.length).toBeGreaterThan(0);
  });
});
