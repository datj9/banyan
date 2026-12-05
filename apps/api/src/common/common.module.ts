import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { FileDownloadTokenService } from '@/common/file-download-token';
import { FileDownloadController } from '@/common/file-download.controller';
import { S3ClientService } from '@/common/s3-client.service';

// Cross-cutting building blocks (token signing, public file streaming) that
// don't fit a single feature module. Importers get FileDownloadTokenService
// for minting capability tokens; the public download endpoint is registered
// here once.
@Module({
  imports: [JwtModule.register({})],
  controllers: [FileDownloadController],
  providers: [FileDownloadTokenService, S3ClientService],
  exports: [FileDownloadTokenService, S3ClientService],
})
export class CommonModule {}
