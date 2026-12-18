import { Module } from '@nestjs/common';
import { ClientMetadataResolver } from './client-metadata';
import { OAuthAuthorizationService } from './oauth-authorization.service';
import { OAuthController } from './oauth.controller';
import { OAuthResolver } from './oauth.resolver';

@Module({
  controllers: [OAuthController],
  providers: [ClientMetadataResolver, OAuthAuthorizationService, OAuthResolver],
  exports: [ClientMetadataResolver],
})
export class OAuthModule {}
