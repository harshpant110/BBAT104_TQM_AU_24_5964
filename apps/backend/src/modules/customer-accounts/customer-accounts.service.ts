import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  CustomerChangePasswordDto,
  CustomerLoginDto,
  CustomerMe,
  CustomerProfileDto,
  CustomerRegisterDto,
  CustomerResetPasswordDto,
} from '@nodedr-restaurant/types';
import * as bcrypt from 'bcrypt';
import { AttemptLimiter } from '../../auth/attempt-limiter';
import { normalisePhone, phoneKey } from '../../common/phone';
import { publicBaseUrl } from '../../common/public-url';
import { websiteBranch } from '../../common/website-branch';
import { PrismaService } from '../../prisma/prisma.service';
import { EmailService } from '../email/email.service';

/** Its own cookie: a customer and a staff member can be signed in side by side in one browser. */
// Renamed from restroflow_customer when sign-ins stopped being remembered by default: the old cookies lasted 14 days
// and nobody had asked for that, so they are no longer read.
export const CUSTOMER_COOKIE = 'restroflow_guest';
/** Only for "Keep me signed in". Without it the cookie ends with the browser, and the session here after 12 hours. */
export const CUSTOMER_REMEMBER_MS = 14 * 24 * 60 * 60_000;
const CUSTOMER_SESSION_MS = 12 * 60 * 60_000;
const RESET_TTL_MS = 30 * 60_000;
const RESET_RESEND_GAP_MS = 60_000;
const BCRYPT_COST = 12;
const WRONG_LOGIN = 'The mobile number, email or password is not correct';
// Compared against when no account matches, so a wrong identifier takes as long as a wrong password.
const DUMMY_HASH = bcrypt.hashSync('no such customer', BCRYPT_COST);

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const newToken = () => randomBytes(32).toString('hex');

const sessionAccount = {
  id: true,
  restaurantId: true,
  customerId: true,
  email: true,
  phone: true,
  createdAt: true,
  customer: { select: { name: true, branchId: true } },
} satisfies Prisma.CustomerAccountSelect;
/** The signed-in customer of a request. Carries no role and no permission. */
export type CustomerPrincipal = Prisma.CustomerAccountGetPayload<{
  select: typeof sessionAccount;
}>;

/**
 * Website customer accounts. Entirely separate from staff users: another table, another cookie and an opaque
 * token that is looked up in customer_sessions, so a customer session can never pass a staff guard (which
 * verifies a signed staff token) and a staff session can never act as a customer.
 */
@Injectable()
export class CustomerAccountsService {
  private readonly logger = new Logger(CustomerAccountsService.name);
  private readonly attempts = new AttemptLimiter(10, 15 * 60_000);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
  ) {}

  async register(dto: CustomerRegisterDto) {
    const branch = await websiteBranch(this.prisma);
    const key = phoneKey(dto.phone);
    const phone = dto.phone ? normalisePhone(dto.phone) : null;
    await this.assertFree(branch.restaurantId, dto.email, key);
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_COST);
    try {
      const account = await this.prisma.$transaction(async (tx) => {
        const customer = await tx.customer.create({
          data: {
            branchId: branch.id,
            name: dto.name,
            email: dto.email ?? null,
            ...(await this.profilePhone(tx, branch.id, phone, key)),
            // Signing up is not consent to marketing.
            marketingOptOut: true,
          },
        });
        return tx.customerAccount.create({
          data: {
            restaurantId: branch.restaurantId,
            customerId: customer.id,
            email: dto.email ?? null,
            phone,
            phoneKey: key,
            passwordHash,
            termsAcceptedAt: new Date(),
          },
        });
      });
      return await this.startSession(account.id);
    } catch (e) {
      throw this.taken(e);
    }
  }

  async login(dto: CustomerLoginDto) {
    const { restaurantId } = await websiteBranch(this.prisma);
    const isEmail = dto.identifier.includes('@');
    const key = isEmail ? null : phoneKey(dto.identifier);
    const account = isEmail
      ? await this.prisma.customerAccount.findUnique({
          where: {
            restaurantId_email: {
              restaurantId,
              email: dto.identifier.toLowerCase(),
            },
          },
        })
      : key
        ? await this.prisma.customerAccount.findUnique({
            where: { restaurantId_phoneKey: { restaurantId, phoneKey: key } },
          })
        : null;
    if (!account) {
      await bcrypt.compare(dto.password, DUMMY_HASH);
      throw new UnauthorizedException(WRONG_LOGIN);
    }
    const wrong = new UnauthorizedException(WRONG_LOGIN);
    await this.checkPassword(account, dto.password, wrong);
    if (!account.isActive) throw wrong;
    return this.startSession(account.id, dto.remember);
  }

  async logout(token: string | undefined) {
    if (token)
      await this.prisma.customerSession.deleteMany({
        where: { tokenHash: sha256(token) },
      });
  }

  /** The signed-in customer for this cookie, or null. */
  async fromToken(token: unknown): Promise<CustomerPrincipal | null> {
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return null;
    const session = await this.prisma.customerSession.findUnique({
      where: { tokenHash: sha256(token) },
      select: {
        expiresAt: true,
        account: { select: { ...sessionAccount, isActive: true } },
      },
    });
    if (!session || session.expiresAt <= new Date()) return null;
    const { isActive, ...account } = session.account;
    return isActive ? account : null;
  }

  me(c: CustomerPrincipal): CustomerMe {
    return {
      name: c.customer.name ?? '',
      email: c.email,
      phone: c.phone,
      memberSince: c.createdAt.toISOString(),
    };
  }

  async updateProfile(c: CustomerPrincipal, dto: CustomerProfileDto) {
    const account = await this.prisma.customerAccount.findUniqueOrThrow({
      where: { id: c.id },
      include: { customer: { select: { branchId: true } } },
    });
    const email = dto.email ?? null;
    const phone = dto.phone ? normalisePhone(dto.phone) : null;
    const key = phoneKey(phone);
    const phoneChanged = phone !== account.phone;
    if (email !== account.email || phoneChanged) {
      // These are what the person signs in with, so a borrowed phone must not be enough to change them.
      if (!dto.currentPassword)
        throw new BadRequestException({
          code: 'PASSWORD_REQUIRED',
          message:
            'Enter your current password to change your mobile number or email',
        });
      await this.checkPassword(account, dto.currentPassword);
      await this.assertFree(account.restaurantId, email, key, account.id);
    }
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.customerAccount.update({
          where: { id: c.id },
          data: { email, phone, phoneKey: key },
        });
        await tx.customer.update({
          where: { id: account.customerId },
          data: {
            name: dto.name,
            email,
            ...(phoneChanged
              ? await this.profilePhone(
                  tx,
                  account.customer.branchId,
                  phone,
                  key,
                  account.customerId,
                )
              : {}),
          },
        });
      });
    } catch (e) {
      throw this.taken(e);
    }
    return this.me(
      await this.prisma.customerAccount.findUniqueOrThrow({
        where: { id: c.id },
        select: sessionAccount,
      }),
    );
  }

  /** Signs out every other browser of the account and starts a fresh session here. */
  async changePassword(c: CustomerPrincipal, dto: CustomerChangePasswordDto) {
    const account = await this.prisma.customerAccount.findUniqueOrThrow({
      where: { id: c.id },
    });
    await this.checkPassword(account, dto.currentPassword);
    const passwordHash = await bcrypt.hash(dto.newPassword, BCRYPT_COST);
    await this.prisma.$transaction([
      this.prisma.customerAccount.update({
        where: { id: c.id },
        data: { passwordHash, resetTokenHash: null, resetExpiresAt: null },
      }),
      this.prisma.customerSession.deleteMany({ where: { accountId: c.id } }),
    ]);
    return this.startSession(c.id);
  }

  /** Answers the same whether or not the address has an account. */
  async forgotPassword(email: string, origin?: string) {
    if (!this.email.isConfigured())
      throw new ServiceUnavailableException({
        code: 'EMAIL_NOT_CONFIGURED',
        message:
          'This restaurant has not set up password reset by email yet. Please call the restaurant.',
      });
    const branch = await websiteBranch(this.prisma);
    const account = await this.prisma.customerAccount.findUnique({
      where: {
        restaurantId_email: { restaurantId: branch.restaurantId, email },
      },
    });
    const justSent =
      account?.resetExpiresAt &&
      account.resetExpiresAt.getTime() >
        Date.now() + RESET_TTL_MS - RESET_RESEND_GAP_MS;
    if (!account?.isActive || justSent) return { ok: true as const };
    const token = newToken();
    await this.prisma.customerAccount.update({
      where: { id: account.id },
      data: {
        resetTokenHash: sha256(token),
        resetExpiresAt: new Date(Date.now() + RESET_TTL_MS),
      },
    });
    // Not awaited: the answer must not take longer for an address that exists.
    void this.email
      .send({
        to: email,
        subject: `Reset your password - ${branch.restaurant.name}`,
        text: [
          `Use this link to choose a new password for your ${branch.restaurant.name} account:`,
          '',
          // After the "#", so the token never reaches a server log or another site.
          `${publicBaseUrl(origin)}/account/reset#${token}`,
          '',
          'The link works once, for 30 minutes. If you did not ask for it, ignore this email: your password stays the same.',
        ].join('\n'),
      })
      .catch((e: unknown) =>
        this.logger.warn(
          `Password reset email failed: ${e instanceof Error ? e.message : String(e)}`,
        ),
      );
    return { ok: true as const };
  }

  async resetPassword(dto: CustomerResetPasswordDto) {
    const resetTokenHash = sha256(dto.token);
    const invalid = () =>
      new UnauthorizedException({
        code: 'RESET_INVALID',
        message: 'This reset link has expired or was already used',
      });
    const account = await this.prisma.customerAccount.findUnique({
      where: { resetTokenHash },
      select: { id: true },
    });
    if (!account) throw invalid();
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_COST);
    await this.prisma.$transaction(async (tx) => {
      // Conditional, so two uses of one link cannot both succeed.
      const used = await tx.customerAccount.updateMany({
        where: {
          id: account.id,
          resetTokenHash,
          resetExpiresAt: { gt: new Date() },
          isActive: true,
        },
        data: { passwordHash, resetTokenHash: null, resetExpiresAt: null },
      });
      if (used.count === 0) throw invalid();
      await tx.customerSession.deleteMany({ where: { accountId: account.id } });
    });
    this.attempts.reset(account.id);
    return { ok: true as const };
  }

  // --- helpers ---------------------------------------------------------------

  private async startSession(accountId: string, remember = false) {
    const token = newToken();
    const now = new Date();
    const [, , account] = await this.prisma.$transaction([
      this.prisma.customerSession.deleteMany({
        where: { accountId, expiresAt: { lte: now } },
      }),
      this.prisma.customerSession.create({
        data: {
          tokenHash: sha256(token),
          accountId,
          expiresAt: new Date(
            now.getTime() +
              (remember ? CUSTOMER_REMEMBER_MS : CUSTOMER_SESSION_MS),
          ),
        },
      }),
      this.prisma.customerAccount.update({
        where: { id: accountId },
        data: { lastLoginAt: now },
        select: sessionAccount,
      }),
    ]);
    return { token, remember, me: this.me(account) };
  }

  private async checkPassword(
    account: { id: string; passwordHash: string },
    password: string,
    wrong: HttpException = new BadRequestException(
      'The current password is not correct',
    ),
  ) {
    const wait = this.attempts.retryAfterSeconds(account.id);
    if (wait > 0)
      throw new HttpException(
        `Too many wrong passwords. Try again in ${Math.ceil(wait / 60)} min.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    if (!(await bcrypt.compare(password, account.passwordHash))) {
      this.attempts.recordFailure(account.id);
      throw wrong;
    }
    this.attempts.reset(account.id);
  }

  /**
   * The phone for the staff-side customer profile. The number is not verified, so when another profile already
   * has it nothing is attached or revealed: this profile stays without a number and staff can merge the two.
   */
  private async profilePhone(
    tx: Prisma.TransactionClient,
    branchId: string,
    phone: string | null,
    key: string | null,
    ownCustomerId?: string,
  ) {
    const other = key
      ? await tx.customer.findFirst({
          where: {
            branchId,
            phoneKey: key,
            ...(ownCustomerId ? { id: { not: ownCustomerId } } : {}),
          },
          select: { id: true },
        })
      : null;
    return other
      ? { phone: null, phoneKey: null }
      : { phone, phoneKey: phone ? key : null };
  }

  private async assertFree(
    restaurantId: string,
    email: string | null | undefined,
    key: string | null,
    exceptId?: string,
  ) {
    const or: Prisma.CustomerAccountWhereInput[] = [
      ...(email ? [{ email }] : []),
      ...(key ? [{ phoneKey: key }] : []),
    ];
    const other = await this.prisma.customerAccount.findFirst({
      where: {
        restaurantId,
        OR: or,
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { email: true },
    });
    if (other) throw this.exists(!!email && other.email === email);
  }

  private exists(byEmail: boolean) {
    return new ConflictException({
      code: 'ACCOUNT_EXISTS',
      message: byEmail
        ? 'An account with this email already exists. Please sign in.'
        : 'An account with this mobile number already exists. Please sign in.',
    });
  }

  /** Two sign-ups at the same moment: the database decides, the second gets the same message. */
  private taken(e: unknown) {
    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      e.code === 'P2002'
    ) {
      return this.exists(
        JSON.stringify(e.meta?.target ?? '').includes('email'),
      );
    }
    return e;
  }
}
