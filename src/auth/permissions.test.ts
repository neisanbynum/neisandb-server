import { test, expect } from "bun:test";
import { UserPermissionsSchema as permissions } from "./types";
import { NormalizedNameSchema } from "@utils/naming";

for (const key of [
  "data",
  "index",
  "auth",
  "user",
  "books.data",
  "books.index",
  "Books.data",
  "my_books2.index",
]) {
  test("accepts and normalizes " + key, () => {
    expect<unknown>(permissions.parse({ [key]: ["read"] })).toEqual({
      [key.toLowerCase()]: ["read"],
    });
  });
}
test("preserves mixed grants", () => {
  const grants = {
    data: ["read"],
    "books.data": ["*"],
    "books.index": ["read", "write", "modify", "delete"],
  };
  expect<unknown>(permissions.parse(grants)).toEqual(grants);
});
test("allows no grants", () => {
  expect<unknown>(permissions.parse({})).toEqual({});
});
for (const key of [
  "books.user",
  "books.auth",
  "books",
  "a.b.data",
  ".data",
  "1books.data",
  "a-b.data",
  "__auth__.data",
  "__AUTH__.index",
]) {
  test("rejects " + key, () => {
    expect(permissions.safeParse({ [key]: ["read"] }).success).toBe(false);
  });
}
for (const grant of [
  [],
  ["read", "read"],
  ["*", "modify"],
  ["unknown"],
  "read",
  null,
]) {
  test("rejects grant " + JSON.stringify(grant), () => {
    expect(permissions.safeParse({ data: grant }).success).toBe(false);
  });
}
test("rejects duplicate normalized keys", () => {
  expect(
    permissions.safeParse({ "books.data": ["read"], "Books.data": ["*"] })
      .success,
  ).toBe(false);
});
test("reserves mixed-case auth collection", () => {
  expect(NormalizedNameSchema.safeParse("__AUTH__").success).toBe(false);
});
