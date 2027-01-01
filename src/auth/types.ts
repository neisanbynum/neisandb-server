import { DocumentIDSchema, type DocumentID } from "@collection/types";
import { NORMALIZED_NAME_PATTERN } from "@utils/naming";
import * as z from "zod/v4";
export const PermissionSchema = z.enum(["read", "write", "modify", "delete"]);
export type Permission = z.infer<typeof PermissionSchema>;

export const UserSchema = z.object({
  _id: DocumentIDSchema,
  username: z.string().min(4),
  password: z.string().min(16).max(128),
  disabled: z.boolean(),
  created: z.coerce.number(),
  updated: z.coerce.number(),
});
export type DatabaseUser = z.infer<typeof UserSchema>;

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
