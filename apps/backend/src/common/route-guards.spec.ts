import 'reflect-metadata';
import { globSync } from 'fs';
import { join, relative } from 'path';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';

// RestroFlow ALL-008: every API route is behind a guard unless it is on this
// reviewed list of deliberately public routes (guest pages, sign-in, webhooks
// that verify their own signature, health). A new unguarded route fails here.
const PUBLIC_ROUTES: string[] = [
  'GET  (app.controller.ts)',
  'GET /health (app.controller.ts)',
  'GET v1/auth/setup-status (auth/auth.controller.ts)',
  'GET v1/customer/session (modules/customer-accounts/customer-accounts.controller.ts)',
  'GET v1/downloads/go/:channel (modules/downloads/downloads.controller.ts)',
  'GET v1/downloads/stats (modules/downloads/downloads.controller.ts)',
  'GET v1/mobile/config (push/devices.controller.ts)',
  'GET v1/mobile/server-info (push/devices.controller.ts)',
  'GET v1/payment-gateways/return-status/:id (payment-gateways/gateway-payments.controller.ts)',
  'GET v1/public/bill/:token (modules/public/public-bill.controller.ts)',
  'GET v1/public/booking/availability (modules/public/public-booking.controller.ts)',
  'GET v1/public/buzzer/:token/poll (modules/paging/paging.controller.ts)',
  'GET v1/public/display/:token (modules/display/display.controller.ts)',
  'GET v1/public/kiosk/:kioskToken (modules/public/public-kiosk.controller.ts)',
  'GET v1/public/menu/:qrToken (modules/public/public-menu.controller.ts)',
  'GET v1/public/menu/:qrToken/session (modules/public/public-menu.controller.ts)',
  'GET v1/public/menu/:qrToken/status (modules/public/public-menu.controller.ts)',
  'GET v1/public/nfc/tap/:publicRef (modules/nfc/nfc.controller.ts)',
  'GET v1/public/ratings/status (modules/ratings/ratings.controller.ts)',
  'GET v1/public/reservations/:token (modules/public/public-reservations.controller.ts)',
  'GET v1/public/restaurant (modules/restaurant-profile/public-restaurant.controller.ts)',
  'GET v1/public/restaurant/menu (modules/restaurant-profile/public-restaurant.controller.ts)',
  'GET v1/public/takeaway/menu (modules/public/public-takeaway.controller.ts)',
  'GET v1/public/takeaway/status/:token (modules/public/public-takeaway.controller.ts)',
  'GET v1/public/track/:token (modules/public/public-track.controller.ts)',
  'POST v1/auth/demo-login (auth/auth.controller.ts)',
  'POST v1/auth/login (auth/auth.controller.ts)',
  'POST v1/auth/logout (auth/auth.controller.ts)',
  'POST v1/auth/pin-login (auth/auth.controller.ts)',
  'POST v1/auth/register (auth/auth.controller.ts)',
  'POST v1/customer/forgot-password (modules/customer-accounts/customer-accounts.controller.ts)',
  'POST v1/customer/login (modules/customer-accounts/customer-accounts.controller.ts)',
  'POST v1/customer/logout (modules/customer-accounts/customer-accounts.controller.ts)',
  'POST v1/customer/register (modules/customer-accounts/customer-accounts.controller.ts)',
  'POST v1/customer/reset-password (modules/customer-accounts/customer-accounts.controller.ts)',
  'POST v1/integration-hub/webhook/:restaurantId/:provider (integration-hub/integration-hub.webhook.controller.ts)',
  'POST v1/payment-gateways/webhook/:restaurantId/:provider/:mode (payment-gateways/gateway-payments.controller.ts)',
  'POST v1/public/booking (modules/public/public-booking.controller.ts)',
  'POST v1/public/buzzer/:token/ack (modules/paging/paging.controller.ts)',
  'POST v1/public/kiosk/:kioskToken/order (modules/public/public-kiosk.controller.ts)',
  'POST v1/public/menu/:qrToken/order (modules/public/public-menu.controller.ts)',
  'POST v1/public/menu/:qrToken/orders/:orderId/pay-cash (modules/public/public-menu.controller.ts)',
  'POST v1/public/menu/:qrToken/orders/:orderId/pay-online (modules/public/public-menu.controller.ts)',
  'POST v1/public/menu/:qrToken/request (modules/public/public-menu.controller.ts)',
  'POST v1/public/menu/:qrToken/session (modules/public/public-menu.controller.ts)',
  'POST v1/public/menu/:qrToken/session/scan (modules/public/public-menu.controller.ts)',
  'POST v1/public/ratings (modules/ratings/ratings.controller.ts)',
  'POST v1/public/reservations/:token/cancel (modules/public/public-reservations.controller.ts)',
  'POST v1/public/takeaway/order (modules/public/public-takeaway.controller.ts)',
  'POST v1/public/takeaway/status/:token/cancel (modules/public/public-takeaway.controller.ts)',
];

function unguardedRoutes(): string[] {
  const root = join(__dirname, '..');
  const out: string[] = [];
  for (const file of globSync('**/*.controller.ts', { cwd: root })) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require(join(root, file)) as Record<string, unknown>;
    for (const ctrl of Object.values(mod)) {
      if (typeof ctrl !== 'function') continue;
      const base = Reflect.getMetadata(PATH_METADATA, ctrl) as
        string | undefined;
      if (base === undefined) continue;
      const classGuards = Reflect.getMetadata(GUARDS_METADATA, ctrl) as
        unknown[] | undefined;
      const proto = (ctrl as { prototype: Record<string, unknown> }).prototype;
      for (const name of Object.getOwnPropertyNames(proto)) {
        const fn = proto[name];
        if (typeof fn !== 'function' || name === 'constructor') continue;
        const method = Reflect.getMetadata(METHOD_METADATA, fn) as
          RequestMethod | undefined;
        if (method === undefined) continue;
        const guards = Reflect.getMetadata(GUARDS_METADATA, fn) as
          unknown[] | undefined;
        if (classGuards?.length || guards?.length) continue;
        const path = Reflect.getMetadata(PATH_METADATA, fn) as string;
        out.push(
          `${RequestMethod[method]} ${base}/${path} (${relative(root, join(root, file))})`
            .replace(/\/+/g, '/')
            .replace(/\/ \(/, ' ('),
        );
      }
    }
  }
  return out.sort();
}

describe('route guards (ALL-008)', () => {
  it('every unguarded route is a reviewed public route', () => {
    expect(unguardedRoutes()).toEqual(PUBLIC_ROUTES);
  });
});
