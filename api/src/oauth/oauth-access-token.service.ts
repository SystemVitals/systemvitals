import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { hashToken } from '../tokens/token.util';
import type { OAuthPrincipal } from '../tokens/api-principal';
import { OAUTH_SCOPE, readOAuthSettings } from './oauth-config';

const LAST_USED_REFRESH_MS = 5 * 60_000;

@Injectable()
export class OAuthAccessTokenService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async validate(token: string): Promise<OAuthPrincipal> {
    const settings = readOAuthSettings(this.config);
    if (!settings) throw new UnauthorizedException();

    const record = await this.prisma.oAuthToken.findUnique({
      where: { tokenHash: hashToken(token) },
      include: {
        grant: {
          include: { user: { select: { email: true, suspendedAt: true } } },
        },
      },
    });
    if (!record || record.kind !== 'ACCESS') throw new UnauthorizedException();

    const now = new Date();
    if (record.expiresAt.getTime() <= now.getTime()) {
      throw new UnauthorizedException('Credential expired');
    }
    const { grant } = record;
    if (grant.revokedAt) throw new UnauthorizedException('Credential revoked');
    if (grant.user.suspendedAt) {
      throw new UnauthorizedException('Credential owner account suspended');
    }
    if (grant.resource !== settings.resource) {
      throw new UnauthorizedException();
    }

    if (
      !grant.lastUsedAt ||
      now.getTime() - grant.lastUsedAt.getTime() > LAST_USED_REFRESH_MS
    ) {
      await this.prisma.oAuthGrant.update({
        where: { id: grant.id },
        data: { lastUsedAt: now },
      });
    }

    return {
      userId: grant.userId,
      email: grant.user.email,
      authKind: 'oauth',
      oauth: { grantId: grant.id, scopes: [OAUTH_SCOPE] },
    };
  }
}
