import { DocumentIDSchema, type DocumentID } from "@collection/types";
import { NORMALIZED_NAME_PATTERN, NormalizedNameSchema } from "@utils/naming";
import type { TupleType } from "typescript/sync";
import * as z from "zod/v4";
import { PERMISSIONS } from "./constants";

export const PermissionSchema = z.enum(PERMISSIONS);
export type Permission = z.infer<typeof PermissionSchema>;

export const GrantsSchema = z.union([
  z.tuple([z.literal("*")]),
  z
    .array(PermissionSchema)
    .min(1)
    .max(4)
    .refine(
      (grants) => new Set(grants).size === grants.length,
      "Duplicate permissions are not allowed",
    ),
]);
export type Grants = z.infer<typeof GrantsSchema>;

export const DatabasePermissionsSchema = z.strictObject({
  data: GrantsSchema.optional(),
  user: GrantsSchema.optional(),
  auth: GrantsSchema.optional(),
});
export type DatabasePermissions = z.infer<typeof DatabasePermissionsSchema>;

export const CollectionPermissionsSchema = z.record(
  NormalizedNameSchema.refine(
    (name) => !name.startsWith("__"),
    "Reserved collection name",
  ),
  GrantsSchema,
);
export type CollectionPermissions = z.infer<typeof CollectionPermissionsSchema>;

export type Permissions = {
  __database__?: DatabasePermissions;
  [collection: string]: DatabasePermissions | Grants | undefined;
};
export const PermissionsSchema = z
  .record(z.string(), z.unknown())
  .transform((permissions, ctx) => {
    const { __database__, ...collections } = permissions;

    const database =
      DatabasePermissionsSchema.optional().safeParse(__database__);

    const result = CollectionPermissionsSchema.safeParse(collections);

    if (!database.success) {
      for (const issue of database.error.issues) {
        ctx.addIssue({
          code: "custom",
          path: ["__database__", ...issue.path],
          message: issue.message,
        });
      }
    }

    if (!result.success) {
      for (const issue of result.error.issues) {
        ctx.addIssue({
          code: "custom",
          path: issue.path,
          message: issue.message,
        });
      }
    }

    if (!database.success || !result.success) {
      return z.NEVER;
    }

    return {
      ...result.data,
      __database__: database.data,
    };
  });
type CollectionName<T extends string> = T extends "___database__"
  ? never
  : string;
export type UserPermissions<
  Names extends string = "",
  Keys extends CollectionName<Names> = CollectionName<Names>,
> = {
  __database__?: DatabasePermissions;
} & Partial<Record<Keys, Grants>>;

const Perms: UserPermissions<"users"> = {
  __database__: {
    data: ["*"],
    user: ["*"],
    auth: ["*"],
  },
  users: ["read"],
};

export const UserSchema = z.object({
  _id: DocumentIDSchema,
  username: z.string().min(4),
  password: z.string().min(16).max(128),
  permissions: PermissionsSchema,
  disabled: z.boolean(),
  created: z.coerce.number(),
  updated: z.coerce.number(),
});
export type DatabaseUser = z.infer<typeof UserSchema>;
