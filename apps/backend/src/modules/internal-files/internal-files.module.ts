import { Module } from '@nestjs/common';
import { BranchAccessService } from '../../common/services/branch-access.service';
import { InternalFilesController } from './internal-files.controller';
import { InternalFilesMigration } from './internal-files.migration';

@Module({
  controllers: [InternalFilesController],
  providers: [BranchAccessService, InternalFilesMigration],
  exports: [InternalFilesMigration],
})
export class InternalFilesModule {}
