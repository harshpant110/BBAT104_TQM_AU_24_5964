import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  EMERGENCY_ELIGIBLE_PERMISSIONS,
  EMERGENCY_MAX_MINUTES,
  EMERGENCY_MIN_MINUTES,
  permissionSatisfied,
  type ActivateEmergencyAccessDto,
  type EndEmergencyAccessDto,
  type SessionUser,
} from '@nodedr-restaurant/types';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';

const ELIGIBLE = EMERGENCY_ELIGIBLE_PERMISSIONS as readonly string[];

/**
 * Owner emergency access (RestroFlow decision 3, approved 2026-12-16).
 *
 * The Owner does not hold everyday operational permissions. To cover a shift
 * they can switch on SPECIFIC operational permissions for themselves:
 * - only keys from EMERGENCY_ELIGIBLE_PERMISSIONS (orders, billing, tables,
 *   kitchen display, reservations, customer lookup). Never roles, staff,
 *   settings, security, deletion or approval-limit permissions;
 * - with a mandatory reason;
 * - for 15 minutes to 4 hours, after which the grant stops counting on the
 *   very next request (sessions recompute permissions on every request) and
 *   a scheduled job records the expiry;
 * - one live grant at a time; it can be ended early;
 * - every activation, early end and expiry is written to the audit log with
 *   the scope, reason, start and expiry;
 * - it applies to signed-in sessions only, never to staff API keys.
 */
@Injectable()
export class EmergencyAccessService {
  private readonly logger = new Logger(EmergencyAccessService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Only the Owner role may activate, and only while holding emergency.activate. */
  private assertOwner(actor: SessionUser) {
    if (
      actor.roleName !== 'OWNER' ||
      !permissionSatisfied(actor.permissions, 'emergency.activate')
    ) {
      throw new ForbiddenException(
        'Only the Owner can activate emergency access.',
      );
    }
  }

  eligiblePermissions() {
    return this.prisma.permission.findMany({
      where: { key: { in: [...ELIGIBLE] } },
      select: { key: true, label: true, category: true },
      orderBy: [{ category: 'asc' }, { label: 'asc' }],
    });
  }

  async status(actor: SessionUser) {
    this.assertOwner(actor);
    const now = new Date();
    const [active, history] = await Promise.all([
      this.prisma.emergencyAccessGrant.findFirst({
        where: { userId: actor.id, endedAt: null, expiresAt: { gt: now } },
        orderBy: { expiresAt: 'desc' },
      }),
      this.prisma.emergencyAccessGrant.findMany({
        where: { restaurantId: actor.restaurantId },
        orderBy: { createdAt: 'desc' },
        take: 20,
        include: { user: { select: { name: true } } },
      }),
    ]);
    return {
      active,
      history,
      eligible: await this.eligiblePermissions(),
      maxMinutes: EMERGENCY_MAX_MINUTES,
      minMinutes: EMERGENCY_MIN_MINUTES,
    };
  }

  async activate(actor: SessionUser, dto: ActivateEmergencyAccessDto) {
    this.assertOwner(actor);
    const keys = [...new Set(dto.permissions)];
    const ineligible = keys.filter((k) => !ELIGIBLE.includes(k));
    if (ineligible.length) {
      throw new BadRequestException(
        `Emergency access cannot include: ${ineligible.join(', ')}`,
      );
    }
    // A live grant already counts in actor.permissions, so refuse a second one
    // before working out the scope (the transaction below re-checks under a lock).
    if (actor.emergencyAccess) {
      throw new ConflictException(
        'Emergency access is already active. End it before starting a new one.',
      );
    }
    // Only ask for what is actually missing: "only the specific permissions required".
    const alreadyHeld = keys.filter((k) => actor.permissions.includes(k));
    const scope = keys.filter((k) => !actor.permissions.includes(k));
    if (!scope.length) {
      throw new BadRequestException(
        'You already hold every permission you selected.',
      );
    }
    const minutes = dto.durationMinutes;
    if (
      !Number.isInteger(minutes) ||
      minutes < EMERGENCY_MIN_MINUTES ||
      minutes > EMERGENCY_MAX_MINUTES
    ) {
      throw new BadRequestException(
        `Duration must be between ${EMERGENCY_MIN_MINUTES} and ${EMERGENCY_MAX_MINUTES} minutes.`,
      );
    }
    const reason = dto.reason.trim();
    if (reason.length < 10) {
      throw new BadRequestException('Give a reason of at least 10 characters.');
    }

    const startsAt = new Date();
    const expiresAt = new Date(startsAt.getTime() + minutes * 60_000);
    const grant = await this.prisma.$transaction(async (tx) => {
      // Serialise activations for this account so two clicks cannot create two live grants.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'emergency:' + actor.id}))`;
      const live = await tx.emergencyAccessGrant.findFirst({
        where: { userId: actor.id, endedAt: null, expiresAt: { gt: startsAt } },
        select: { id: true },
      });
      if (live) {
        throw new ConflictException(
          'Emergency access is already active. End it before starting a new one.',
        );
      }
      const created = await tx.emergencyAccessGrant.create({
        data: {
          restaurantId: actor.restaurantId,
          userId: actor.id,
          permissions: scope,
          reason,
          startsAt,
          expiresAt,
        },
      });
      await this.audit.record(
        {
          userId: actor.id,
          action: 'emergency_access.activated',
          entity: 'EmergencyAccessGrant',
          entityId: created.id,
          metadata: {
            permissions: scope,
            alreadyHeld,
            reason,
            startsAt: startsAt.toISOString(),
            expiresAt: expiresAt.toISOString(),
            durationMinutes: minutes,
          },
        },
        tx,
      );
      return created;
    });
    this.logger.warn(
      `Emergency access activated by ${actor.id} until ${expiresAt.toISOString()}: ${scope.join(', ')}`,
    );
    return grant;
  }

  async end(actor: SessionUser, id: string, dto: EndEmergencyAccessDto) {
    this.assertOwner(actor);
    const now = new Date();
    const grant = await this.prisma.emergencyAccessGrant.findFirst({
      where: { id, userId: actor.id },
    });
    if (!grant) throw new NotFoundException('Emergency access not found');
    if (grant.endedAt || grant.expiresAt <= now) {
      throw new BadRequestException('This emergency access has already ended.');
    }
    const note = dto.reason?.trim() || null;
    const ended = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.emergencyAccessGrant.update({
        where: { id },
        data: { endedAt: now, endedReason: 'ended_by_owner', endNote: note },
      });
      await this.audit.record(
        {
          userId: actor.id,
          action: 'emergency_access.ended',
          entity: 'EmergencyAccessGrant',
          entityId: id,
          metadata: {
            permissions: grant.permissions,
            reason: grant.reason,
            startsAt: grant.startsAt.toISOString(),
            expiresAt: grant.expiresAt.toISOString(),
            endedAt: now.toISOString(),
            note,
          },
        },
        tx,
      );
      return updated;
    });
    return ended;
  }

  /**
   * Records expiries. Permissions already stop at `expiresAt` without this
   * job (every request recomputes them); this only closes the row and writes
   * the audit entry. Idempotent: the update is conditional on endedAt null.
   */
  @Cron(CronExpression.EVERY_MINUTE)
  async closeExpired(now: Date = new Date()) {
    const due = await this.prisma.emergencyAccessGrant.findMany({
      where: { endedAt: null, expiresAt: { lte: now } },
      take: 100,
    });
    for (const g of due) {
      const { count } = await this.prisma.emergencyAccessGrant.updateMany({
        where: { id: g.id, endedAt: null },
        data: { endedAt: g.expiresAt, endedReason: 'expired' },
      });
      if (!count) continue;
      await this.audit.record({
        userId: g.userId,
        action: 'emergency_access.expired',
        entity: 'EmergencyAccessGrant',
        entityId: g.id,
        metadata: {
          permissions: g.permissions,
          reason: g.reason,
          startsAt: g.startsAt.toISOString(),
          expiresAt: g.expiresAt.toISOString(),
        },
      });
    }
    return due.length;
  }
}
