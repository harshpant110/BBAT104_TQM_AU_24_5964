import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  customerPaySchema,
  customerTakeawayOrderSchema,
  publicTakeawayCancelSchema,
  type CustomerPayDto,
  type CustomerTakeawayOrderDto,
  type PublicTakeawayCancelDto,
} from '@nodedr-restaurant/types';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { CustomerPrincipal } from '../customer-accounts/customer-accounts.service';
import {
  CurrentCustomer,
  CustomerAuthGuard,
} from '../customer-accounts/customer-auth.guard';
import { CustomerOrdersService } from './customer-orders.service';

// A signed-in customer's own orders. No price, payment status, table or staff field is ever accepted from here.
@ApiTags('customer')
@UseGuards(CustomerAuthGuard)
@Controller('v1/customer/orders')
export class CustomerOrdersController {
  constructor(private readonly orders: CustomerOrdersService) {}

  // Counted per IP address, and many phones share one (mobile networks, the restaurant's Wi-Fi).
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('takeaway')
  takeaway(
    @CurrentCustomer() c: CustomerPrincipal,
    @Body(new ZodValidationPipe(customerTakeawayOrderSchema))
    dto: CustomerTakeawayOrderDto,
  ) {
    return this.orders.placeTakeaway(c, dto);
  }

  @Get()
  list(@CurrentCustomer() c: CustomerPrincipal) {
    return this.orders.list(c);
  }

  @Get(':id')
  get(@CurrentCustomer() c: CustomerPrincipal, @Param('id') id: string) {
    return this.orders.get(c, id);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post(':id/pay')
  @HttpCode(200)
  pay(
    @CurrentCustomer() c: CustomerPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(customerPaySchema)) dto: CustomerPayDto,
    @Headers('origin') origin?: string,
  ) {
    return this.orders.pay(c, id, dto, origin);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post(':id/cancel')
  @HttpCode(200)
  cancel(
    @CurrentCustomer() c: CustomerPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(publicTakeawayCancelSchema))
    dto: PublicTakeawayCancelDto,
  ) {
    return this.orders.cancel(c, id, dto.reason);
  }
}
