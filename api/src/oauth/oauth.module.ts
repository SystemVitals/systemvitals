import { Module } from '@nestjs/common';
import { ClientMetadataResolver } from './client-metadata';
import { OAuthController } from './oauth.controller';

@Module({
  controllers: [OAuthController],
  providers: [ClientMetadataResolver],
  exports: [ClientMetadataResolver],
})
export class OAuthModule {}
