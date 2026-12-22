import { AllergensModule } from '../allergens/allergens.module';
import { Module } from '@nestjs/common';
import { NotificationsModule } from '../../notifications/notifications.module';
import { PaymentGatewaysModule } from '../../payment-gateways/payment-gateways.module';
import { BillShareModule } from '../bill-share/bill-share.module';
import { CustomerAccountsModule } from '../customer-accounts/customer-accounts.module';
import { OrdersModule } from '../orders/orders.module';
import { RatingsModule } from '../ratings/ratings.module';
import { TablesModule } from '../tables/tables.module';
import { CustomerOrdersController } from './customer-orders.controller';
import { CustomerOrdersService } from './customer-orders.service';
import { PublicTrackController } from './public-track.controller';
import { PublicBookingController } from './public-booking.controller';
import { PublicBookingService } from './public-booking.service';
import { PublicTakeawayController } from './public-takeaway.controller';
import { PublicTakeawayService } from './public-takeaway.service';
import { PublicTrackService } from './public-track.service';
import { PublicBillController } from './public-bill.controller';
import { PublicBillService } from './public-bill.service';
import { PublicKioskController } from './public-kiosk.controller';
import { PublicKioskService } from './public-kiosk.service';
import { PublicMenuController } from './public-menu.controller';
import { PublicMenuService } from './public-menu.service';
import { PublicReservationsController } from './public-reservations.controller';
import { PublicReservationsService } from './public-reservations.service';
import { ReservationsModule } from '../reservations/reservations.module';

@Module({
  imports: [
    AllergensModule,
    OrdersModule,
    NotificationsModule,
    PaymentGatewaysModule,
    TablesModule,
    RatingsModule,
    BillShareModule,
    ReservationsModule,
    CustomerAccountsModule,
  ],
  controllers: [
    PublicMenuController,
    PublicKioskController,
    PublicBillController,
    PublicTrackController,
    PublicReservationsController,
    PublicTakeawayController,
    PublicBookingController,
    CustomerOrdersController,
  ],
  providers: [
    PublicMenuService,
    PublicKioskService,
    PublicBillService,
    PublicTrackService,
    PublicReservationsService,
    PublicTakeawayService,
    PublicBookingService,
    CustomerOrdersService,
  ],
})
export class PublicModule {}
