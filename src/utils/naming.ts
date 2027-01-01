import * as z from "zod/v4";

export const NORMALIZED_NAME_PATTERN = /[a-zA-Z_][a-zA-Z0-9_]*/;

export const NormalizedNameSchema = z
  .string()
  .regex(NORMALIZED_NAME_PATTERN)
  .toLowerCase();
