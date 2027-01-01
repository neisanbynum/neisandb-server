import { DocumentIDSchema } from "@collection/types";
import { NORMALIZED_NAME_PATTERN } from "@utils/naming";
import * as z from "zod/v4";
export const PermissionSchema = z.enum(["read", "write", "modify", "delete"]);
export type Permission = z.infer<typeof PermissionSchema>;

export const LocalDocumentIDSchema = z.regex(
  new RegExp(`^_local(?:/${NORMALIZED_NAME_PATTERN.source})?$`),
);

export const LocalDocumentSchema = z.object({
  _id: LocalDocumentIDSchema,
  permissions: z.record(
    DocumentIDSchema,
    z.partialRecord(z.enum(["data", "index", "auth"]), PermissionSchema),
  ),
});
export type LocalDocument = z.infer<typeof LocalDocumentSchema>;

// export const PermissionScopeSchema = z.enum([
//   "document",
//   "index",
//   "collection",
//   "database",
//   "user",
//   "auth",
// ]);
// export type PermissionScope = z.infer<typeof PermissionScopeSchema>;

// export const PermissionSchema = z.enum([
//   "read",
//   "insert",
//   "acquire",
//   "update",
//   "delete",
//   "readIndexes",
//   "manageIndexes",
//   "mangageCollections",
//   "manageDatabases",
//   "manageUsers",
//   "manageRoles",
// ]);
// export type Permission = z.infer<typeof PermissionSchema>;

// export type Operation =
//   | "find"
//   | "findOne"
//   | "count"
//   | "insert"
//   | "insertMany"
//   | "acquire"
//   | "update"
//   | "replace"
//   | "delete"
//   | "getIndexes"
//   | "createIndex"
//   | "deleteIndex";
// export type OperationPermissionsRecord = Record<Operation, Array<Permission>>;

// export const RoleSchema = z.enum(["user", "admin", "manager"]);

// type PermRecord = {
//   auth?: Array<Permission>;
//   user?: Array<Permission>;
// } & (
//   | {
//       database?:
//         | Array<Permission>
//         | {
//             collection?: Array<Permission>;
//           };
//     }
//   | { [database: string]: Array<Permission> }
// );

// const UserPermissionRecordSchema = z
//   .record(PermissionScopeSchema.extract(["auth", "user"]), PermissionSchema)
//   .and(
//     z
//       .record(
//         PermissionScopeSchema.extract(["database"]),
//         z.array(PermissionSchema),
//       )
//       .or(z.record(NormalizedNameSchema, z.record())),
//   );

export const UserSchema = z.object({
  _id: DocumentIDSchema,
  username: z.string().min(4),
  password: z.string().min(16).max(128),
  disabled: z.boolean(),
  created: z.coerce.number(),
  updated: z.coerce.number(),
});
