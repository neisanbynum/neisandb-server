import * as z from "zod/v4";

export const NormalizedNameSchema = z
  .string()
  .regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/)
  .toLowerCase();
