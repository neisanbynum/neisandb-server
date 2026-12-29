export interface RecordLock {
  key: string;
  expires: number;
}

export interface QueuedLock {
  resolve: (key: string) => void;
  reject: (error: Error) => void;
  deadline: number;
  dispose: () => void;
}

export interface RecordLockerOptions {
  duration?: number;
  timeout?: number;
  maxQueueSize?: number;
}
