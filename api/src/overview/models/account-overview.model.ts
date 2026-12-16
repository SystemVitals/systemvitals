import {
  Field,
  Float,
  ID,
  Int,
  ObjectType,
  registerEnumType,
} from '@nestjs/graphql';
import { CheckModel } from '../../checks/check.model';

export enum OverviewRange {
  DAY = 'DAY',
  WEEK = 'WEEK',
  MONTH = 'MONTH',
  QUARTER = 'QUARTER',
}
registerEnumType(OverviewRange, {
  name: 'OverviewRange',
  description: 'Reporting window ending now: 24h, 7d, 30d, or 90d.',
});

export enum BrokenState {
  DOWN = 'DOWN',
  LATE = 'LATE',
}
registerEnumType(BrokenState, { name: 'BrokenState' });

/** Organization identity only; never the creator or other members. */
@ObjectType()
export class OverviewOrganization {
  @Field(() => ID) id!: string;
  @Field() name!: string;
  @Field() slug!: string;
}

/** Compact snapshot for navigation and agents, without check secrets. */
@ObjectType()
export class DownCheck {
  @Field(() => ID) id!: string;
  @Field() name!: string;
  @Field() slug!: string;
  @Field() type!: string;
  @Field(() => Int, { nullable: true })
  statusCode!: number | null;
  @Field(() => OverviewOrganization) organization!: OverviewOrganization;
  @Field(() => Date, { nullable: true }) since!: Date | null;
}

@ObjectType()
export class BrokenCheck {
  @Field(() => CheckModel) check!: CheckModel;
  @Field(() => OverviewOrganization) organization!: OverviewOrganization;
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
    description: "DOWN active checks: the latest DOWN event's status or error.",
  })
  reason!: string | null;
}

@ObjectType({
  description:
    'One or more nearby outages of a check, merged for the timeline (at most 200 spans per check).',
})
export class OutageSpan {
  @Field({
    description: "The first merged outage's start, clipped to the range.",
  })
  startedAt!: Date;
  @Field(() => Date, {
    nullable: true,
    description: 'Null while the last merged outage is ongoing.',
  })
  endedAt!: Date | null;
  @Field(() => Int, { description: 'Outages merged into this span.' })
  outageCount!: number;
  @Field(() => Float, {
    description: 'Their clipped durations, summed; gaps between them excluded.',
  })
  brokenSeconds!: number;
}

@ObjectType()
export class CheckBrokenTime {
  @Field(() => CheckModel) check!: CheckModel;
  @Field(() => OverviewOrganization) organization!: OverviewOrganization;
  @Field(() => Float) brokenSeconds!: number;
  @Field(() => Int) outageCount!: number;
  @Field(() => Float) longestOutageSeconds!: number;
  @Field({
    description:
      'Whether the single longest outage is still open; ties prefer the open one.',
  })
  longestOutageOngoing!: boolean;
  @Field({ description: 'Whether any outage of the check is still open.' })
  ongoing!: boolean;
  @Field(() => Float, { nullable: true }) uptimePercent!: number | null;
  @Field(() => [OutageSpan], {
    description:
      'Timeline spans, clipped to the range; nearby outages are merged. Totals count every outage.',
  })
  outages!: OutageSpan[];
}

@ObjectType()
export class OverviewSummary {
  @Field(() => Float, { nullable: true }) uptimePercent!: number | null;
  @Field(() => Float) brokenSeconds!: number;
  @Field(() => Int) outageCount!: number;
  @Field(() => Int) ongoingCount!: number;
  @Field(() => Float, { nullable: true }) medianOutageSeconds!: number | null;
  @Field(() => CheckBrokenTime, { nullable: true })
  longestOutage!: CheckBrokenTime | null;
}

@ObjectType()
export class BrokenTimeBucket {
  @Field() start!: Date;
  @Field(() => Float) brokenSeconds!: number;
}

@ObjectType()
export class OrganizationBrokenTime {
  @Field(() => OverviewOrganization) organization!: OverviewOrganization;
  @Field(() => Float) brokenSeconds!: number;
  @Field(() => Int) outageCount!: number;
}

@ObjectType()
export class AccountOverview {
  @Field() rangeStart!: Date;
  @Field() rangeEnd!: Date;
  @Field(() => Int) organizationCount!: number;
  @Field(() => Int) checkCount!: number;
  @Field(() => [BrokenCheck]) needsFixing!: BrokenCheck[];
  @Field(() => OverviewSummary) summary!: OverviewSummary;
  @Field(() => [BrokenTimeBucket]) buckets!: BrokenTimeBucket[];
  @Field(() => [OrganizationBrokenTime])
  byOrganization!: OrganizationBrokenTime[];
  @Field(() => [CheckBrokenTime]) checks!: CheckBrokenTime[];
}
