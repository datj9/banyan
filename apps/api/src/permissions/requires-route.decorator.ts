import { SetMetadata } from '@nestjs/common';

export const ROUTE_KEY_METADATA = 'routeKey';
export const RequiresRoute = (key: string) => SetMetadata(ROUTE_KEY_METADATA, key);
