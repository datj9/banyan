import { Module } from '@nestjs/common';
import { LlmModule } from '@/llm/llm.module';
import { PermissionsModule } from '@/permissions/permissions.module';
import { HrModule } from '@/hr/hr.module';
import { FeatureGuideController } from '@/feature-guide/feature-guide.controller';
import { FeatureGuideService } from '@/feature-guide/feature-guide.service';
import { FeatureGuideActionsService } from '@/feature-guide/feature-guide-actions.service';

@Module({
  imports: [LlmModule, PermissionsModule, HrModule],
  controllers: [FeatureGuideController],
  providers: [FeatureGuideService, FeatureGuideActionsService],
  exports: [FeatureGuideService],
})
export class FeatureGuideModule {}
