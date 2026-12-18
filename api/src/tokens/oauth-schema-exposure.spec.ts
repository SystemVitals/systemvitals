import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildSchema,
  getNamedType,
  isInterfaceType,
  isObjectType,
  isUnionType,
  type GraphQLNamedType,
} from 'graphql';
import { OAUTH_HEALTH_OPERATIONS } from './token-policy';

const FORBIDDEN_TYPES = new Set([
  'CheckModel',
  'CheckEventModel',
  'ProjectModel',
]);
const FORBIDDEN_FIELDS = new Set([
  'target',
  'pingSlug',
  'pingKey',
  'agentInstructions',
  'description',
  'error',
  'sourceIp',
  'method',
  'email',
]);

describe('OAuth operation schema exposure', () => {
  const schema = buildSchema(
    readFileSync(join(__dirname, '..', 'schema.gql'), 'utf8'),
  );
  const queryFields = schema.getQueryType()!.getFields();

  it.each([...OAUTH_HEALTH_OPERATIONS])(
    '%s reaches no private type or field',
    (operation) => {
      const field = queryFields[operation];
      expect(field).toBeDefined();
      const seen = new Set<string>();
      const walk = (type: GraphQLNamedType) => {
        if (seen.has(type.name)) return;
        seen.add(type.name);
        expect(FORBIDDEN_TYPES.has(type.name)).toBe(false);
        if (isUnionType(type)) type.getTypes().forEach(walk);
        if (isObjectType(type) || isInterfaceType(type)) {
          for (const child of Object.values(type.getFields())) {
            expect([
              type.name,
              child.name,
              FORBIDDEN_FIELDS.has(child.name),
            ]).toEqual([type.name, child.name, false]);
            walk(getNamedType(child.type));
          }
        }
      };
      walk(getNamedType(field.type));
    },
  );
});
