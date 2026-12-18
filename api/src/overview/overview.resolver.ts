import { Args, Query, Resolver } from '@nestjs/graphql';
import { UseGuards } from '@nestjs/common';
import { ApiAuthGuard } from '../tokens/api-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import type { ApiPrincipal } from '../tokens/api-principal';
import {
  AccountOverview,
  DownCheck,
  OverviewRange,
} from './models/account-overview.model';
import { HealthOverview } from './models/health-overview.model';
import { OverviewService } from './overview.service';

@Resolver(() => AccountOverview)
@UseGuards(ApiAuthGuard)
export class OverviewResolver {
  constructor(private readonly overviewService: OverviewService) {}

  @Query(() => [DownCheck])
  accountDownChecks(
    @CurrentUser() principal: ApiPrincipal,
  ): Promise<DownCheck[]> {
    return this.overviewService.accountDownChecks(principal.userId);
  }

  @Query(() => AccountOverview)
  accountOverview(
    @CurrentUser() principal: ApiPrincipal,
    @Args('range', { type: () => OverviewRange }) range: OverviewRange,
    @Args('timeZone', { nullable: true }) timeZone?: string,
  ): Promise<AccountOverview> {
    return this.overviewService.accountOverview(
      principal.userId,
      range,
      timeZone,
    );
  }

  @Query(() => HealthOverview)
  healthOverview(
    @CurrentUser() principal: ApiPrincipal,
    @Args('range', { type: () => OverviewRange }) range: OverviewRange,
    @Args('timeZone', { nullable: true }) timeZone?: string,
  ): Promise<HealthOverview> {
    return this.overviewService.healthOverview(
      principal.userId,
      range,
      timeZone,
    );
  }
}
