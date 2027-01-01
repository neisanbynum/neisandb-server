import * as z from "zod/v4";

export const NORMALIZED_NAME_PATTERN = /[a-zA-Z_][a-zA-Z0-9_]*/;

export const RESERVED_COLLECTION_NAMES = ["__auth__"] as const;
export const NormalizedNameSchema = z
  .string()
  .regex(NORMALIZED_NAME_PATTERN)
  .refine(
    (name) =>
      typeof name === "string" &&
      !RESERVED_COLLECTION_NAMES.includes(name as any),
    {
      error: "Permission scope cannot begin with `__auth__`",
      path: ["permission_scope"],
    },
  )
  .toLowerCase();
