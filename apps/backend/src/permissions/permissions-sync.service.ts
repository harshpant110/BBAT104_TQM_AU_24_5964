import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import {
  ACTIVE_STAFF_ROLES,
  DEFAULT_ROLE_PERMISSIONS,
  OWNER_LOCKED_PERMISSIONS,
  OWNER_RESERVED_PERMISSIONS,
  STAFF_ACCOUNT_ROLES,
  PERMISSIONS,
  RETIRED_STAFF_ROLES,
  ROLE_LABELS,
  ROLE_PRESET_VERSION,
  RETIRED_ROLE_SUCCESSOR,
  STAFF_ROLES,
  type StaffRole,
} from '@nodedr-restaurant/types';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

// A permission that is new in a release can also be granted to the role that
// should have it by default, but only at the moment it is first created - so an
// admin who later removes it is not overruled on the next restart.
const GRANT_WHEN_CREATED: Record<string, string[]> = {
  'delivery.rider': ['DELIVERY_STAFF'],
  'production.record': ['KITCHEN_STAFF', 'CHEF'],
  'production.post': [
    'KITCHEN_STAFF',
    'CHEF',
    'RESTAURANT_MANAGER',
    'INVENTORY_MANAGER',
  ],
  'production.report': ['RESTAURANT_MANAGER', 'INVENTORY_MANAGER'],
  'production.quality': ['CHEF', 'RESTAURANT_MANAGER', 'INVENTORY_MANAGER'],
  'nfc.manage': ['RESTAURANT_MANAGER'],
  'menu.price': ['RESTAURANT_MANAGER'],
  'table.session': ['RESTAURANT_MANAGER', 'CASHIER', 'WAITER'],
  'ratings.view': ['RESTAURANT_MANAGER'],
  'expenses.submit': ['CASHIER'],
  'users.manage.managers': ['OWNER'],
  'emergency.activate': ['OWNER'],
  'website.manage': ['OWNER', 'RESTAURANT_MANAGER'],
  // Phase 4 approvals: sensitive financial decisions stay with Owner and Manager.
  'orders.void': ['OWNER', 'RESTAURANT_MANAGER'],
  'refunds.approve': ['OWNER', 'RESTAURANT_MANAGER'],
  'orders.cancel.approve': ['OWNER', 'RESTAURANT_MANAGER'],
};

// RestroFlow keys that split an existing permission. When the key is first
// created, every role that already held the old permission gets the new one
// too, so existing roles (custom ones included) behave exactly as before
// until the Owner changes them. WAITER is excluded from order visibility on
// purpose: waiters see only their own orders.
const GRANT_TO_HOLDERS_WHEN_CREATED: Record<
  string,
  { holders: string; except?: string[] }
> = {
  'orders.view.all': { holders: 'orders.create', except: ['WAITER'] },
  'payroll.manage': { holders: 'staff.manage' },
  // Phase 4: taking payment was part of bills.print. Every role that could
  // print bills keeps taking payments, except Waiters (Cashiers settle bills).
  'payments.collect': { holders: 'bills.print', except: ['WAITER'] },
};

/**
 * Preset v3 (phase 4), applied once per restaurant: the Cashier role takes
 * refunds (within the refund limit) and loses the business dashboard, whose
 * place is taken by the till summary. Nothing else changes.
 */
const PRESET_V3: Partial<
  Record<StaffRole, { add: string[]; remove: string[] }>
> = {
  CASHIER: { add: ['refunds.process'], remove: ['dashboard.sales.view'] },
};

@Injectable()
export class PermissionsSyncService implements OnModuleInit {
  private readonly logger = new Logger(PermissionsSyncService.name);

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    await this.sync();
  }

  async sync() {
    const known = new Set(
      (await this.prisma.permission.findMany({ select: { key: true } })).map(
        (p) => p.key,
      ),
    );
    for (const permission of PERMISSIONS) {
      const row = await this.prisma.permission.upsert({
        where: { key: permission.key },
        update: { label: permission.label, category: permission.category },
        create: permission,
      });
      if (known.has(permission.key)) continue;
      const roleNames = GRANT_WHEN_CREATED[permission.key];
      if (roleNames) {
        const roles = await this.prisma.role.findMany({
          where: { name: { in: roleNames } },
          select: { id: true },
        });
        await this.prisma.rolePermission.createMany({
          data: roles.map((r) => ({ roleId: r.id, permissionId: row.id })),
          skipDuplicates: true,
        });
        this.logger.log(
          `Granted new permission ${permission.key} to ${roles.length} ${roleNames.join('/')} role(s)`,
        );
      }
      const split = GRANT_TO_HOLDERS_WHEN_CREATED[permission.key];
      if (split) {
        const roles = await this.prisma.role.findMany({
          where: {
            name: { notIn: split.except ?? [] },
            permissions: { some: { permission: { key: split.holders } } },
          },
          select: { id: true },
        });
        await this.prisma.rolePermission.createMany({
          data: roles.map((r) => ({ roleId: r.id, permissionId: row.id })),
          skipDuplicates: true,
        });
        this.logger.log(
          `Granted new permission ${permission.key} to ${roles.length} role(s) holding ${split.holders}`,
        );
      }
    }
    const allPermissions = await this.prisma.permission.findMany();

    await this.createMissingRoles(allPermissions);
    await this.applyRolePreset(allPermissions);
    await this.ensureOwnerLocks(allPermissions);
  }

  /**
   * Every system role exists in every restaurant. A role added in a later
   * release is created once with its default permissions (an existing role is
   * left exactly as the Owner set it); a retired one is created retired.
   */
  private async createMissingRoles(
    allPermissions: { id: string; key: string }[],
  ) {
    const idByKey = new Map(allPermissions.map((p) => [p.key, p.id]));
    const restaurants = await this.prisma.restaurant.findMany({
      select: { id: true },
    });
    for (const r of restaurants) {
      const existing = new Set(
        (
          await this.prisma.role.findMany({
            where: { restaurantId: r.id },
            select: { name: true },
          })
        ).map((x) => x.name),
      );
      for (const name of STAFF_ROLES) {
        if (existing.has(name)) continue;
        const role = await this.prisma.role.create({
          data: {
            restaurantId: r.id,
            name,
            label: ROLE_LABELS[name],
            retiredAt: RETIRED_STAFF_ROLES.includes(name) ? new Date() : null,
          },
        });
        await this.prisma.rolePermission.createMany({
          data: DEFAULT_ROLE_PERMISSIONS[name]
            .map((key) => idByKey.get(key))
            .filter((id): id is string => Boolean(id))
            .map((permissionId) => ({ roleId: role.id, permissionId })),
          skipDuplicates: true,
        });
        this.logger.log(`Created role ${name} for restaurant ${r.id}`);
      }
    }
  }

  /**
   * RestroFlow role preset, applied ONCE per restaurant (tracked by
   * Restaurant.rolePresetVersion): the five active roles get the RestroFlow
   * labels and default grants, the other system roles are marked retired
   * (their accounts and grants are untouched). The before/after grants are
   * written to the audit log. Later edits by the Owner are never overwritten.
   */
  private async applyRolePreset(allPermissions: { id: string; key: string }[]) {
    const idByKey = new Map(allPermissions.map((p) => [p.key, p.id]));
    const due = await this.prisma.restaurant.findMany({
      where: { rolePresetVersion: { lt: ROLE_PRESET_VERSION } },
      select: { id: true, rolePresetVersion: true },
    });
    for (const r of due) {
      await this.prisma.$transaction(async (tx) => {
        // Attributed to the first Owner so the entries are visible in the
        // restaurant's audit log (entries are scoped through their user);
        // metadata says the system made the change.
        const owner = await tx.user.findFirst({
          where: { restaurantId: r.id, role: { name: 'OWNER' } },
          orderBy: { createdAt: 'asc' },
          select: { id: true },
        });
        if (r.rolePresetVersion < 1) {
          await this.presetV1(tx, r.id, owner?.id ?? null, idByKey);
        }
        if (r.rolePresetVersion < 2) {
          await this.moveRetiredRoleAccounts(tx, r.id, owner?.id ?? null);
        }
        if (r.rolePresetVersion < 3) {
          await this.presetV3(tx, r.id, owner?.id ?? null, idByKey);
        }
        if (r.rolePresetVersion < 4) {
          await this.presetV4(tx, r.id, owner?.id ?? null, idByKey);
        }
        if (r.rolePresetVersion < 5) {
          await this.presetV5(tx, r.id, owner?.id ?? null, idByKey);
        }
        await tx.restaurant.update({
          where: { id: r.id },
          data: { rolePresetVersion: ROLE_PRESET_VERSION },
        });
      });
      this.logger.log(
        `Applied RestroFlow role preset v${ROLE_PRESET_VERSION} to restaurant ${r.id}`,
      );
    }
  }

  /**
   * Preset v2: accounts on a retired role move to its RestroFlow successor
   * (Chef and Bartender to Kitchen, Accountant to Cashier, Administrator and
   * the inventory roles to Manager). The account, its id, its history and
   * its per-user grants and denies are kept; only roleId changes. Each move
   * is audited with the old and new role.
   */
  private async moveRetiredRoleAccounts(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    ownerId: string | null,
  ) {
    const roles = await tx.role.findMany({
      where: { restaurantId },
      select: { id: true, name: true },
    });
    const idByName = new Map(roles.map((r) => [r.name, r.id]));
    for (const [from, to] of Object.entries(RETIRED_ROLE_SUCCESSOR)) {
      const fromId = idByName.get(from);
      const toId = to && idByName.get(to);
      if (!fromId || !toId) continue;
      const users = await tx.user.findMany({
        where: { restaurantId, roleId: fromId },
        select: { id: true },
      });
      if (!users.length) continue;
      await tx.user.updateMany({
        where: { id: { in: users.map((u) => u.id) } },
        data: { roleId: toId },
      });
      await tx.auditLog.createMany({
        data: users.map((u) => ({
          userId: ownerId,
          action: 'users.role_migrated',
          entity: 'User',
          entityId: u.id,
          metadata: {
            actor: 'system',
            presetVersion: 2,
            fromRole: from,
            toRole: to,
          },
        })),
      });
    }
  }

  private async presetV1(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    ownerId: string | null,
    idByKey: Map<string, string>,
  ) {
    const r = { id: restaurantId };
    const roles = await tx.role.findMany({
      where: { restaurantId: r.id },
      include: { permissions: { include: { permission: true } } },
    });
    const changes: Record<string, { before: string[]; after: string[] }> = {};
    const stripped: Record<string, string[]> = {};
    for (const role of roles) {
      const name = role.name as StaffRole;
      // Owner-only permissions, and staff-account management outside the
      // Owner and Manager roles, are removed from every other role
      // (retired and custom roles included). Nothing else on them changes.
      if (role.name !== 'OWNER') {
        const keys = role.permissions.map((p) => p.permission.key);
        const drop = keys.filter(
          (k) =>
            (OWNER_RESERVED_PERMISSIONS as readonly string[]).includes(k) ||
            (k === 'users.manage' &&
              !(STAFF_ACCOUNT_ROLES as readonly string[]).includes(role.name)),
        );
        if (drop.length) {
          stripped[role.name] = drop;
          await tx.rolePermission.deleteMany({
            where: {
              roleId: role.id,
              permission: { key: { in: drop } },
            },
          });
        }
      }
      if (!(STAFF_ROLES as readonly string[]).includes(role.name)) continue;
      if ((ACTIVE_STAFF_ROLES as readonly string[]).includes(name)) {
        const after = DEFAULT_ROLE_PERMISSIONS[name].filter((k) =>
          idByKey.has(k),
        );
        changes[name] = {
          before: role.permissions.map((p) => p.permission.key).sort(),
          after: [...after].sort(),
        };
        await tx.rolePermission.deleteMany({ where: { roleId: role.id } });
        await tx.rolePermission.createMany({
          data: after.map((k) => ({
            roleId: role.id,
            permissionId: idByKey.get(k)!,
          })),
          skipDuplicates: true,
        });
        await tx.role.update({
          where: { id: role.id },
          data: { label: ROLE_LABELS[name], retiredAt: null },
        });
      } else if (!role.retiredAt) {
        await tx.role.update({
          where: { id: role.id },
          data: { retiredAt: new Date(), label: ROLE_LABELS[name] },
        });
      }
    }
    await tx.auditLog.create({
      data: {
        userId: ownerId,
        action: 'roles.preset_applied',
        entity: 'Restaurant',
        entityId: r.id,
        metadata: {
          actor: 'system',
          presetVersion: 1,
          retired: RETIRED_STAFF_ROLES,
          changes,
          stripped,
        },
      },
    });
  }

  private async presetV3(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    ownerId: string | null,
    idByKey: Map<string, string>,
  ) {
    const changes: Record<string, { added: string[]; removed: string[] }> = {};
    for (const [name, change] of Object.entries(PRESET_V3)) {
      const role = await tx.role.findFirst({
        where: { restaurantId, name },
        include: { permissions: { include: { permission: true } } },
      });
      if (!role) continue;
      const held = new Set(role.permissions.map((p) => p.permission.key));
      const added = change.add.filter((k) => !held.has(k) && idByKey.has(k));
      const removed = change.remove.filter((k) => held.has(k));
      if (added.length) {
        await tx.rolePermission.createMany({
          data: added.map((k) => ({
            roleId: role.id,
            permissionId: idByKey.get(k)!,
          })),
          skipDuplicates: true,
        });
      }
      if (removed.length) {
        await tx.rolePermission.deleteMany({
          where: { roleId: role.id, permission: { key: { in: removed } } },
        });
      }
      if (added.length || removed.length) changes[name] = { added, removed };
    }
    await tx.auditLog.create({
      data: {
        userId: ownerId,
        action: 'roles.preset_applied',
        entity: 'Restaurant',
        entityId: restaurantId,
        metadata: { actor: 'system', presetVersion: 3, changes },
      },
    });
  }

  /**
   * Preset v4 (Harsh 2026-12-19: six staff roles, Chef and Kitchen staff kept
   * apart). Chef becomes an active role again with the RestroFlow Chef grants,
   * every system role gets its current label, and the accounts preset v2 moved
   * from Chef to Kitchen staff go back to Chef, but only while they are still
   * on Kitchen staff (a later manual change wins). Each step is audited; no
   * account, order or history row is touched beyond the role id.
   */
  private async presetV4(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    ownerId: string | null,
    idByKey: Map<string, string>,
  ) {
    const roles = await tx.role.findMany({
      where: { restaurantId, name: { in: [...STAFF_ROLES] } },
      include: { permissions: { include: { permission: true } } },
    });
    for (const role of roles) {
      const label = ROLE_LABELS[role.name as StaffRole];
      if (role.label !== label) {
        await tx.role.update({ where: { id: role.id }, data: { label } });
      }
    }
    const chef = roles.find((r) => r.name === 'CHEF');
    const kitchen = roles.find((r) => r.name === 'KITCHEN_STAFF');
    let chefChange: { before: string[]; after: string[] } | null = null;
    if (chef) {
      const after = DEFAULT_ROLE_PERMISSIONS.CHEF.filter((k) => idByKey.has(k));
      chefChange = {
        before: chef.permissions.map((p) => p.permission.key).sort(),
        after: [...after].sort(),
      };
      await tx.rolePermission.deleteMany({ where: { roleId: chef.id } });
      await tx.rolePermission.createMany({
        data: after.map((k) => ({
          roleId: chef.id,
          permissionId: idByKey.get(k)!,
        })),
        skipDuplicates: true,
      });
      await tx.role.update({
        where: { id: chef.id },
        data: { retiredAt: null },
      });
    }
    let restored: string[] = [];
    if (chef && kitchen) {
      const moved = await tx.auditLog.findMany({
        where: {
          action: 'users.role_migrated',
          entity: 'User',
          metadata: { path: ['fromRole'], equals: 'CHEF' },
        },
        select: { entityId: true },
      });
      const ids = moved
        .map((m) => m.entityId)
        .filter((id): id is string => Boolean(id));
      const users = ids.length
        ? await tx.user.findMany({
            where: { id: { in: ids }, restaurantId, roleId: kitchen.id },
            select: { id: true },
          })
        : [];
      restored = users.map((u) => u.id);
      if (restored.length) {
        await tx.user.updateMany({
          where: { id: { in: restored } },
          data: { roleId: chef.id },
        });
        await tx.auditLog.createMany({
          data: restored.map((id) => ({
            userId: ownerId,
            action: 'users.role_migrated',
            entity: 'User',
            entityId: id,
            metadata: {
              actor: 'system',
              presetVersion: 4,
              fromRole: 'KITCHEN_STAFF',
              toRole: 'CHEF',
            },
          })),
        });
      }
    }
    await tx.auditLog.create({
      data: {
        userId: ownerId,
        action: 'roles.preset_applied',
        entity: 'Restaurant',
        entityId: restaurantId,
        metadata: {
          actor: 'system',
          presetVersion: 4,
          active: [...ACTIVE_STAFF_ROLES],
          retired: RETIRED_STAFF_ROLES,
          chef: chefChange,
          restoredToChef: restored.length,
        },
      },
    });
  }

  /**
   * Preset v5: grants `allergens.review` solely to `RESTAURANT_MANAGER` so
   * managers can record explicit human allergen declaration reviews without
   * altering Owner, Chef, Cashier, Waiter, or Kitchen Staff grants.
   */
  private async presetV5(
    tx: Prisma.TransactionClient,
    restaurantId: string,
    ownerId: string | null,
    idByKey: Map<string, string>,
  ) {
    const permissionId = idByKey.get('allergens.review');
    const manager = await tx.role.findFirst({
      where: { restaurantId, name: 'RESTAURANT_MANAGER' },
      include: { permissions: { include: { permission: true } } },
    });
    const added: string[] = [];
    if (manager && permissionId) {
      const held = new Set(manager.permissions.map((p) => p.permission.key));
      if (!held.has('allergens.review')) {
        await tx.rolePermission.createMany({
          data: [{ roleId: manager.id, permissionId }],
          skipDuplicates: true,
        });
        added.push('allergens.review');
      }
    }
    await tx.auditLog.create({
      data: {
        userId: ownerId,
        action: 'roles.preset_applied',
        entity: 'Restaurant',
        entityId: restaurantId,
        metadata: {
          actor: 'system',
          presetVersion: 5,
          changes: added.length
            ? { RESTAURANT_MANAGER: { added, removed: [] } }
            : {},
        },
      },
    });
  }

  /** Self-heal: the Owner role always holds the lock-out-protected permissions. */
  private async ensureOwnerLocks(
    allPermissions: { id: string; key: string }[],
  ) {
    const locked = allPermissions.filter((p) =>
      (OWNER_LOCKED_PERMISSIONS as readonly string[]).includes(p.key),
    );
    const owners = await this.prisma.role.findMany({
      where: { name: 'OWNER' },
      include: { permissions: true },
    });
    for (const role of owners) {
      const held = new Set(role.permissions.map((p) => p.permissionId));
      const missing = locked.filter((p) => !held.has(p.id));
      if (!missing.length) continue;
      await this.prisma.rolePermission.createMany({
        data: missing.map((p) => ({ roleId: role.id, permissionId: p.id })),
        skipDuplicates: true,
      });
      this.logger.log(
        `Restored ${missing.length} locked permission(s) on Owner role ${role.id}`,
      );
    }
  }
}
