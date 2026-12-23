import { Module } from '@nestjs/common';
import { CustomerAccountsController } from './customer-accounts.controller';
import { CustomerAccountsService } from './customer-accounts.service';
import { CustomerAuthGuard } from './customer-auth.guard';

@Module({
  controllers: [CustomerAccountsController],
  providers: [CustomerAccountsService, CustomerAuthGuard],
  exports: [CustomerAccountsService, CustomerAuthGuard],
})
export class CustomerAccountsModule {}
