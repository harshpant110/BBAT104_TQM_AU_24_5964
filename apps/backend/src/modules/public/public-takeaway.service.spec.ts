import { takeawayStage } from './public-takeaway.service';

describe('takeawayStage', () => {
  const st = (status: string, acceptance: string, kots: string[]) =>
    takeawayStage({
      status,
      acceptance,
      kots: kots.map((s) => ({ status: s })),
    });

  it('says what the guest is waiting for, from server state only', () => {
    expect(st('OPEN', 'PENDING', [])).toBe('AWAITING_CONFIRMATION');
    expect(st('OPEN', 'REJECTED', [])).toBe('DECLINED');
    expect(st('CANCELLED', 'ACCEPTED', ['NEW'])).toBe('CANCELLED');
    expect(st('OPEN', 'ACCEPTED', ['NEW'])).toBe('RECEIVED');
    expect(st('OPEN', 'NOT_REQUIRED', ['NEW', 'PREPARING'])).toBe('PREPARING');
    expect(st('OPEN', 'ACCEPTED', ['READY', 'CANCELLED'])).toBe('READY');
    expect(st('PAID', 'ACCEPTED', ['SERVED', 'READY'])).toBe('READY');
    expect(st('PAID', 'ACCEPTED', ['SERVED'])).toBe('COLLECTED');
  });
});
