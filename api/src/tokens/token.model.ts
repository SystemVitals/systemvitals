import { Field, ID, ObjectType } from '@nestjs/graphql';

export type CredentialMode =
  'SESSION' | 'LEGACY_BROAD' | 'PROJECT_SCOPED' | 'ACCOUNT' | 'OAUTH';

@ObjectType()
export class ApiTokenModel {
  @Field(() => ID) id!: string;
  @Field() name!: string;
  @Field() prefix!: string;
  @Field(() => [String]) scopes!: string[];
  @Field(() => ID, { nullable: true }) organizationId?: string | null;
  @Field(() => ID, {
    nullable: true,
    deprecationReason: 'Use organizationId.',
  })
  projectId?: string | null;
  @Field(() => String, { nullable: true })
  projectName?: string | null;
  @Field({ nullable: true }) organizationName?: string;
  @Field({ nullable: true }) expiresAt?: Date;
  @Field({ nullable: true }) lastUsedAt?: Date;
  @Field({ nullable: true }) revokedAt?: Date;
  @Field() createdAt!: Date;
}

@ObjectType()
export class ApiTokenCreateResult extends ApiTokenModel {
  @Field() plaintext!: string; // shown ONCE
}

@ObjectType()
export class ApiCredential {
  @Field() authKind!: string;
  @Field() credentialMode!: CredentialMode;
  @Field(() => [String]) capabilities!: string[];
  @Field(() => ID, { nullable: true }) organizationId!: string | null;
  @Field(() => String, { nullable: true }) organizationName!: string | null;
  @Field(() => ID, {
    nullable: true,
    deprecationReason: 'Use organizationId.',
  })
  projectId!: string | null;
  @Field(() => String, {
    nullable: true,
    deprecationReason: 'Use organizationName.',
  })
  projectName!: string | null;
}
