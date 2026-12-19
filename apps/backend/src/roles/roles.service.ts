import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser, UpdateRoleDto } from '@nodedr-restaurant/types';
import { AuditService } from '../audit/audit.service';
import {
  assertMayGrantKeys,
  assertMayManageRole,
  assertRolePermissionsAllowed,
} from '../common/privilege-ceiling';
import { PrismaService } from '../prisma/prisma.service';

const SELECT = {
  id: true,
  name: true,
  label: true,
  isSystem: true,
  retiredAt: true,
  createdAt: true,
  _count: { select: { users: true } },
  permissions: {
    select: {
      permission: { select: { key: true, label: true, category: true } },
    },
  },
} as const;

// Backs Settings > Roles. RestroFlow has six fixed staff roles: their grants
// can be edited, but no new role can be created. Retired and pre-RestroFlow
// custom roles are still listed (with their account count) so accounts left
// on them can be found and moved; they cannot be assigned.
@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  list(restaurantId: string) {
    return this.prisma.role.findMany({
      where: { restaurantId },
      select: SELECT,
      orderBy: { label: 'asc' },
    });
  }

  // RestroFlow (Harsh 2026-12-19): exactly six staff roles, no additional ones.
  create(): never {
    throw new BadRequestException(
      'RestroFlow has six fixed staff roles (Owner, Manager, Cashier, Waiter, Chef, Kitchen staff). Adjust one of them, or give one person an individual permission, instead of creating a role.',
    );
  }

  async update(
    restaurantId: string,
    actorId: string,
    id: string,
    dto: UpdateRoleDto,
    actor: SessionUser,
  ) {
    const existing = await this.getForRestaurant(restaurantId, id);
    // You cannot edit a role that already holds more than you do (OWNER included), nor add what you do not hold.
    assertMayManageRole(actor, existing);
    // The six staff role names are shown the same way everywhere.
    if (
      existing.isSystem &&
      dto.label !== undefined &&
      dto.label !== existing.label
    ) {
      throw new BadRequestException('A staff role keeps its name.');
    }
    if (dto.permissionKeys) {
      assertMayGrantKeys(actor, dto.permissionKeys);
      assertRolePermissionsAllowed(existing.name, dto.permissionKeys);
    }

    const nextPermissions = dto.permissionKeys
      ? await this.assertPermissionKeysValid(dto.permissionKeys)
      : undefined;

    const updated = await this.prisma.$transaction(async (tx) => {
      if (nextPermissions) {
        const currentKeys = new Set(
          existing.permissions.map((p) => p.permission.key),
        );
        const nextKeys = new Set(nextPermissions.map((p) => p.key));
        const toAdd = nextPermissions.filter((p) => !currentKeys.has(p.key));
        const toRemoveKeys = [...currentKeys].filter(
          (key) => !nextKeys.has(key),
        );

        if (toRemoveKeys.length > 0) {
          await tx.rolePermission.deleteMany({
            where: { roleId: id, permission: { key: { in: toRemoveKeys } } },
          });
        }
        if (toAdd.length > 0) {
          await tx.rolePermission.createMany({
            data: toAdd.map((p) => ({ roleId: id, permissionId: p.id })),
            skipDuplicates: true,
          });
        }
      }

      return tx.role.update({
        where: { id },
        data: { label: dto.label },
        select: SELECT,
      });
    });

    await this.audit.record({
      userId: actorId,
      action: 'role.updated',
      entity: 'Role',
      entityId: id,
      metadata: { label: dto.label, permissionKeys: dto.permissionKeys },
    });

    return updated;
  }

  async remove(
    restaurantId: string,
    actorId: string,
    id: string,
    actor: SessionUser,
  ) {
    const existing = await this.getForRestaurant(restaurantId, id);
    assertMayManageRole(actor, existing);
    if (existing.isSystem) {
      throw new BadRequestException(
        'Seeded system roles cannot be deleted — create a custom role instead',
      );
    }

    const assignedCount = await this.prisma.user.count({
      where: { roleId: id },
    });
    if (assignedCount > 0) {
      throw new ConflictException(
        `Cannot delete this role — ${assignedCount} staff account(s) are still assigned to it`,
      );
    }

    await this.prisma.role.delete({ where: { id } });

    await this.audit.record({
      userId: actorId,
      action: 'role.deleted',
      entity: 'Role',
      entityId: id,
      metadata: { name: existing.name, label: existing.label },
    });

    return { ok: true };
  }

  private async getForRestaurant(restaurantId: string, id: string) {
    const role = await this.prisma.role.findFirst({
      where: { id, restaurantId },
      select: SELECT,
    });
    if (!role) throw new NotFoundException('Role not found');
    return role;
  }

  private async assertPermissionKeysValid(keys: string[]) {
    if (keys.length === 0) return [];
    const found = await this.prisma.permission.findMany({
      where: { key: { in: keys } },
      select: { id: true, key: true },
    });
    if (found.length !== new Set(keys).size) {
      const foundKeys = new Set(found.map((p) => p.key));
      const invalid = keys.filter((key) => !foundKeys.has(key));
      throw new BadRequestException(
        `Unknown permission key(s): ${invalid.join(', ')}`,
      );
    }
    return found;
  }
}
