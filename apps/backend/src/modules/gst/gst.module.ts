import { Module } from '@nestjs/common';
import { AuditModule } from '../../audit/audit.module';
import { BranchAccessService } from '../../common/services/branch-access.service';
import { BranchTimeService } from '../../common/services/branch-time.service';
import { GstReportsService } from './gst-reports.service';
import { GstController } from './gst.controller';
import { GstService } from './gst.service';

@Module({
  imports: [AuditModule],
  controllers: [GstController],
  providers: [
    GstService,
    GstReportsService,
    BranchAccessService,
    BranchTimeService,
  ],
  exports: [GstService, GstReportsService],
})
export class GstModule {}
