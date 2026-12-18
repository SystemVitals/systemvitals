import { Field, ID, ObjectType } from '@nestjs/graphql';

/** What the consent page shows about a pending authorization request. */
@ObjectType()
export class OAuthAuthorizationRequestModel {
  @Field(() => ID) id!: string;
  /** Self-declared name from the client metadata document. */
  @Field() clientName!: string;
  /** Real host of the client_id URL, shown next to the name. */
  @Field() clientHost!: string;
  @Field() scope!: string;
  @Field() expiresAt!: Date;
}

/** Where the consent page sends the browser after a decision. */
@ObjectType()
export class OAuthRedirect {
  @Field() redirectUrl!: string;
}

/** An app the user connected through OAuth (an active grant). */
@ObjectType()
export class ConnectedAppModel {
  @Field(() => ID) id!: string;
  /** Self-declared name from the client metadata document at consent. */
  @Field() clientName!: string;
  /** Real host of the client_id URL. */
  @Field() clientHost!: string;
  @Field() scope!: string;
  @Field() createdAt!: Date;
  @Field(() => Date, { nullable: true }) lastUsedAt!: Date | null;
}
