import { Injectable } from '@nestjs/common';
import { S3Client } from '@aws-sdk/client-s3';

/**
 * Singleton S3Client shared across all controllers.
 * Avoids creating a new connection pool per request.
 */
@Injectable()
export class S3ClientService {
  readonly client: S3Client;

  constructor() {
    this.client = new S3Client({
      endpoint: process.env.S3_ENDPOINT,
      region: process.env.S3_REGION ?? 'us-east-1',
      credentials: {
        accessKeyId: process.env.S3_ACCESS_KEY ?? '',
        secretAccessKey: process.env.S3_SECRET_KEY ?? '',
      },
      forcePathStyle: true,
    });
  }
}
