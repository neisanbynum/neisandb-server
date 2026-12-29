export type Filter = Record<string, unknown>;
export type AcquireReturn = {
  lock: string;
  data: Record<string, unknown>;
};
