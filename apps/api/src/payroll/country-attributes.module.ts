import { Module } from '@nestjs/common';
import { CountryAttributesService } from '@/payroll/country-attributes.service';

// Standalone so consumers (e.g. AdminModule's profile validation) don't need
// to import all of PayrollModule (runner, queues, processors) for one service.
@Module({
  providers: [CountryAttributesService],
  exports: [CountryAttributesService],
})
export class CountryAttributesModule {}
