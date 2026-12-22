import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
  UsePipes,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  changePasswordSchema,
  loginSchema,
  pinLoginSchema,
  registerSchema,
  twoFactorCodeSchema,
  twoFactorDisableSchema,
  updateOwnProfileSchema,
  updateThemePreferenceSchema,
  type ChangePasswordDto,
  type UpdateOwnProfileDto,
  type UpdateThemePreferenceDto,
  type SessionUser,
} from '@nodedr-restaurant/types';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { Auth } from '../common/decorators/auth.decorator';
import { AuthService } from './auth.service';
import { idleTimeoutMs, staleSessionCookies } from './jwt.strategy';
import {
  extractSessionToken,
  requireRequestSessionCookie,
  sessionCookieOptions,
} from './session-cookie';
import { TwoFactorService } from './two-factor.service';

const COOKIE_MAX_AGE_MS = 12 * 60 * 60 * 1000;

@ApiTags('auth')
@Controller('v1/auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly twoFactor: TwoFactorService,
  ) {}

  // Tighter than the app-wide default — unauthenticated and creates a full
  // restaurant + owner account, a more attractive abuse target than login.
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('register')
  @UsePipes(new ZodValidationPipe(registerSchema))
  async register(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { cookieName } = requireRequestSessionCookie(req);
    const { token, user } = await this.authService.register(body as never);
    this.setSessionCookie(res, token, cookieName);
    this.dropStaleSessionCookies(req, res, cookieName);
    return { user, idleTimeoutMinutes: idleTimeoutMs() / 60_000 };
  }

  // Tighter than the app-wide default (see register above) — login is a
  // classic credential-stuffing/brute-force target.
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('login')
  @UsePipes(new ZodValidationPipe(loginSchema))
  async login(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { cookieName } = requireRequestSessionCookie(req);
    const { token, user } = await this.authService.login(body as never);
    this.setSessionCookie(res, token, cookieName);
    this.dropStaleSessionCookies(req, res, cookieName);
    return { user, idleTimeoutMinutes: idleTimeoutMs() / 60_000 };
  }

  // Public demo only: no password. 404 unless the server runs in DEMO_MODE.
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('demo-login')
  async demoLogin(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { cookieName } = requireRequestSessionCookie(req);
    const { token, user } = await this.authService.demoLogin();
    this.setSessionCookie(res, token, cookieName);
    this.dropStaleSessionCookies(req, res, cookieName);
    return { user, idleTimeoutMinutes: idleTimeoutMs() / 60_000 };
  }

  // Much tighter than login: a PIN is a short numeric secret (4-8 digits,
  // as low as 10,000 possibilities) rather than a full password, so the
  // app-wide throttle alone (300 req/min/IP) would let an attacker exhaust
  // a 4-digit PIN space in well under an hour against a known userId. This
  // caps that to 5/min/IP — the same budget register() uses for its own
  // higher-value target.
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('pin-login')
  @UsePipes(new ZodValidationPipe(pinLoginSchema))
  async pinLogin(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { cookieName } = requireRequestSessionCookie(req);
    const { token, user } = await this.authService.pinLogin(body as never);
    this.setSessionCookie(res, token, cookieName);
    this.dropStaleSessionCookies(req, res, cookieName);
    return { user, idleTimeoutMinutes: idleTimeoutMs() / 60_000 };
  }

  // Change my own password (RestroFlow); signs out my other sessions.
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('change-password')
  async changePassword(
    @CurrentUser() user: SessionUser,
    @Body(new ZodValidationPipe(changePasswordSchema)) body: ChangePasswordDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { cookieName } = requireRequestSessionCookie(req);
    const { token, user: sessionUser } =
      await this.authService.changeOwnPassword(
        user.id,
        body.currentPassword,
        body.newPassword,
      );
    this.setSessionCookie(res, token, cookieName);
    return {
      user: sessionUser,
      idleTimeoutMinutes: idleTimeoutMs() / 60_000,
    };
  }

  // My own basic profile (RestroFlow ALL-006).
  @UseGuards(JwtAuthGuard)
  @Get('profile')
  profile(@CurrentUser() user: SessionUser) {
    return this.authService.ownProfile(user.id);
  }

  // Edit my own name and phone (RestroFlow ALL-006); audited.
  @UseGuards(JwtAuthGuard)
  @Patch('profile')
  updateProfile(
    @CurrentUser() user: SessionUser,
    @Body(new ZodValidationPipe(updateOwnProfileSchema))
    body: UpdateOwnProfileDto,
  ) {
    return this.authService.updateOwnProfile(user.id, body);
  }

  // Personal colour theme preference (Q03 Custom Themes); strictly bound to the signed-in user.
  @UseGuards(JwtAuthGuard)
  @Get('preferences/theme')
  getThemePreference(@CurrentUser() user: SessionUser) {
    return this.authService.getOwnThemePreference(user.id);
  }

  @UseGuards(JwtAuthGuard)
  @Patch('preferences/theme')
  updateThemePreference(
    @CurrentUser() user: SessionUser,
    @Body(new ZodValidationPipe(updateThemePreferenceSchema))
    body: UpdateThemePreferenceDto,
  ) {
    return this.authService.updateOwnThemePreference(user.id, body);
  }

  // Delete my own account; asks for the password again.
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Delete('me')
  async deleteMe(
    @CurrentUser() user: SessionUser,
    @Body() body: { password?: string },
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { cookieName } = requireRequestSessionCookie(req);
    await this.authService.deleteOwnAccount(
      user.id,
      String(body?.password ?? ''),
    );
    res.clearCookie(cookieName, sessionCookieOptions());
    return { ok: true };
  }

  @Post('logout')
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { cookieName } = requireRequestSessionCookie(req);
    const token = extractSessionToken(req);
    if (token) await this.authService.endSession(token);
    res.clearCookie(cookieName, sessionCookieOptions());
    return { ok: true };
  }

  @UseGuards(JwtAuthGuard)
  @Get('2fa/status')
  twoFactorStatus(@CurrentUser() user: SessionUser) {
    return this.twoFactor.status(user.id);
  }

  @UseGuards(JwtAuthGuard)
  @Post('2fa/setup')
  twoFactorSetup(@CurrentUser() user: SessionUser) {
    return this.twoFactor.setup(user.id);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(JwtAuthGuard)
  @Post('2fa/enable')
  @UsePipes(new ZodValidationPipe(twoFactorCodeSchema))
  twoFactorEnable(
    @CurrentUser() user: SessionUser,
    @Body() body: { code: string },
  ) {
    return this.twoFactor.enable(user.id, body.code);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(JwtAuthGuard)
  @Post('2fa/disable')
  @UsePipes(new ZodValidationPipe(twoFactorDisableSchema))
  twoFactorDisable(
    @CurrentUser() user: SessionUser,
    @Body() body: { password: string; code: string },
  ) {
    return this.twoFactor.disable(user.id, body.password, body.code);
  }

  // An owner/admin unlocks a staff member who lost their authenticator.
  @Auth('users.manage')
  @Post('2fa/reset/:userId')
  twoFactorReset(
    @CurrentUser() user: SessionUser,
    @Param('userId') userId: string,
  ) {
    return this.twoFactor.adminReset(user.id, user.restaurantId, userId, user);
  }

  @UseGuards(JwtAuthGuard)
  @Get('me')
  me(@CurrentUser() user: unknown) {
    return { user, idleTimeoutMinutes: idleTimeoutMs() / 60_000 };
  }

  // RestroFlow staff idle timeout: called by the browser (at most about once a
  // minute) when the person actually uses the screen. The guard has already
  // rejected an idle, revoked or expired session.
  @UseGuards(JwtAuthGuard)
  @Post('activity')
  async activity(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { cookieName } = requireRequestSessionCookie(req);
    const touched = await this.authService.touchSession(
      extractSessionToken(req) ?? '',
    );
    if (touched) {
      res.cookie(
        cookieName,
        touched.token,
        sessionCookieOptions(touched.maxAgeMs),
      );
    }
    return { idleTimeoutMinutes: idleTimeoutMs() / 60_000 };
  }

  // Public and unauthenticated — the marketing/login page needs this before
  // anyone is signed in, to decide whether to show the full landing pitch
  // (no restaurant registered on this instance yet) or just Sign in + View
  // documentation (someone already completed setup, so this is a live
  // business instance, not an unclaimed install).
  @Get('setup-status')
  async setupStatus() {
    return this.authService.signupState();
  }

  // Every tab that signs in gets its own cookie, so clear the ones no tab can
  // use any more; left alone they pile up until the browser's requests are
  // refused for being too large.
  private dropStaleSessionCookies(req: Request, res: Response, keep: string) {
    for (const name of staleSessionCookies(req.cookies, keep)) {
      res.clearCookie(name, sessionCookieOptions());
    }
  }

  private setSessionCookie(res: Response, token: string, cookieName: string) {
    res.cookie(cookieName, token, sessionCookieOptions(COOKIE_MAX_AGE_MS));
  }
}
