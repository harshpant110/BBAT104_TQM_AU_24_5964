import { Module } from '@nestjs/common';
import { AuditModule } from '../../audit/audit.module';
import { AllergensModule } from '../allergens/allergens.module';
import { PublicRestaurantController } from './public-restaurant.controller';
import { RestaurantProfileController } from './restaurant-profile.controller';
import { RestaurantProfileService } from './restaurant-profile.service';

@Module({
  imports: [AuditModule, AllergensModule],
  controllers: [RestaurantProfileController, PublicRestaurantController],
  providers: [RestaurantProfileService],
  exports: [RestaurantProfileService],
})
export class RestaurantProfileModule {}
