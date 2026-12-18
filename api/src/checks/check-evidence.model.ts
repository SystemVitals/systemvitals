import { Field, ID, Int, ObjectType } from '@nestjs/graphql';

/** One probe or ping result. No error text, source address or target. */
@ObjectType()
export class CheckEvidenceEvent {
  @Field() timestamp!: Date;
  @Field() status!: string;
  @Field(() => Int, { nullable: true }) responseTimeMs!: number | null;
  @Field(() => Int, { nullable: true }) statusCode!: number | null;
}

/** Read-only operational facts about one check, safe for OAuth clients. */
@ObjectType()
export class CheckEvidenceModel {
  @Field(() => ID) id!: string;
  @Field() type!: string;
  @Field() status!: string;
  @Field(() => Date, { nullable: true }) lastEventAt!: Date | null;
  @Field(() => Date, { nullable: true }) nextExpectedAt!: Date | null;
  @Field(() => Int, { nullable: true }) intervalSeconds!: number | null;
  @Field(() => Int, { nullable: true }) periodSeconds!: number | null;
  @Field(() => Int, { nullable: true }) graceSeconds!: number | null;
  @Field(() => Int, { nullable: true }) timeoutMs!: number | null;
  @Field(() => Int, { nullable: true }) expectedStatus!: number | null;
  @Field(() => [CheckEvidenceEvent]) events!: CheckEvidenceEvent[];
}
