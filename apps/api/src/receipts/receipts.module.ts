import { Module } from '@nestjs/common';
import { LlmModule } from '@/llm/llm.module';
import { ReceiptParserService } from '@/receipts/receipt-parser.service';
import { ReceiptsController } from '@/receipts/receipts.controller';

@Module({
  imports: [LlmModule],
  controllers: [ReceiptsController],
  providers: [ReceiptParserService],
  exports: [ReceiptParserService],
})
export class ReceiptsModule {}
