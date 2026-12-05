import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { IsIn, IsNotEmpty, IsOptional, IsString, IsUrl, MaxLength } from 'class-validator';
import { JwtAuthGuard } from '@/auth/jwt-auth.guard';
import { RolesGuard } from '@/hr/roles.guard';
import { Roles } from '@/hr/roles.decorator';
import { LlmConfigService } from '@/llm/llm-config.service';
import { LlmModelCatalogService } from '@/llm/llm-model-catalog.service';
import {
  COMPATIBLE_KINDS,
  LLM_PROVIDER_KINDS,
  type LlmProviderKind,
} from '@/llm/providers/provider.types';

interface AuthedRequest extends Request {
  user: { id: string; email: string; role: string };
}

class UpdateLlmConfigBody {
  @IsIn(LLM_PROVIDER_KINDS)
  provider!: LlmProviderKind;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  model!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  fastModel!: string;

  @IsOptional()
  @IsUrl({ protocols: ['https'], require_tld: true })
  baseUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  apiKey?: string;
}

class LlmProviderProbeBody {
  @IsIn(LLM_PROVIDER_KINDS)
  provider!: LlmProviderKind;

  @IsOptional()
  @IsUrl({ protocols: ['https'], require_tld: true })
  baseUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  apiKey?: string;
}

class LlmModelProbeBody extends LlmProviderProbeBody {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  model!: string;
}

@ApiTags('admin-llm-config')
@ApiBearerAuth()
@Controller('admin/llm-config')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('system_admin')
export class LlmConfigController {
  constructor(
    private readonly llmConfig: LlmConfigService,
    private readonly modelCatalog: LlmModelCatalogService,
  ) {}

  @Get()
  async get() {
    return this.llmConfig.getAdminView();
  }

  @Put()
  @HttpCode(200)
  async upsert(@Req() req: AuthedRequest, @Body() body: UpdateLlmConfigBody) {
    if (COMPATIBLE_KINDS.has(body.provider) && !body.baseUrl) {
      throw new BadRequestException(`baseUrl is required when provider is '${body.provider}'`);
    }

    return this.llmConfig.upsert(
      {
        provider: body.provider,
        model: body.model,
        fastModel: body.fastModel,
        baseUrl: body.baseUrl ?? null,
        apiKey: body.apiKey ?? null,
      },
      req.user.id,
    );
  }

  @Post('models')
  @HttpCode(200)
  async listModels(@Body() body: LlmProviderProbeBody) {
    return this.modelCatalog.listModels(body);
  }

  @Post('check-provider')
  @HttpCode(200)
  async checkProvider(@Body() body: LlmProviderProbeBody) {
    return this.modelCatalog.checkProvider(body);
  }

  @Post('check-model')
  @HttpCode(200)
  async checkModel(@Body() body: LlmModelProbeBody) {
    return this.modelCatalog.checkModel(body);
  }
}
