import { DocumentIDSchema } from "@collection/types";
import { NORMALIZED_NAME_PATTERN, NormalizedNameSchema } from "@utils/naming";
import { password } from "bun";
import * as z from "zod/v4";

type Prettier<T> = { [K in keyof T]: T[K] } & {};

export const PERMISSIONS = ["read", "write", "modify", "delete"] as const;
export const PermissionSchema = z.enum(PERMISSIONS);
export type Permission = z.infer<typeof PermissionSchema>;

export const GrantSchema = z.union([
  z.tuple([z.literal("*")]),
  z
    .array(PermissionSchema)
    .min(1)
    .max(PERMISSIONS.length)
    .refine(
      (grants) => new Set(grants).size === grants.length,
      "Duplicate permissions are not allowed",
    ),
]);
export type Grant = z.infer<typeof GrantSchema>;

export const SCOPES = ["auth", "user", "data", "index"] as const;
export const ScopeSchema = z.enum(SCOPES);
export type Scope = z.infer<typeof ScopeSchema>;

export const CollectionScopeSchema = z
  .templateLiteral([
    z.string().regex(NORMALIZED_NAME_PATTERN),
    ".",
    ScopeSchema.extract(["data", "index"]),
  ])
  .refine(
    (scope) => NormalizedNameSchema.safeParse(scope.split(".")[0]).success,
    "Invalid collection name",
  )
  .transform((scope) => scope.toLowerCase() as typeof scope);
export type CollectionScope = z.infer<typeof CollectionScopeSchema>;

export const PermissionsRecord = z.partialRecord(
  z.union([ScopeSchema, CollectionScopeSchema]),
  GrantSchema,
);
export const UserPermissionsSchema = z
  .record(z.string(), z.unknown())
  .refine((input) => {
    const keys = Object.keys(input);

    return new Set(keys.map((key) => key.toLowerCase())).size === keys.length;
  }, "Duplicate normalized permission scope")
  .pipe(PermissionsRecord);
export type UserPermissions = Prettier<z.infer<typeof UserPermissionsSchema>>;

export const DatabaseUsernameSchema = z.string().trim().min(4).max(64);
export const DatabaseUserSchema = z.object({
  _id: DocumentIDSchema,
  username: DatabaseUsernameSchema,
  password: z.string().nonempty(),
  active: z.boolean(),
  permissions: UserPermissionsSchema,
  created: z.coerce.number(),
  updated: z.coerce.number(),
});
export type DatabaseUser = z.infer<typeof DatabaseUserSchema>;

export const CreateDatabaseUserSchema = DatabaseUserSchema.pick({
  username: true,
}).extend({
  password: z.string().min(8).max(128),
});
export type CreateDatabaseUserData = z.input<typeof CreateDatabaseUserSchema>;

export const UserSearchSchema = z
  .strictObject({
    username: DatabaseUsernameSchema,
  })
  .or(DocumentIDSchema);
export type UserSearch = z.infer<typeof UserSearchSchema>;
