import { Args, Context, ID, Mutation, Query, Resolver } from '@nestjs/graphql';
import type { FastifyRequest } from 'fastify';
import { AccountSessionOnly } from '../auth/account-session.guard';
import type { JwtUser } from '../auth/jwt.strategy';
import { CurrentUser } from '../common/current-user.decorator';
import {
  bindingCookieName,
  OAuthAuthorizationService,
} from './oauth-authorization.service';
import {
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
 * Consent operations for the frontend page. Session only: PATs, OAuth
 * tokens and impersonated sessions are rejected.
 */
@Resolver()
@AccountSessionOnly()
export class OAuthResolver {
  constructor(private readonly authorization: OAuthAuthorizationService) {}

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
}
