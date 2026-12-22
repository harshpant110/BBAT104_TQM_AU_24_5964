/* eslint-disable @typescript-eslint/unbound-method -- asserting on mock response methods */
import { BadRequestException } from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  DEFAULT_SESSION_COOKIE,
  SESSION_SLOT_COOKIE_PREFIX,
  SESSION_SLOT_HEADER,
  SessionSlotValidationMiddleware,
  extractCookieValue,
  extractSessionToken,
  parseSessionSlot,
  requireRequestSessionCookie,
  sessionCookieOptions,
} from './session-cookie';
import { AuthController } from './auth.controller';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { DemoGuardMiddleware } from '../demo/demo.module';
import {
  isRevoked,
  MAX_SESSION_COOKIES,
  staleSessionCookies,
} from './jwt.strategy';

const SLOT_A = 'a1b2c3d4e5f60718293a4b5c';
const SLOT_B = 'f0e1d2c3b4a5968778695a4b';
const COOKIE_A = `${SESSION_SLOT_COOKIE_PREFIX}${SLOT_A}`;
const COOKIE_B = `${SESSION_SLOT_COOKIE_PREFIX}${SLOT_B}`;

describe('staleSessionCookies', () => {
  const token = (claims: object) =>
    `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
  const named = (n: number) =>
    `${SESSION_SLOT_COOKIE_PREFIX}${String(n).padStart(24, '0')}`;

  it('drops idle and unreadable sign-ins, never the current or default cookie', () => {
    const now = Date.now();
    expect(
      staleSessionCookies(
        {
          [COOKIE_A]: token({ act: 0 }),
          [named(1)]: token({ act: now }),
          [named(2)]: token({ act: now - 31 * 60_000 }),
          [named(3)]: 'garbage',
          [DEFAULT_SESSION_COOKIE]: 'x',
          theme: 'x',
        },
        COOKIE_A,
      ).sort(),
    ).toEqual([named(2), named(3)]);
  });

  it('drops only the unreadable ones when the idle timeout is off', () => {
    process.env.STAFF_IDLE_TIMEOUT_MINUTES = '0';
    try {
      const jar = { [named(1)]: token({ act: 1 }), [named(2)]: 'garbage' };
      expect(staleSessionCookies(jar, COOKIE_A)).toEqual([named(2)]);
    } finally {
      delete process.env.STAFF_IDLE_TIMEOUT_MINUTES;
    }
  });

  it('keeps only the most recently used sign-ins', () => {
    const now = Date.now();
    const jar = Object.fromEntries(
      Array.from({ length: 14 }, (_, i) => [
        named(i),
        token({ act: now - i * 1000 }),
      ]),
    );
    const dropped = staleSessionCookies(jar, COOKIE_A);
    expect(dropped).toHaveLength(14 - (MAX_SESSION_COOKIES - 1));
    expect(dropped).not.toContain(named(0));
    expect(dropped).toContain(named(13));
  });
});

describe('session-cookie helpers', () => {
  it('defaults to nodedr_session when no slot header is present', () => {
    expect(parseSessionSlot(undefined)).toEqual({
      slot: null,
      cookieName: DEFAULT_SESSION_COOKIE,
      invalid: false,
    });
    expect(
      extractSessionToken({
        headers: {},
        cookies: { [DEFAULT_SESSION_COOKIE]: 'legacy-jwt' },
      }),
    ).toBe('legacy-jwt');
  });

  it('selects strictly the matching slot cookie and never falls back', () => {
    const cookies = {
      [DEFAULT_SESSION_COOKIE]: 'legacy-jwt',
      [COOKIE_A]: 'owner-jwt',
      [COOKIE_B]: 'cashier-jwt',
    };
    expect(
      extractSessionToken({
        headers: { [SESSION_SLOT_HEADER]: SLOT_A },
        cookies,
      }),
    ).toBe('owner-jwt');
    expect(
      extractSessionToken({
        headers: { [SESSION_SLOT_HEADER]: SLOT_B },
        cookies,
      }),
    ).toBe('cashier-jwt');
    // Missing slot cookie must NOT fall back to legacy or another slot.
    expect(
      extractSessionToken({
        headers: { [SESSION_SLOT_HEADER]: '111111111111111111111111' },
        cookies,
      }),
    ).toBeNull();
  });

  it.each([
    '',
    'short',
    'a'.repeat(33),
    'A1B2C3D4E5F60718293A4B5C',
    'nodedr_session',
    '../admin',
    `${SLOT_A}; Path=/`,
    `${SLOT_A} `,
    'owner-session',
    ['a1b2c3d4e5f60718293a4b5c', 'f0e1d2c3b4a5968778695a4b'],
  ])('rejects invalid session slot %p safely', (badSlot) => {
    expect(parseSessionSlot(badSlot).invalid).toBe(true);
    expect(
      extractSessionToken({
        headers: { [SESSION_SLOT_HEADER]: badSlot },
        cookies: {
          [DEFAULT_SESSION_COOKIE]: 'legacy-jwt',
          [COOKIE_A]: 'owner-jwt',
        },
      }),
    ).toBeNull();
    expect(() =>
      requireRequestSessionCookie({
        headers: { [SESSION_SLOT_HEADER]: badSlot },
      }),
    ).toThrow(BadRequestException);
  });

  it('extracts exact cookie values and handles malformed URI encoding', () => {
    const header = `${COOKIE_A}=owner%2Ejwt; ${COOKIE_B}=cashier-jwt; bad=%E0%A4%A`;
    expect(extractCookieValue(header, COOKIE_A)).toBe('owner.jwt');
    expect(extractCookieValue(header, COOKIE_B)).toBe('cashier-jwt');
    expect(extractCookieValue(header, 'bad')).toBeNull();
    expect(extractCookieValue(header, 'nodedr_session')).toBeNull();
  });

  it('keeps HttpOnly, SameSite=Lax, path=/, and env-driven Secure flag', () => {
    const prev = process.env.COOKIE_SECURE;
    try {
      delete process.env.COOKIE_SECURE;
      expect(sessionCookieOptions(1000)).toEqual({
        httpOnly: true,
        sameSite: 'lax',
        secure: false,
        path: '/',
        maxAge: 1000,
      });
      process.env.COOKIE_SECURE = 'true';
      expect(sessionCookieOptions().secure).toBe(true);
    } finally {
      if (prev === undefined) delete process.env.COOKIE_SECURE;
      else process.env.COOKIE_SECURE = prev;
    }
  });

  it('middleware rejects malformed slot headers with 400 INVALID_SESSION_SLOT', () => {
    const mw = new SessionSlotValidationMiddleware();
    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    } as unknown as Response;
    const next = jest.fn();
    mw.use(
      { headers: { [SESSION_SLOT_HEADER]: 'not-hex!' } } as unknown as Request,
      res,
      next,
    );
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'INVALID_SESSION_SLOT' }),
    );
    expect(next).not.toHaveBeenCalled();

    mw.use(
      { headers: { [SESSION_SLOT_HEADER]: SLOT_A } } as unknown as Request,
      res,
      next,
    );
    expect(next).toHaveBeenCalledTimes(1);
  });
});

describe('AuthController per-tab cookie isolation', () => {
  const makeRes = () =>
    ({
      cookie: jest.fn(),
      clearCookie: jest.fn(),
    }) as unknown as Response & { cookie: jest.Mock; clearCookie: jest.Mock };

  it('issues independent cookies per tab slot and logs out only the active slot', async () => {
    const authService = {
      login: jest
        .fn()
        .mockResolvedValueOnce({
          token: 'owner-tok',
          user: { id: 'u1', roleName: 'OWNER' },
        })
        .mockResolvedValueOnce({
          token: 'cashier-tok',
          user: { id: 'u2', roleName: 'CASHIER' },
        }),
      touchSession: jest.fn().mockResolvedValueOnce({
        token: 'cashier-refreshed',
        maxAgeMs: 60_000,
      }),
      changeOwnPassword: jest.fn().mockResolvedValueOnce({
        token: 'owner-new-tok',
        user: { id: 'u1', roleName: 'OWNER' },
      }),
    };
    const controller = new AuthController(authService as never, {} as never);

    const resA = makeRes();
    await controller.login(
      { email: 'owner@test', password: 'pw' },
      { headers: { [SESSION_SLOT_HEADER]: SLOT_A } } as unknown as Request,
      resA,
    );
    expect(resA.cookie).toHaveBeenCalledWith(
      COOKIE_A,
      'owner-tok',
      expect.objectContaining({ httpOnly: true, sameSite: 'lax', path: '/' }),
    );

    const resB = makeRes();
    await controller.login(
      { email: 'cashier@test', password: 'pw' },
      { headers: { [SESSION_SLOT_HEADER]: SLOT_B } } as unknown as Request,
      resB,
    );
    expect(resB.cookie).toHaveBeenCalledWith(
      COOKIE_B,
      'cashier-tok',
      expect.objectContaining({ httpOnly: true, sameSite: 'lax', path: '/' }),
    );

    // Logout Tab B clears ONLY Tab B's cookie.
    const resLogoutB = makeRes();
    controller.logout(
      { headers: { [SESSION_SLOT_HEADER]: SLOT_B } } as unknown as Request,
      resLogoutB,
    );
    expect(resLogoutB.clearCookie).toHaveBeenCalledTimes(1);
    expect(resLogoutB.clearCookie).toHaveBeenCalledWith(
      COOKIE_B,
      expect.objectContaining({ httpOnly: true, sameSite: 'lax', path: '/' }),
    );

    // Activity ping refreshes ONLY the requesting tab's slot cookie.
    const resActB = makeRes();
    await controller.activity(
      {
        headers: { [SESSION_SLOT_HEADER]: SLOT_B },
        cookies: { [COOKIE_A]: 'owner-tok', [COOKIE_B]: 'cashier-tok' },
      } as unknown as Request,
      resActB,
    );
    expect(authService.touchSession).toHaveBeenCalledWith('cashier-tok');
    expect(resActB.cookie).toHaveBeenCalledWith(
      COOKIE_B,
      'cashier-refreshed',
      expect.objectContaining({ httpOnly: true, maxAge: 60_000 }),
    );

    // Password change rotates only the active slot cookie; older tokens are revoked via sessionsValidFrom.
    const resPwA = makeRes();
    await controller.changePassword(
      { id: 'u1' } as never,
      { currentPassword: 'old', newPassword: 'new-password-1' },
      { headers: { [SESSION_SLOT_HEADER]: SLOT_A } } as unknown as Request,
      resPwA,
    );
    expect(resPwA.cookie).toHaveBeenCalledWith(
      COOKIE_A,
      'owner-new-tok',
      expect.objectContaining({ httpOnly: true }),
    );
    const revokedAt = new Date('2026-12-21T10:00:00.500Z');
    expect(isRevoked(revokedAt.getTime() - 1000, revokedAt)).toBe(true);
    expect(isRevoked(revokedAt.getTime() + 10, revokedAt)).toBe(false);
  });
});

describe('RealtimeGateway per-tab session isolation', () => {
  const makeGateway = (
    users: Record<
      string,
      {
        id: string;
        restaurantId: string;
        isActive: boolean;
        sessionsValidFrom: Date | null;
      }
    >,
  ) => {
    const jwt = {
      verify: jest.fn((token: string) => {
        if (token === 'owner-tok') return { sub: 'owner', ms: 1000 };
        if (token === 'cashier-tok') return { sub: 'cashier', ms: 1000 };
        throw new Error('bad token');
      }),
    };
    const prisma = {
      revokedSession: { findUnique: jest.fn(() => Promise.resolve(null)) },
      user: {
        findUnique: jest.fn(({ where: { id } }: { where: { id: string } }) =>
          Promise.resolve(users[id] ?? null),
        ),
      },
    };
    const branchAccess = {
      assertAccess: jest.fn().mockResolvedValue(undefined),
    };
    return new RealtimeGateway(
      jwt as never,
      prisma as never,
      branchAccess as never,
    );
  };

  const makeSocket = (
    cookie: string,
    auth: Record<string, unknown>,
    headers: Record<string, unknown> = {},
  ) => ({
    handshake: {
      auth,
      query: { branchId: 'b1' },
      headers: { cookie, ...headers },
    },
    join: jest.fn().mockResolvedValue(undefined),
    disconnect: jest.fn(),
  });

  it('joins each tab socket strictly to its own authenticated user room', async () => {
    const gw = makeGateway({
      owner: {
        id: 'owner',
        restaurantId: 'r1',
        isActive: true,
        sessionsValidFrom: null,
      },
      cashier: {
        id: 'cashier',
        restaurantId: 'r1',
        isActive: true,
        sessionsValidFrom: null,
      },
    });
    const cookie = `${COOKIE_A}=owner-tok; ${COOKIE_B}=cashier-tok`;

    const sockA = makeSocket(cookie, { sessionSlot: SLOT_A });
    const sockB = makeSocket(cookie, { sessionSlot: SLOT_B });
    await gw.handleConnection(sockA as never);
    await gw.handleConnection(sockB as never);

    expect(sockA.join).toHaveBeenCalledWith('branch:b1');
    expect(sockA.join).toHaveBeenCalledWith('user:owner');
    expect(sockA.join).not.toHaveBeenCalledWith('user:cashier');
    expect(sockA.disconnect).not.toHaveBeenCalled();

    expect(sockB.join).toHaveBeenCalledWith('branch:b1');
    expect(sockB.join).toHaveBeenCalledWith('user:cashier');
    expect(sockB.join).not.toHaveBeenCalledWith('user:owner');
    expect(sockB.disconnect).not.toHaveBeenCalled();
  });

  it('disconnects sockets with invalid, conflicting, missing, or revoked slot cookies', async () => {
    const gw = makeGateway({
      owner: {
        id: 'owner',
        restaurantId: 'r1',
        isActive: true,
        sessionsValidFrom: new Date(5000),
      },
    });
    const cookie = `${DEFAULT_SESSION_COOKIE}=cashier-tok; ${COOKIE_A}=owner-tok`;

    const badSlot = makeSocket(cookie, { sessionSlot: '../bad' });
    await gw.handleConnection(badSlot as never);
    expect(badSlot.disconnect).toHaveBeenCalledWith(true);

    const conflict = makeSocket(
      cookie,
      { sessionSlot: SLOT_A },
      { [SESSION_SLOT_HEADER]: SLOT_B },
    );
    await gw.handleConnection(conflict as never);
    expect(conflict.disconnect).toHaveBeenCalledWith(true);

    const missing = makeSocket(cookie, { sessionSlot: SLOT_B });
    await gw.handleConnection(missing as never);
    expect(missing.disconnect).toHaveBeenCalledWith(true);

    const revoked = makeSocket(cookie, { sessionSlot: SLOT_A });
    await gw.handleConnection(revoked as never);
    expect(revoked.disconnect).toHaveBeenCalledWith(true);
  });
});

describe('DemoGuardMiddleware slot cookie support', () => {
  const prev = process.env.DEMO_MODE;
  afterEach(() => {
    if (prev === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = prev;
  });

  it('blocks restricted mutations inside a demo slot cookie', () => {
    process.env.DEMO_MODE = 'true';
    const jwt = { verify: jest.fn().mockReturnValue({ demo: true }) };
    const mw = new DemoGuardMiddleware(jwt as never);
    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    } as unknown as Response;
    const next = jest.fn();

    mw.use(
      {
        method: 'POST',
        originalUrl: '/api/v1/users',
        headers: {
          [SESSION_SLOT_HEADER]: SLOT_A,
          cookie: `${COOKIE_A}=demo-jwt`,
        },
      } as unknown as Request,
      res,
      next,
    );
    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });
});
