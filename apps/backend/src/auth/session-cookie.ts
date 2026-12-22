import {
  BadRequestException,
  Injectable,
  type NestMiddleware,
} from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

export const DEFAULT_SESSION_COOKIE = 'nodedr_session';
export const SESSION_SLOT_COOKIE_PREFIX = 'nodedr_session_s_';
export const SESSION_SLOT_HEADER = 'x-restroflow-session-slot';
/** Opaque lowercase hex slot identifier (16–32 chars; frontend mints 24 hex chars / 96 bits). */
export const SESSION_SLOT_PATTERN = /^[0-9a-f]{16,32}$/;

export interface ParsedSessionSlot {
  slot: string | null;
  cookieName: string;
  invalid: boolean;
}

export function isCookieSecure(): boolean {
  return process.env.COOKIE_SECURE === 'true';
}

export function sessionCookieOptions(maxAgeMs?: number) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: isCookieSecure(),
    path: '/',
    ...(maxAgeMs !== undefined ? { maxAge: maxAgeMs } : {}),
  };
}

export function parseSessionSlot(raw: unknown): ParsedSessionSlot {
  if (raw === undefined) {
    return { slot: null, cookieName: DEFAULT_SESSION_COOKIE, invalid: false };
  }
  if (typeof raw !== 'string' || !SESSION_SLOT_PATTERN.test(raw)) {
    return { slot: null, cookieName: DEFAULT_SESSION_COOKIE, invalid: true };
  }
  return {
    slot: raw,
    cookieName: `${SESSION_SLOT_COOKIE_PREFIX}${raw}`,
    invalid: false,
  };
}

export function sessionCookieNameForSlot(slot: string | null): string {
  return slot ? `${SESSION_SLOT_COOKIE_PREFIX}${slot}` : DEFAULT_SESSION_COOKIE;
}

export function resolveRequestSessionCookie(req: {
  headers?: Record<string, unknown>;
}): ParsedSessionSlot {
  return parseSessionSlot(req.headers?.[SESSION_SLOT_HEADER]);
}

export function requireRequestSessionCookie(req: {
  headers?: Record<string, unknown>;
}): { slot: string | null; cookieName: string } {
  const parsed = resolveRequestSessionCookie(req);
  if (parsed.invalid) {
    throw new BadRequestException({
      message: 'Invalid session slot',
      code: 'INVALID_SESSION_SLOT',
    });
  }
  return { slot: parsed.slot, cookieName: parsed.cookieName };
}

export function extractCookieValue(
  cookieHeader: string | undefined,
  targetName: string,
): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    if (name !== targetName) continue;
    const raw = part.slice(idx + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Extracts the JWT strictly from the cookie matching the request's validated
 * session slot (or `nodedr_session` when no slot header is supplied).
 * Never falls back to another slot or to `nodedr_session` when a slot header
 * is present, and returns null for malformed slot headers.
 */
export function extractSessionToken(req: {
  headers?: Record<string, unknown>;
  cookies?: Record<string, string>;
}): string | null {
  const parsed = resolveRequestSessionCookie(req);
  if (parsed.invalid) return null;
  if (
    req.cookies &&
    Object.prototype.hasOwnProperty.call(req.cookies, parsed.cookieName)
  ) {
    const val = req.cookies[parsed.cookieName];
    return typeof val === 'string' && val.length > 0 ? val : null;
  }
  const rawHeader = req.headers?.cookie;
  if (typeof rawHeader === 'string') {
    const val = extractCookieValue(rawHeader, parsed.cookieName);
    return val && val.length > 0 ? val : null;
  }
  return null;
}

/**
 * Rejects malformed `X-RestroFlow-Session-Slot` headers early on every HTTP
 * route so no endpoint can accidentally accept or fall back from a bad slot.
 */
@Injectable()
export class SessionSlotValidationMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction) {
    const parsed = resolveRequestSessionCookie(req);
    if (parsed.invalid) {
      res.status(400).json({
        statusCode: 400,
        error: 'Bad Request',
        code: 'INVALID_SESSION_SLOT',
        message: 'Invalid session slot',
      });
      return;
    }
    next();
  }
}
