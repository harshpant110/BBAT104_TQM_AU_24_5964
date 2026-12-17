import { idleTimeoutMs, isIdleExpired, isRevoked } from './jwt.strategy';

describe('isRevoked', () => {
  const at = new Date('2026-11-14T10:00:00.500Z');
  const ms = at.getTime();
  it('never revokes when no revocation was recorded', () => {
    expect(isRevoked(ms - 99999, null)).toBe(false);
    expect(isRevoked(undefined, undefined)).toBe(false);
  });
  it('revokes sessions issued before the change', () => {
    expect(isRevoked(ms - 3_600_000, at)).toBe(true);
    expect(isRevoked(ms - 1, at)).toBe(true);
  });
  it('keeps a sign-in made right after the change, even in the same second', () => {
    expect(isRevoked(ms + 1, at)).toBe(false);
    expect(isRevoked(ms + 300, at)).toBe(false); // same wall-clock second as the change
  });
  it('revokes a token with no issue time once a revocation exists', () => {
    expect(isRevoked(undefined, at)).toBe(true);
  });
});

describe('staff idle timeout', () => {
  const saved = process.env.STAFF_IDLE_TIMEOUT_MINUTES;
  afterEach(() => {
    if (saved === undefined) delete process.env.STAFF_IDLE_TIMEOUT_MINUTES;
    else process.env.STAFF_IDLE_TIMEOUT_MINUTES = saved;
  });
  const now = Date.UTC(2026, 11, 17, 12);
  it('defaults to 30 minutes', () => {
    delete process.env.STAFF_IDLE_TIMEOUT_MINUTES;
    expect(idleTimeoutMs()).toBe(30 * 60_000);
    expect(isIdleExpired(now - 29 * 60_000, now)).toBe(false);
    expect(isIdleExpired(now - 31 * 60_000, now)).toBe(true);
  });
  it('follows the setting, caps it at 12 hours, and 0 turns it off', () => {
    process.env.STAFF_IDLE_TIMEOUT_MINUTES = '5';
    expect(isIdleExpired(now - 6 * 60_000, now)).toBe(true);
    process.env.STAFF_IDLE_TIMEOUT_MINUTES = '99999';
    expect(idleTimeoutMs()).toBe(720 * 60_000);
    process.env.STAFF_IDLE_TIMEOUT_MINUTES = '0';
    expect(isIdleExpired(now - 999 * 60_000, now)).toBe(false);
  });
  it('falls back to the safe default on a bad value', () => {
    process.env.STAFF_IDLE_TIMEOUT_MINUTES = 'never';
    expect(idleTimeoutMs()).toBe(30 * 60_000);
    process.env.STAFF_IDLE_TIMEOUT_MINUTES = '-1';
    expect(idleTimeoutMs()).toBe(30 * 60_000);
  });
  it('never applies to a session without an activity stamp (paired phones)', () => {
    delete process.env.STAFF_IDLE_TIMEOUT_MINUTES;
    expect(isIdleExpired(undefined, now)).toBe(false);
  });
});
