import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { ConnectedAppModel } from './models/oauth.models';

/** The account page's view of the user's OAuth grants. */
@Injectable()
export class ConnectedAppsService {
  constructor(private readonly prisma: PrismaService) {}

  /** The user's active grants, newest first. */
  list(userId: string): Promise<ConnectedAppModel[]> {
    return this.prisma.oAuthGrant.findMany({
      where: { userId, revokedAt: null },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        clientName: true,
        clientHost: true,
        scope: true,
        createdAt: true,
        lastUsedAt: true,
      },
    });
  }

  /**
   * Revokes one of the user's active grants, which kills its access and
   * refresh tokens at once. False when the grant is not the user's, is
   * unknown or was already revoked; nothing changes then.
   */
  async revoke(userId: string, grantId: string): Promise<boolean> {
    const { count } = await this.prisma.oAuthGrant.updateMany({
      where: { id: grantId, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return count === 1;
  }
}
