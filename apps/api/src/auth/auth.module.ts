import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { AuthService } from '@/auth/auth.service';
import { AuthController } from '@/auth/auth.controller';
import { GoogleOAuthController } from '@/auth/google-oauth.controller';
import { GoogleOAuthService } from '@/auth/google-oauth.service';
import { JwtStrategy } from '@/auth/jwt.strategy';
import { StepUpTokenService } from '@/auth/step-up-token';
import { StepUpGuard } from '@/auth/step-up.guard';

@Module({
  imports: [PassportModule.register({ defaultStrategy: 'jwt' }), JwtModule.register({})],
  controllers: [AuthController, GoogleOAuthController],
  providers: [AuthService, JwtStrategy, GoogleOAuthService, StepUpTokenService, StepUpGuard],
  // StepUpTokenService + StepUpGuard are exported so other modules can hard-gate
  // sensitive routes with @RequireStepUp once the web step-up flow exists.
  exports: [AuthService, StepUpTokenService, StepUpGuard],
})
export class AuthModule {}
