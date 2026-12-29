import * as z from "zod/v4";

export const DocumentSchema = z
  .record(
    z.string("Document keys must be string values"),
    z.json("Document values must be JSON compatible"),
  )
  .refine((doc) => !("_rev" in doc), {
    error: `Inserted document cannot contain reserved key "_rev"`,
    path: ["_rev"],
  })
  .refine((doc) => !("_deleted" in doc), {
    error: `Inserted document cannot contain reserved key "_deleted"`,
    path: ["_deleted"],
  })
  .refine((doc) => !("_id" in doc), {
    error: `Inserted document cannot contain reserved key "_id"`,
    path: ["_id"],
  })
  .refine((doc) => Object.keys(doc).every((key) => !key.startsWith("_")), {
    error: `Inserted document cannot contain reserved keys starting with "_"`,
  });
export type Document = z.infer<typeof DocumentSchema>;

export const DocumentArraySchema = z.array(
  DocumentSchema,
  "Must be an array of documents",
);
export type DocumentArray = Array<Document>;
