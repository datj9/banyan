import { Module } from '@nestjs/common';
import { LlmModule } from '@/llm/llm.module';
import { OcrModule } from '@/ocr/ocr.module';
import { CvParserService } from '@/cv/cv-parser.service';
import { CvController } from '@/cv/cv.controller';

@Module({
  imports: [LlmModule, OcrModule],
  controllers: [CvController],
  providers: [CvParserService],
  exports: [CvParserService],
})
export class CvModule {}
