import type { Document, UpdateData } from "./types";

function isDocument(value: unknown): value is Document {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function set(document: Document, path: string, value: Document[string]): void {
  const keys = path.split(".");
  const property = keys.pop()!;

  let current = document;

  for (const key of keys) {
    if (!Object.hasOwn(current, key)) {
      current[key] = {};
    }

    const child = current[key];

    if (!isDocument(child)) {
      throw new TypeError(`Cannot traverse non-object property "${key}"`);
    }

    current = child;
  }

  current[property] = value;
}

function unset(document: Document, path: string): void {
  const keys = path.split(".");
  const property = keys.pop()!;

  let current = document;

  for (const key of keys) {
    if (!Object.hasOwn(current, key)) return;

    const child = current[key];

    if (!isDocument(child)) return;

    current = child;
  }

  delete current[property];
}

export function applyUpdate(document: Document, update: UpdateData): Document {
  for (const [path, value] of Object.entries(update.$set ?? {})) {
    set(document, path, value);
  }

  for (const path of update.$unset ?? []) {
    unset(document, path);
  }

  return document;
}
