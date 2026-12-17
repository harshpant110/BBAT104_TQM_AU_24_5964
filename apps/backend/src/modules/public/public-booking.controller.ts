import {
  Body,
  Controller,
  Get,
  Header,
  Post,
  Query,
  UsePipes,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  publicBookingSchema,
  type PublicBookingDto,
} from '@nodedr-restaurant/types';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { PublicBookingService } from './public-booking.service';

// RestroFlow phase 6: table booking from the restaurant website. No account;
// the booking's manage/cancel link (v1/public/reservations/:token) is the
// guest's only credential afterwards.
@ApiTags('public')
@Controller('v1/public/booking')
export class PublicBookingController {
  constructor(private readonly booking: PublicBookingService) {}

  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('availability')
  availability(@Query('date') date = '', @Query('guests') guests = '2') {
    const n = Math.floor(Number(guests));
    return this.booking.availability(
      String(date),
      Number.isFinite(n) ? Math.min(Math.max(n, 1), 50) : 2,
    );
  }

  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post()
  @UsePipes(new ZodValidationPipe(publicBookingSchema))
  book(@Body() body: unknown) {
    return this.booking.book(body as PublicBookingDto);
  }
}
