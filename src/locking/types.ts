import * as z from "zod/v4";

export const RecordLockKeySchema = z.uuidv4("Invalid Record Lock Key");
export type RecordLockKey = z.infer<typeof RecordLockKeySchema>;

export interface RecordLock {
  key: string;
  _rev: string | null;
  expires: number;
  timer: ReturnType<typeof setTimeout>;
  writing?: boolean;
}

export interface QueuedLock {
  resolve: (key: string) => void;
  reject: (error: Error) => void;
  deadline: number;
  dispose: () => void;
}

export const RecordLockerOptionSchema = z
  .object({
    duration: z.int().min(500).max(30_000).default(10_000),
    timeout: z.int().min(1_000).max(60_000).default(30_000),
    maxQueueSize: z.int().min(10).max(300).default(100),
  })
  .prefault({});

export type RecordLockerOptions = z.input<typeof RecordLockerOptionSchema>;
