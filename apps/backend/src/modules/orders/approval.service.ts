import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import {
  permissionSatisfied,
  type ApprovalDto,
  type SessionUser,
} from '@nodedr-restaurant/types';
import { AttemptLimiter } from '../../auth/attempt-limiter';
import {
  effectivePermissions,
  permissionInclude,
} from '../../auth/effective-permissions';
import { PrismaService } from '../../prisma/prisma.service';

/** What an approval check concluded: who authorized the action, if anyone had to. */
export interface ApprovalResult {
  /** The approver's id, or null when the person doing it holds the permission. */
  approvedById: string | null;
}

/** The permissions an on-the-spot approval can stand in for. */
export const APPROVAL_PERMISSIONS = [
  'refunds.approve',
  'orders.cancel.approve',
  'discounts.unlimited',
] as const;

const MAX_FAILURES = 5;
const WINDOW_MS = 15 * 60_000;

/**
 * On-the-spot approval for sensitive till actions (RestroFlow phase 4):
 * a refund above the refund limit, a discount above the discount cap, a
 * cancellation above the cancellation limit.
 *
 * The person doing it either holds the approval permission themselves, or an
 * approver (another active staff member of the same restaurant who holds it)
 * confirms with their quick PIN or password at the till. Approver secrets are
 * checked here only; nothing is stored. Wrong secrets count per approver, as
 * for PIN login, so a short PIN cannot be guessed.
 */
@Injectable()
export class ApprovalService {
  private readonly attempts = new AttemptLimiter(MAX_FAILURES, WINDOW_MS);

  constructor(private readonly prisma: PrismaService) {}

  /** Active staff of the restaurant who may approve `permission`, for the till's approver picker. */
  async approvers(restaurantId: string, permission: string, exceptId: string) {
    if (!(APPROVAL_PERMISSIONS as readonly string[]).includes(permission)) {
      throw new BadRequestException('Unknown approval');
    }
    const users = await this.prisma.user.findMany({
      where: { restaurantId, isActive: true, id: { not: exceptId } },
      include: permissionInclude,
      orderBy: { name: 'asc' },
    });
    return users
      .filter((u) => permissionSatisfied(effectivePermissions(u), permission))
      .map((u) => ({
        id: u.id,
        name: u.name,
        hasPin: !!u.pinHash && !u.twoFactorEnabled,
      }));
  }

  async authorize(
    actor: Pick<SessionUser, 'id' | 'restaurantId' | 'permissions'>,
    permission: string,
    approval: ApprovalDto | undefined,
    what: string,
  ): Promise<ApprovalResult> {
    if (permissionSatisfied(actor.permissions, permission)) {
      return { approvedById: null };
    }
    if (!approval) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'APPROVAL_REQUIRED',
        permission,
        message: `${what} needs approval from someone allowed to approve it.`,
      });
    }
    if (approval.approverId === actor.id) {
      throw new ForbiddenException('You cannot approve your own request.');
    }
    const wait = this.attempts.retryAfterSeconds(approval.approverId);
    if (wait > 0) {
      throw new HttpException(
        `Too many incorrect approval attempts. Try again in ${Math.ceil(wait / 60)} min.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const approver = await this.prisma.user.findFirst({
      where: {
        id: approval.approverId,
        restaurantId: actor.restaurantId,
        isActive: true,
      },
      include: permissionInclude,
    });
    const refuse = () =>
      new ForbiddenException('The approval was not accepted.');
    if (!approver) throw refuse();

    let valid = false;
    if (approval.password) {
      valid = await bcrypt.compare(approval.password, approver.passwordHash);
    } else if (approval.pin) {
      // As with PIN login, a short PIN is not accepted for accounts that use
      // two-factor sign-in: they approve with their password.
      if (approver.twoFactorEnabled) {
        throw new ForbiddenException(
          'This approver uses two-factor sign-in and must approve with their password.',
        );
      }
      valid =
        !!approver.pinHash &&
        (await bcrypt.compare(approval.pin, approver.pinHash));
    }
    if (!valid) {
      this.attempts.recordFailure(approver.id);
      throw refuse();
    }
    this.attempts.reset(approver.id);
    if (!permissionSatisfied(effectivePermissions(approver), permission)) {
      throw new ForbiddenException('This person is not allowed to approve it.');
    }
    return { approvedById: approver.id };
  }
}
