import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  CUSTOMER_COOKIE,
  CustomerAccountsService,
  type CustomerPrincipal,
} from './customer-accounts.service';

type CustomerRequest = Request & { customer?: CustomerPrincipal };

/** Only a signed-in website customer. Staff sessions do not pass. */
@Injectable()
export class CustomerAuthGuard implements CanActivate {
  constructor(private readonly accounts: CustomerAccountsService) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<CustomerRequest>();
    const customer = await this.accounts.fromToken(
      (req.cookies as Record<string, unknown> | undefined)?.[CUSTOMER_COOKIE],
    );
    if (!customer)
      throw new UnauthorizedException({
        code: 'CUSTOMER_SIGN_IN',
        message: 'Please sign in',
      });
    req.customer = customer;
    return true;
  }
}

export const CurrentCustomer = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) =>
    ctx.switchToHttp().getRequest<CustomerRequest>().customer!,
);
