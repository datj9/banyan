import { Module } from '@nestjs/common';
import { PermissionsService } from '@/permissions/permissions.service';
import { PermissionsController } from '@/permissions/permissions.controller';
import { RoutePermissionGuard } from '@/permissions/route-permission.guard';

@Module({
  providers: [PermissionsService, RoutePermissionGuard],
  controllers: [PermissionsController],
  exports: [PermissionsService, RoutePermissionGuard],
})
export class PermissionsModule {}
