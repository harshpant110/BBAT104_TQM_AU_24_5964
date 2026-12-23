import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  customerChangePasswordSchema,
  customerForgotPasswordSchema,
  customerLoginSchema,
  customerProfileSchema,
  customerRegisterSchema,
  customerResetPasswordSchema,
  type CustomerChangePasswordDto,
  type CustomerForgotPasswordDto,
  type CustomerLoginDto,
  type CustomerProfileDto,
  type CustomerRegisterDto,
  type CustomerResetPasswordDto,
} from '@nodedr-restaurant/types';
import type { Request, Response } from 'express';
import { sessionCookieOptions } from '../../auth/session-cookie';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import {
  CUSTOMER_COOKIE,
  CUSTOMER_REMEMBER_MS,
  CustomerAccountsService,
  type CustomerPrincipal,
} from './customer-accounts.service';
import { CurrentCustomer, CustomerAuthGuard } from './customer-auth.guard';

const perMinute = (limit: number) =>
  Throttle({ default: { limit, ttl: 60_000 } });

// Website customer sign-up and sign-in. Public by design and rate limited per address; everything about one
// person sits behind CustomerAuthGuard and is read from the session, never from an id in the request.
@ApiTags('customer')
@Controller('v1/customer')
export class CustomerAccountsController {
  constructor(private readonly accounts: CustomerAccountsService) {}

  @perMinute(5)
  @Post('register')
  async register(
    @Body(new ZodValidationPipe(customerRegisterSchema))
    dto: CustomerRegisterDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.signIn(res, await this.accounts.register(dto));
  }

  @perMinute(10)
  @Post('login')
  @HttpCode(200)
  async login(
    @Body(new ZodValidationPipe(customerLoginSchema)) dto: CustomerLoginDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.signIn(res, await this.accounts.login(dto));
  }

  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const cookies = req.cookies as Record<string, string> | undefined;
    await this.accounts.logout(cookies?.[CUSTOMER_COOKIE]);
    res.clearCookie(CUSTOMER_COOKIE, sessionCookieOptions());
    return { ok: true };
  }

  @perMinute(3)
  @Post('forgot-password')
  @HttpCode(200)
  forgot(
    @Body(new ZodValidationPipe(customerForgotPasswordSchema))
    dto: CustomerForgotPasswordDto,
    @Headers('origin') origin?: string,
  ) {
    return this.accounts.forgotPassword(dto.email, origin);
  }

  @perMinute(5)
  @Post('reset-password')
  @HttpCode(200)
  reset(
    @Body(new ZodValidationPipe(customerResetPasswordSchema))
    dto: CustomerResetPasswordDto,
  ) {
    return this.accounts.resetPassword(dto);
  }

  /** Who is signed in, or null: every website page asks this, so being signed out is not an error here. */
  @Get('session')
  async session(@Req() req: Request) {
    const cookies = req.cookies as Record<string, string> | undefined;
    const customer = await this.accounts.fromToken(cookies?.[CUSTOMER_COOKIE]);
    return { customer: customer ? this.accounts.me(customer) : null };
  }

  @UseGuards(CustomerAuthGuard)
  @Get('me')
  me(@CurrentCustomer() c: CustomerPrincipal) {
    return this.accounts.me(c);
  }

  @UseGuards(CustomerAuthGuard)
  @perMinute(10)
  @Patch('me')
  update(
    @CurrentCustomer() c: CustomerPrincipal,
    @Body(new ZodValidationPipe(customerProfileSchema)) dto: CustomerProfileDto,
  ) {
    return this.accounts.updateProfile(c, dto);
  }

  @UseGuards(CustomerAuthGuard)
  @perMinute(5)
  @Post('change-password')
  @HttpCode(200)
  async changePassword(
    @CurrentCustomer() c: CustomerPrincipal,
    @Body(new ZodValidationPipe(customerChangePasswordSchema))
    dto: CustomerChangePasswordDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.signIn(res, await this.accounts.changePassword(c, dto));
  }

  private signIn(
    res: Response,
    s: Awaited<ReturnType<CustomerAccountsService['login']>>,
  ) {
    res.cookie(
      CUSTOMER_COOKIE,
      s.token,
      sessionCookieOptions(s.remember ? CUSTOMER_REMEMBER_MS : undefined),
    );
    return s.me;
  }
}
