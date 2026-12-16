import { Controller, Get, Header } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RestaurantProfileService } from './restaurant-profile.service';

/**
 * The restaurant website's data. No sign-in; a strict allow-list of public
 * facts (see RestaurantProfileService.publicView / publicMenu).
 */
@ApiTags('public')
@Controller('v1/public/restaurant')
export class PublicRestaurantController {
  constructor(private readonly profile: RestaurantProfileService) {}

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Header('Cache-Control', 'no-cache')
  @Get()
  get() {
    return this.profile.publicView();
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Header('Cache-Control', 'no-cache')
  @Get('menu')
  menu() {
    return this.profile.publicMenu();
  }
}
