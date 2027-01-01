import { NormalizedNameSchema } from "@utils/naming";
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
    NormalizedNameSchema,
    ".",
    ScopeSchema.extract(["data", "index"]),
  ])
  .transform((scope) => scope.toLowerCase());
export type CollectionScope = z.infer<typeof CollectionScopeSchema>;

export const UserPermissionsSchema = z.partialRecord(
  z.union([ScopeSchema, CollectionScopeSchema]),
  GrantSchema,
);
export type UserPermissions = Prettier<z.infer<typeof UserPermissionsSchema>>;
