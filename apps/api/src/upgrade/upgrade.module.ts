import { Module } from '@nestjs/common';
import { UpgradePlansController } from '@/upgrade/upgrade-plans.controller';
import { UpgradePlansService } from '@/upgrade/upgrade-plans.service';
import { GithubMrService } from '@/upgrade/github-mr.service';
import { LlmModule } from '@/llm/llm.module';
import { AuthModule } from '@/auth/auth.module';

@Module({
  imports: [LlmModule, AuthModule],
  controllers: [UpgradePlansController],
  providers: [UpgradePlansService, GithubMrService],
})
export class UpgradeModule {}
