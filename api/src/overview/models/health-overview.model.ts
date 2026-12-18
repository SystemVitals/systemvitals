import { Field, Float, ID, Int, ObjectType } from '@nestjs/graphql';
import {
  BrokenState,
  BrokenTimeBucket,
  OrganizationBrokenTime,
  OverviewOrganization,
} from './account-overview.model';

/** Check identity only: no target, ping slug, runbook or error text. */
@ObjectType()
export class HealthCheckRef {
  @Field(() => ID) id!: string;
  @Field() name!: string;
  @Field() slug!: string;
  @Field() type!: string;
  @Field(() => OverviewOrganization) organization!: OverviewOrganization;
}

@ObjectType()
export class HealthNeedsFixing {
  @Field(() => HealthCheckRef) check!: HealthCheckRef;
  @Field(() => BrokenState) state!: BrokenState;
  @Field({
    description: 'DOWN: when the open outage started. LATE: expected ping.',
  })
  since!: Date;
  @Field(() => Date, {
    nullable: true,
    description: 'LATE only: expected ping plus grace.',
  })
  downAt!: Date | null;
  @Field(() => String, {
    nullable: true,
    description:
      'DOWN HTTP checks: "HTTP <status code>" when one was returned.',
  })
  reason!: string | null;
}

@ObjectType()
export class HealthCheckBrokenTime {
  @Field(() => HealthCheckRef) check!: HealthCheckRef;
  @Field(() => Float) brokenSeconds!: number;
  @Field(() => Int) outageCount!: number;
  @Field(() => Float) longestOutageSeconds!: number;
  @Field() longestOutageOngoing!: boolean;
  @Field() ongoing!: boolean;
  @Field(() => Float, { nullable: true }) uptimePercent!: number | null;
}

@ObjectType()
export class HealthOverviewSummary {
  @Field(() => Float, { nullable: true }) uptimePercent!: number | null;
  @Field(() => Float) brokenSeconds!: number;
  @Field(() => Int) outageCount!: number;
  @Field(() => Int) ongoingCount!: number;
  @Field(() => Float, { nullable: true }) medianOutageSeconds!: number | null;
  @Field(() => HealthCheckBrokenTime, { nullable: true })
  longestOutage!: HealthCheckBrokenTime | null;
}

@ObjectType()
export class HealthOverview {
  @Field() rangeStart!: Date;
  @Field() rangeEnd!: Date;
  @Field(() => Int) organizationCount!: number;
  @Field(() => Int) checkCount!: number;
  @Field(() => HealthOverviewSummary) summary!: HealthOverviewSummary;
  @Field(() => [BrokenTimeBucket]) buckets!: BrokenTimeBucket[];
  @Field(() => [OrganizationBrokenTime])
  byOrganization!: OrganizationBrokenTime[];
  @Field(() => [HealthCheckBrokenTime]) checks!: HealthCheckBrokenTime[];
  @Field(() => [HealthNeedsFixing]) needsFixing!: HealthNeedsFixing[];
}
