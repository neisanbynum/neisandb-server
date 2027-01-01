import { RecordLockerOptionSchema, RecordLockKeySchema } from "@locking/types";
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

export const ReturnedDocumentSchema = z
  .object({
    _id: DocumentIDSchema,
  })
  .catchall(z.json())
  .transform((doc) => {
    if ("_rev" in doc) delete doc._rev;
    return doc;
  });
export type ReturnedDocument = z.infer<typeof ReturnedDocumentSchema>;

// Collection
export const CollectionOptionSchema = RecordLockerOptionSchema;
export type CollectionOptions = z.input<typeof CollectionOptionSchema>;

// Acquire Operation
export const AcquireReturnSchema = z.object({
  key: RecordLockKeySchema,
  document: ReturnedDocumentSchema,
});
export type AcquireReturn = z.infer<typeof AcquireReturnSchema>;

// Find Operation
export const FindValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
  z.array(z.json()).transform((value) => ({
    $eq: value,
  })),
]);
export type FindValue = z.input<typeof FindValueSchema>;

export const FindOperatorSchema = z
  .strictObject({
    // Comparison
    $eq: z.json().optional(),
    $ne: z.json().optional(),
    $gt: z.json().optional(),
    $gte: z.json().optional(),
    $lt: z.json().optional(),
    $lte: z.json().optional(),

    // Membership
    $in: z.array(z.json()).optional(),
    $nin: z.array(z.json()).optional(),

    // Element
    $exists: z.boolean().optional(),
    $type: z
      .enum(["null", "boolean", "number", "string", "array", "object"])
      .optional(),

    // Array
    $all: z.array(z.json()).optional(),
    $size: z.int().nonnegative().optional(),

    // Evaluation
    $regex: z
      .string()
      .refine((pattern) => {
        try {
          new RegExp(pattern);
          return true;
        } catch {
          return false;
        }
      }, "Invalid regular expression")
      .optional(),
    $mod: z.tuple([z.int().refine((value) => value !== 0), z.int()]).optional(),
  })
  .refine((operators) => Object.keys(operators).length > 0, {
    error: "At least one comparison operator is required",
  });
export type FindOperator = z.infer<typeof FindOperatorSchema>;

export const FindConditionSchema = z.union([
  FindValueSchema,
  FindOperatorSchema,
]);
export type FindCondition = z.input<typeof FindConditionSchema>;

export const FindFilterSchema: z.ZodType<FindFilter> = z.lazy(() =>
  z.record(z.string(), z.unknown()).transform((filter, ctx) => {
    const result: FindFilter = {};

    for (const [key, value] of Object.entries(filter)) {
      const schema = (() => {
        switch (key) {
          case "$and":
          case "$or":
          case "$nor":
            return z.array(FindFilterSchema).nonempty();

          case "$not":
            return FindFilterSchema;

          default:
            return key.startsWith("$") ? undefined : FindConditionSchema;
        }
      })();

      if (!schema) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `Unknown logical operator "${key}"`,
        });
        continue;
      }

      const parsed = schema.safeParse(value);

      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          ctx.addIssue({
            code: "custom",
            path: [key, ...issue.path],
            message: issue.message,
          });
        }

        continue;
      }

      result[key] = parsed.data;
    }

    return result;
  }),
);
export type FindFilter = {
  [key: string]: FindCondition | FindFilter | Array<FindFilter>;
};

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

export const QueryReturnSchema = z.array(
  z
    .object({
      _id: DocumentIDSchema,
      _rev: z.string(),
    })
    .catchall(z.json()),
);
export type QueryReturn = z.infer<typeof QueryReturnSchema>;

export const FindManyResultSchema = z.array(ReturnedDocumentSchema);
export type FindManyResult = z.infer<typeof FindManyResultSchema>;

// Index Operation
export const CreateIndexOptionSchema = z.object({
  fields: z
    .array(z.string().nonempty())
    .min(1)
    .transform((fields) => [...new Set(fields)]),
  name: z.string().nonempty().optional(),
  ddoc: z.string().nonempty().optional(),
  type: z.enum(["json"]).default("json"),
  partial_filter_selector: FindFilterSchema.optional(),
});
export type CreateIndexOptions = z.input<typeof CreateIndexOptionSchema>;

export const DeleteIndexOptionSchema = z.object({
  name: z.string().nonempty(),
  ddoc: z.string().nonempty(),
  type: z.enum(["json"]).default("json"),
});
export type DeleteIndexOptions = z.input<typeof DeleteIndexOptionSchema>;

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

// Update Operation
export const UpdatePathSchema = z
  .string()
  .nonempty()
  .refine(
    (path) => !path.startsWith("_"),
    "Cannot modify reserved document properties",
  )
  .refine(
    (path) =>
      path
        .split(".")
        .every(
          (key) =>
            key.length > 0 &&
            !["__proto__", "constructor", "prototype"].includes(key),
        ),
    "Invalid document property path",
  );

export const UpdateDataSchema = z
  .strictObject({
    $set: z.record(UpdatePathSchema, z.json()).optional(),
    $unset: z.array(UpdatePathSchema).optional(),
  })
  .refine(
    (data) =>
      Object.keys(data.$set ?? {}).length > 0 || (data.$unset?.length ?? 0) > 0,
    "At least one update operation is required",
  )
  .refine((data) => {
    const paths = [...Object.keys(data.$set ?? {}), ...(data.$unset ?? [])];

    const seen = new Set(paths);

    if (seen.size !== paths.length) return false;

    return paths.every((path) => {
      for (let i = path.indexOf("."); i !== -1; i = path.indexOf(".", i + 1)) {
        if (seen.has(path.slice(0, i))) return false;
      }

      return true;
    });
  }, "Conflicting update paths");
export type UpdateData = z.input<typeof UpdateDataSchema>;
