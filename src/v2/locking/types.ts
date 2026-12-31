import * as z from "zod/v4";

export interface RecordLock {
  key: string;
  _rev?: string;
  expires: number;
  timer: ReturnType<typeof setTimeout>;
  writing: boolean;
}

export interface QueuedLock {
  resolve: (key: string) => void;
  reject: (error: Error) => void;
  deadline: number;
  dispose: () => void;
}

export const RecordLockerOptionSchema = z
  .object({
    duration: z.number().positive().min(500).max(30_000).default(10_000),
    timeout: z.number().positive().min(1_000).max(60_000).default(30_000),
    maxQueueSize: z.number().positive().min(10).max(300).default(100),
  })
  .prefault({});
export type RecordLockerOptions = z.input<typeof RecordLockerOptionSchema>;
