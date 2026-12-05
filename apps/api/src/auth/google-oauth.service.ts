import { Injectable, UnauthorizedException } from '@nestjs/common';
import { google } from 'googleapis';

@Injectable()
export class GoogleOAuthService {
  private readonly client: InstanceType<typeof google.auth.OAuth2> | null;

  constructor() {
    const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
    const redirectUri = process.env.GOOGLE_OAUTH_REDIRECT_URI;
    if (!clientId || !clientSecret || !redirectUri) {
      this.client = null;
      return;
    }
    this.client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);
  }

  get isConfigured(): boolean {
    return !!this.client;
  }

  /** Generate the Google consent screen URL. */
  getAuthUrl(state?: string): string {
    if (!this.client) throw new Error('Google OAuth not configured');
    return this.client.generateAuthUrl({
      access_type: 'offline',
      scope: ['openid', 'email', 'profile'],
      prompt: 'select_account',
      state,
    });
  }

  /** Exchange authorization code for user info. Returns { email, googleId, name }. */
  async exchangeCode(code: string): Promise<{ email: string; googleId: string; name: string }> {
    if (!this.client) throw new Error('Google OAuth not configured');
    const { tokens } = await this.client.getToken(code);
    this.client.setCredentials(tokens);

    const idToken = tokens.id_token;
    if (!idToken) throw new UnauthorizedException('Google did not return an id_token');

    const ticket = await this.client.verifyIdToken({
      idToken,
      audience: process.env.GOOGLE_OAUTH_CLIENT_ID,
    });
    const payload = ticket.getPayload();
    if (!payload || !payload.email) {
      throw new UnauthorizedException('Google account has no email');
    }
    return {
      email: payload.email.toLowerCase(),
      googleId: payload.sub,
      name: payload.name ?? payload.email.split('@')[0] ?? 'User',
    };
  }
}
