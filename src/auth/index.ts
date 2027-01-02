import PouchDB from "pouchdb";
import type { Database } from "@engine/database";
import * as path from "node:path";
import {
  DatabaseUserSchema,
  type CreateDatabaseUserData,
  type DatabaseUser,
} from "./types";
import { Collection } from "@collection";
import type { DocumentID, FindCondition, FindFilter } from "@collection/types";

import * as z from "zod/v4";

type AuthFindFilter = {
  [K in keyof DatabaseUser]?: FindCondition | FindFilter | Array<FindFilter>;
};

export class DatabaseAuth {
  private readonly users: Collection;

  constructor(database: Database) {
    this.users = new Collection(database, "__auth__");
  }

  [Symbol.dispose]() {
    return this.users.close();
  }

  async authenticateUser(
    search: DocumentID | AuthFindFilter,
    password: string,
  ): Promise<boolean> {
    const user = await (typeof search === "string"
      ? this.getUser(search)
      : this.getUser(search));
    if (!user || !user.active) return false;

    return Bun.password.verify(password, user.password);
  }

  async createUser({
    username,
    password,
  }: CreateDatabaseUserData): Promise<DocumentID | null> {
    const now = Date.now();

    const user = DatabaseUserSchema.parse({
      username,
      password: Bun.password.hashSync(password, "argon2id"),
      active: true,
      permissions: {
        data: ["read"],
      },
      created: now,
      updated: now,
    });

    return this.users.insert(user as any);
  }

  async getUser(
    search: DocumentID | AuthFindFilter,
  ): Promise<DatabaseUser | null> {
    const user = await this.users.findOne(search);
    return user ? DatabaseUserSchema.parse(user) : null;
  }

  async close(): Promise<boolean> {
    return this.users.close();
  }
}
