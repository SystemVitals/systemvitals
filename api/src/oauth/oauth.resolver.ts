import { Args, Context, ID, Mutation, Query, Resolver } from '@nestjs/graphql';
import type { FastifyRequest } from 'fastify';
import { AccountSessionOnly } from '../auth/account-session.guard';
import type { JwtUser } from '../auth/jwt.strategy';
import { CurrentUser } from '../common/current-user.decorator';
import { ConnectedAppsService } from './connected-apps.service';
import {
  bindingCookieName,
  OAuthAuthorizationService,
} from './oauth-authorization.service';
import {
  ConnectedAppModel,
  OAuthAuthorizationRequestModel,
  OAuthRedirect,
} from './models/oauth.models';

/** The binding cookie `GET /oauth/authorize` set for this request, if sent. */
function bindingSecret(
  request: FastifyRequest,
  requestId: string,
): string | undefined {
  const value = request.cookies?.[bindingCookieName(requestId)];
  return typeof value === 'string' ? value : undefined;
}

/**
 * Consent and connected-app operations for the frontend. Session only:
 * PATs, OAuth tokens and impersonated sessions are rejected.
 */
@Resolver()
@AccountSessionOnly()
export class OAuthResolver {
  constructor(
    private readonly authorization: OAuthAuthorizationService,
    private readonly connected: ConnectedAppsService,
  ) {}

  @Query(() => OAuthAuthorizationRequestModel)
  oauthAuthorizationRequest(
    @CurrentUser() user: JwtUser,
    @Args('id', { type: () => ID }) id: string,
    @Context('req') request: FastifyRequest,
  ): Promise<OAuthAuthorizationRequestModel> {
    return this.authorization.describe(
      user.userId,
      id,
      bindingSecret(request, id),
    );
  }

  @Mutation(() => OAuthRedirect)
  async approveOAuthAuthorization(
    @CurrentUser() user: JwtUser,
    @Args('id', { type: () => ID }) id: string,
    @Context('req') request: FastifyRequest,
  ): Promise<OAuthRedirect> {
    return {
      redirectUrl: await this.authorization.approve(
        user.userId,
        id,
        bindingSecret(request, id),
      ),
    };
  }

  @Mutation(() => OAuthRedirect)
  async denyOAuthAuthorization(
    @CurrentUser() user: JwtUser,
    @Args('id', { type: () => ID }) id: string,
    @Context('req') request: FastifyRequest,
  ): Promise<OAuthRedirect> {
    return {
      redirectUrl: await this.authorization.deny(
        user.userId,
        id,
        bindingSecret(request, id),
      ),
    };
  }

  @Query(() => [ConnectedAppModel])
  connectedApps(@CurrentUser() user: JwtUser): Promise<ConnectedAppModel[]> {
    return this.connected.list(user.userId);
  }

  /** False when the app is not the user's or was already revoked. */
  @Mutation(() => Boolean)
  revokeConnectedApp(
    @CurrentUser() user: JwtUser,
    @Args('id', { type: () => ID }) id: string,
  ): Promise<boolean> {
    return this.connected.revoke(user.userId, id);
  }
}
