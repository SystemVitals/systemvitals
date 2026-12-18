import { Module } from '@nestjs/common';
import { OAuthAccessTokenService } from './oauth-access-token.service';

@Module({
  providers: [OAuthAccessTokenService],
  exports: [OAuthAccessTokenService],
})
export class OAuthCoreModule {}
