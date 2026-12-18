import { Module } from '@nestjs/common';
import { ClientMetadataResolver } from './client-metadata';
import { ConnectedAppsService } from './connected-apps.service';
import { OAuthAuthorizationService } from './oauth-authorization.service';
import { OAuthTokenService } from './oauth-token.service';
import { OAuthController } from './oauth.controller';
import { OAuthResolver } from './oauth.resolver';

@Module({
  controllers: [OAuthController],
  providers: [
    ClientMetadataResolver,
    OAuthAuthorizationService,
    OAuthTokenService,
    ConnectedAppsService,
    OAuthResolver,
  ],
  exports: [ClientMetadataResolver],
})
export class OAuthModule {}
