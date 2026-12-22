import {
  ACTIVE_STAFF_ROLES,
  DEFAULT_ROLE_PERMISSIONS,
  RETIRED_ROLE_SUCCESSOR,
  RETIRED_STAFF_ROLES,
  ROLE_LABELS,
  EMERGENCY_ELIGIBLE_PERMISSIONS,
  MANAGER_TIER_PERMISSIONS,
  OWNER_LOCKED_PERMISSIONS,
  OWNER_RESERVED_PERMISSIONS,
  PERMISSIONS,
  permissionSatisfied,
  type SessionUser,
} from '@nodedr-restaurant/types';
import {
  assertMayGrantKeys,
  assertNotOwnerSelfService,
  assertRoleAssignable,
  assertRolePermissionsAllowed,
  isTopAuthority,
  mayManageRole,
} from './privilege-ceiling';
import {
  effectivePermissions,
  emergencyAccessView,
} from '../auth/effective-permissions';

const session = (roleName: string, permissions: string[]): SessionUser => ({
  id: 'u',
  restaurantId: 'r',
  name: 'n',
  roleId: 'x',
  roleName,
  permissions,
});
const role = (name: string, keys: readonly string[]) => ({
  name,
  permissions: keys.map((k) => ({ permission: { key: k } })),
});
const D = DEFAULT_ROLE_PERMISSIONS;
const owner = session('OWNER', D.OWNER);
const manager = session('RESTAURANT_MANAGER', D.RESTAURANT_MANAGER);
const TEAM = ['CASHIER', 'WAITER', 'CHEF', 'KITCHEN_STAFF'] as const;

describe('RestroFlow default role permissions', () => {
  it('every default key exists', () => {
    const keys = new Set<string>(PERMISSIONS.map((p) => p.key));
    for (const grants of Object.values(D)) {
      for (const k of grants) expect(keys.has(k)).toBe(true);
    }
  });

  it('the Owner holds no everyday operational permission', () => {
    for (const k of [
      'orders.create',
      'orders.edit',
      'orders.accept',
      'orders.cancel',
      'orders.view.all',
      'bills.print',
      'discounts.apply',
      'refunds.process',
      'kds.manage',
      'tables.manage',
      'table.session',
      'reservations.manage',
      'customers.manage',
    ]) {
      expect(permissionSatisfied(D.OWNER, k)).toBe(false);
    }
  });

  it('the Owner holds every lock-out-protected permission', () => {
    for (const k of OWNER_LOCKED_PERMISSIONS) expect(D.OWNER).toContain(k);
  });

  it('Owner-only permissions are held by no other active role', () => {
    for (const r of ['RESTAURANT_MANAGER', ...TEAM] as const) {
      for (const k of OWNER_RESERVED_PERMISSIONS) {
        expect(D[r]).not.toContain(k);
      }
    }
  });

  it('no role is granted orders.delete (financial records are not deleted)', () => {
    for (const grants of Object.values(D)) {
      expect(grants).not.toContain('orders.delete');
    }
  });

  it('only Owner and Manager can manage staff accounts', () => {
    for (const r of TEAM) expect(D[r]).not.toContain('users.manage');
    expect(D.RESTAURANT_MANAGER).toContain('users.manage');
    expect(D.OWNER).toContain('users.manage');
  });

  it('Cashier (with accountant duties) has no owner-level financial reports or payroll', () => {
    expect(permissionSatisfied(D.CASHIER, 'reports.financial.view')).toBe(
      false,
    );
    expect(permissionSatisfied(D.CASHIER, 'payroll.manage')).toBe(false);
    expect(permissionSatisfied(D.CASHIER, 'pettycash.manage')).toBe(true);
  });

  it('Manager has no P&L, payroll, roles or critical settings', () => {
    for (const k of [
      'reports.financial.view',
      'payroll.manage',
      'roles.manage',
      'settings.manage',
      'users.manage.managers',
    ]) {
      expect(permissionSatisfied(D.RESTAURANT_MANAGER, k)).toBe(false);
    }
  });

  it('Waiters see only their own orders; Kitchen sees no prices, payments or customers', () => {
    expect(D.WAITER).not.toContain('orders.view.all');
    for (const k of [
      'bills.print',
      'customers.manage',
      'orders.create',
      'dashboard.sales.view',
      'reports.access',
    ]) {
      expect(permissionSatisfied(D.KITCHEN_STAFF, k)).toBe(false);
      expect(permissionSatisfied(D.CHEF, k)).toBe(false);
    }
  });

  it('emergency access never covers management, security or deletion', () => {
    for (const k of [
      ...OWNER_RESERVED_PERMISSIONS,
      ...MANAGER_TIER_PERMISSIONS,
      'orders.delete',
      'discounts.unlimited',
      'settings.manage',
      'audit_log.view',
    ]) {
      expect(EMERGENCY_ELIGIBLE_PERMISSIONS as readonly string[]).not.toContain(
        k,
      );
    }
  });
});

describe('RestroFlow staff account hierarchy', () => {
  it('Owner can manage Manager and team roles', () => {
    expect(isTopAuthority(owner)).toBe(true);
    expect(
      mayManageRole(owner, role('RESTAURANT_MANAGER', D.RESTAURANT_MANAGER)),
    ).toBe(true);
    for (const r of TEAM)
      expect(mayManageRole(owner, role(r, D[r]))).toBe(true);
  });

  it('Manager can manage Cashier, Waiter and Kitchen accounts', () => {
    for (const r of TEAM) {
      expect(mayManageRole(manager, role(r, D[r]))).toBe(true);
    }
  });

  it('Manager cannot create or manage Owners or other Managers', () => {
    expect(mayManageRole(manager, role('OWNER', D.OWNER))).toBe(false);
    expect(
      mayManageRole(manager, role('RESTAURANT_MANAGER', D.RESTAURANT_MANAGER)),
    ).toBe(false);
  });

  it('Manager cannot grant permissions it does not hold', () => {
    expect(() => assertMayGrantKeys(manager, ['payroll.manage'])).toThrow();
  });

  it('team roles cannot manage anyone', () => {
    for (const r of TEAM) {
      const actor = session(r, D[r]);
      expect(isTopAuthority(actor)).toBe(false);
    }
  });
});

describe('role permission rules', () => {
  it('Owner role must keep its locked permissions', () => {
    expect(() =>
      assertRolePermissionsAllowed(
        'OWNER',
        D.OWNER.filter((k) => k !== 'roles.manage'),
      ),
    ).toThrow(/must keep/);
    expect(() => assertRolePermissionsAllowed('OWNER', D.OWNER)).not.toThrow();
  });

  it('Owner role cannot permanently take operational permissions', () => {
    expect(() =>
      assertRolePermissionsAllowed('OWNER', [...D.OWNER, 'orders.create']),
    ).toThrow(/emergency access/);
  });

  it('Owner-only permissions cannot go on another role', () => {
    expect(() =>
      assertRolePermissionsAllowed('RESTAURANT_MANAGER', ['roles.manage']),
    ).toThrow(/Only the Owner/);
  });

  it('only Owner and Manager roles may hold users.manage', () => {
    expect(() =>
      assertRolePermissionsAllowed('CASHIER', ['users.manage']),
    ).toThrow(/Owner and Manager/);
    expect(() =>
      assertRolePermissionsAllowed('CUSTOM_SUPERVISOR', ['users.manage']),
    ).toThrow(/Owner and Manager/);
    expect(() =>
      assertRolePermissionsAllowed('RESTAURANT_MANAGER', D.RESTAURANT_MANAGER),
    ).not.toThrow();
  });
});

describe('emergency access in effective permissions', () => {
  const base = {
    role: { permissions: D.OWNER.map((k) => ({ permission: { key: k } })) },
  };
  const now = new Date('2026-12-16T12:00:00Z');
  const grant = (minutesLeft: number, keys: string[], ended = false) => ({
    id: 'g',
    permissions: keys,
    expiresAt: new Date(now.getTime() + minutesLeft * 60_000),
    endedAt: ended ? now : null,
  });

  it('adds the granted operational keys while live', () => {
    const p = effectivePermissions(
      { ...base, emergencyAccessGrants: [grant(30, ['orders.create'])] },
      now,
    );
    expect(p).toContain('orders.create');
    expect(
      emergencyAccessView(
        { emergencyAccessGrants: [grant(30, ['orders.create'])] },
        now,
      ),
    ).toMatchObject({ id: 'g', permissions: ['orders.create'] });
  });

  it('adds nothing once expired or ended', () => {
    for (const g of [
      grant(-1, ['orders.create']),
      grant(30, ['orders.create'], true),
    ]) {
      const p = effectivePermissions(
        { ...base, emergencyAccessGrants: [g] },
        now,
      );
      expect(p).not.toContain('orders.create');
      expect(emergencyAccessView({ emergencyAccessGrants: [g] }, now)).toBe(
        null,
      );
    }
  });

  it('ignores ineligible keys even if a stored row lists them', () => {
    const p = effectivePermissions(
      {
        ...base,
        emergencyAccessGrants: [
          grant(30, ['orders.delete', 'discounts.unlimited', 'kds.manage']),
        ],
      },
      now,
    );
    expect(p).toContain('kds.manage');
    expect(p).not.toContain('orders.delete');
    expect(p).not.toContain('discounts.unlimited');
  });

  it('is not applied when grants are not loaded (staff API keys)', () => {
    expect(effectivePermissions(base, now)).not.toContain('orders.create');
  });
});

describe('RestroFlow corrections (Harsh 2026-12-16 18:16)', () => {
  it('emergency access never includes discounts or refunds', () => {
    for (const k of [
      'discounts.apply',
      'discounts.unlimited',
      'refunds.process',
    ]) {
      expect(EMERGENCY_ELIGIBLE_PERMISSIONS as readonly string[]).not.toContain(
        k,
      );
    }
  });

  it('a retired role cannot be assigned; an active one can', () => {
    expect(() =>
      assertRoleAssignable({
        name: 'BARTENDER',
        label: 'Bartender',
        retiredAt: new Date(),
      }),
    ).toThrow(/retired/);
    expect(() =>
      assertRoleAssignable({ name: 'KITCHEN_STAFF', retiredAt: null }),
    ).not.toThrow();
  });
});

describe('RestroFlow phase 4 billing permissions', () => {
  it('waiters print bills but never take payment', () => {
    expect(D.WAITER).toContain('bills.print');
    expect(permissionSatisfied(D.WAITER, 'payments.collect')).toBe(false);
  });

  it('Cashier and Manager take payments; Owner and Kitchen do not', () => {
    expect(D.CASHIER).toContain('payments.collect');
    expect(D.RESTAURANT_MANAGER).toContain('payments.collect');
    expect(permissionSatisfied(D.OWNER, 'payments.collect')).toBe(false);
    expect(permissionSatisfied(D.KITCHEN_STAFF, 'payments.collect')).toBe(
      false,
    );
  });

  it('Cashier refunds within the limit and has no business dashboard', () => {
    expect(D.CASHIER).toContain('refunds.process');
    for (const k of [
      'refunds.approve',
      'orders.void',
      'orders.cancel.approve',
      'discounts.unlimited',
      'dashboard.sales.view',
      'reports.access',
      'reports.financial.view',
    ]) {
      expect(permissionSatisfied(D.CASHIER, k)).toBe(false);
    }
  });

  it('only Owner and Manager approve or void', () => {
    for (const k of [
      'orders.void',
      'refunds.approve',
      'orders.cancel.approve',
    ]) {
      expect(D.OWNER).toContain(k);
      expect(D.RESTAURANT_MANAGER).toContain(k);
      for (const r of TEAM) expect(D[r]).not.toContain(k);
    }
  });

  it('emergency access covers taking payments, never voids or approvals', () => {
    const e = EMERGENCY_ELIGIBLE_PERMISSIONS as readonly string[];
    expect(e).toContain('payments.collect');
    for (const k of [
      'orders.void',
      'refunds.approve',
      'orders.cancel.approve',
      'refunds.process',
    ]) {
      expect(e).not.toContain(k);
    }
  });
});

describe('RestroFlow six staff roles (Harsh 2026-12-19)', () => {
  it('exactly six active staff roles, Chef and Kitchen staff separate', () => {
    expect([...ACTIVE_STAFF_ROLES]).toEqual([
      'OWNER',
      'RESTAURANT_MANAGER',
      'CASHIER',
      'WAITER',
      'CHEF',
      'KITCHEN_STAFF',
    ]);
    expect(ACTIVE_STAFF_ROLES.map((r) => ROLE_LABELS[r])).toEqual([
      'Owner',
      'Manager',
      'Cashier',
      'Waiter',
      'Chef',
      'Kitchen staff',
    ]);
  });

  it('no customer or dine-in guest staff role exists', () => {
    for (const r of [...ACTIVE_STAFF_ROLES, ...RETIRED_STAFF_ROLES]) {
      expect(r).not.toMatch(/CUSTOMER|GUEST|DINE/);
    }
  });

  it('legacy roles are retired and map onto the agreed roles', () => {
    expect([...RETIRED_STAFF_ROLES].sort()).toEqual(
      [
        'ACCOUNTANT',
        'ADMINISTRATOR',
        'BARTENDER',
        'DELIVERY_STAFF',
        'INVENTORY_MANAGER',
        'STOCK_JOURNAL_MANAGER',
      ].sort(),
    );
    expect(RETIRED_ROLE_SUCCESSOR).toEqual({
      ADMINISTRATOR: 'RESTAURANT_MANAGER',
      BARTENDER: 'KITCHEN_STAFF',
      ACCOUNTANT: 'CASHIER',
      INVENTORY_MANAGER: 'RESTAURANT_MANAGER',
      STOCK_JOURNAL_MANAGER: 'RESTAURANT_MANAGER',
    });
  });

  it('Chef is Kitchen staff plus allergen declarations, never verification; only Manager holds allergens.review', () => {
    for (const k of D.KITCHEN_STAFF) expect(D.CHEF).toContain(k);
    expect(D.CHEF).toContain('allergens.manage');
    expect(D.KITCHEN_STAFF).not.toContain('allergens.manage');
    expect(D.RESTAURANT_MANAGER).toContain('allergens.review');
    for (const r of ACTIVE_STAFF_ROLES.filter(
      (x) => x !== 'RESTAURANT_MANAGER',
    )) {
      expect(D[r]).not.toContain('allergens.review');
    }
  });

  it('only the six roles can be assigned: retired and custom roles are refused', () => {
    for (const r of ACTIVE_STAFF_ROLES) {
      expect(() =>
        assertRoleAssignable({ name: r, retiredAt: null }),
      ).not.toThrow();
    }
    for (const r of RETIRED_STAFF_ROLES) {
      expect(() =>
        assertRoleAssignable({ name: r, retiredAt: new Date() }),
      ).toThrow(/retired/);
      // Even a retired role whose retiredAt was cleared by hand stays unassignable.
      expect(() =>
        assertRoleAssignable({ name: r, retiredAt: null }),
      ).toThrow();
    }
    expect(() =>
      assertRoleAssignable({ name: 'SOUS_CHEF', retiredAt: null }),
    ).toThrow();
  });

  it('the Owner does not clock in or request leave; staff do', () => {
    expect(() => assertNotOwnerSelfService(owner, 'clock in')).toThrow(
      /Owner does not clock in/,
    );
    for (const r of ['RESTAURANT_MANAGER', ...TEAM] as const) {
      expect(() =>
        assertNotOwnerSelfService(session(r, D[r]), 'clock in'),
      ).not.toThrow();
    }
  });
});
