import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  UsePipes,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  publicTakeawayCancelSchema,
  publicTakeawayOrderSchema,
  type PublicTakeawayCancelDto,
  type PublicTakeawayOrderDto,
} from '@nodedr-restaurant/types';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { PublicTakeawayService } from './public-takeaway.service';

// RestroFlow phase 6: guest takeaway from the restaurant website. Deliberately
// unauthenticated; bounded per IP because it creates real kitchen tickets
// (which still wait for staff acceptance unless the branch auto-confirms).
@ApiTags('public')
@Controller('v1/public/takeaway')
export class PublicTakeawayController {
  constructor(private readonly takeaway: PublicTakeawayService) {}

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('menu')
  menu() {
    return this.takeaway.getMenu();
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('order')
  @UsePipes(new ZodValidationPipe(publicTakeawayOrderSchema))
  order(@Body() body: unknown) {
    return this.takeaway.createOrder(body as PublicTakeawayOrderDto);
  }

  // RestroFlow: the guest cancels while the kitchen has not started; signed link only.
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('status/:token/cancel')
  @HttpCode(200)
  cancel(
    @Param('token') token: string,
    @Body(new ZodValidationPipe(publicTakeawayCancelSchema))
    body: PublicTakeawayCancelDto,
  ) {
    return this.takeaway.cancel(token, body.reason);
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('status/:token')
  status(@Param('token') token: string) {
    return this.takeaway.status(token);
  }
}
