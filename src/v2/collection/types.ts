import * as z from "zod/v4";

// Shared
export const DocumentKeySchema = z.string(
  "Document keys must be string values",
);
export const DocumentSchema = z.record(
  DocumentKeySchema,
  z.json("Document values must be JSON compatible"),
);
export type Document = z.infer<typeof DocumentSchema>;

export const DocumentIDSchema = z.uuidv7(`Document "_id" must be UUIDv7`);
export type DocumentID = z.infer<typeof DocumentIDSchema>;

export const DocumentArraySchema = z.array(
  DocumentSchema,
  "Must be an array of documents",
);
export type DocumentArray = Array<Document>;

// Find Operation
export const FindFilterSchema = z.record(
  DocumentKeySchema,
  z.union([
    z.json(),
    z.partialRecord(
      z.enum([
        "$lt",
        "$gt",
        "$lte",
        "$gte",
        "$eq",
        "$ne",
        "$exists",
        "$type",
        "$in",
        "$and",
        "$nin",
        "$all",
        "$size",
        "$or",
        "$nor",
        "$not",
        "$mod",
        "$regex",
        "$elemMatch",
      ]),
      z.json(),
    ),
  ]),
);
export type FindFilter = z.infer<typeof FindFilterSchema>;

export const FindOneSearchSchema = z.union(
  [DocumentIDSchema, FindFilterSchema],
  `"findOne" search must be _id or filter`,
);
export type FindOneSearch = z.infer<typeof FindOneSearchSchema>;

export const FindManySearchSchema = FindFilterSchema;
export type FindManySearch = z.infer<typeof FindManySearchSchema>;

export const FindOptionsSchema = z
  .object({
    fields: z
      .array(DocumentKeySchema)
      .optional()
      .transform((fields) =>
        fields ? [...new Set(["_id", "_rev", ...fields])] : fields,
      ),
    sort: z
      .array(
        z.union([
          DocumentKeySchema,
          z.record(DocumentKeySchema, z.enum(["asc", "desc"])),
        ]),
      )
      .optional(),
    limit: z.int().positive().default(Number.MAX_SAFE_INTEGER),
    skip: z.int().nonnegative().optional(),
  })
  .prefault({});
export type FindOptions = z.input<typeof FindOptionsSchema>;

export const FindOneResultSchema = z
  .object({
    _id: DocumentIDSchema,
    _rev: z.string(),
  })
  .catchall(z.json());
export type FindOneResult = z.infer<typeof FindOneResultSchema>;

export const FindManyResultSchema = z.array(FindOneResultSchema);
export type FindManyResult = z.infer<typeof FindManyResultSchema>;

// Insert Operation
export const InsertDataSchema = DocumentSchema.refine(
  (doc) => !("_rev" in doc),
  {
    error: `Inserted document cannot contain reserved key "_rev"`,
    path: ["_rev"],
  },
)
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
export type InsertData = z.infer<typeof InsertDataSchema>;

export const InsertManyDataSchema = z.array(InsertDataSchema);
export type InsertManyData = z.infer<typeof InsertManyDataSchema>;

export const InsertManyResultSchema = z.object({
  inserted: z.array(
    z.uuidv7(`Inserted "_id"s must be UUID`),
    `Must return array of "inserted._id"s`,
  ),
  errors: z.array(
    z.object(
      {
        index: z.int().nonnegative("Invalid errors array index"),
        message: z.string().nonempty("Invalid insertMany error message"),
      },
      `Invalid "insertMany" error object`,
    ),
  ),
});
export type InsertManyResult = z.infer<typeof InsertManyResultSchema>;
