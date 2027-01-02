import PouchDB from "pouchdb";
import type { Database } from "@engine/database";
import * as path from "node:path";
import { DatabaseUserSchema, type DatabaseUser } from "./types";
import { Collection } from "@collection";
import type { DocumentID, FindCondition, FindFilter } from "@collection/types";

import * as z from "zod/v4";

type AuthFindFilter = {
  [K in keyof DatabaseUser]: FindCondition | FindFilter | Array<FindFilter>;
};

export class DatabaseAuth extends Collection {
  protected override readonly pouch: PouchDB.Database<DatabaseUser>;

  constructor(database: Database) {
    super(database, "__auth__");
    this.pouch = new PouchDB(path.join(database.directory, "__auth__"));
  }

  getUser(_id: DocumentID): Promise<DatabaseUser | null>;
  getUser(filter: AuthFindFilter): Promise<DatabaseUser | null>;
  async getUser(
    search: DocumentID | AuthFindFilter,
  ): Promise<DatabaseUser | null> {
    const user = await this.findOne(search);
    return !user ? null : DatabaseUserSchema.parse(user);
  }

  authenticateUser(_id: DocumentID, password: string): Promise<boolean>;
  authenticateUser(filter: AuthFindFilter, password: string): Promise<boolean>;
  async authenticateUser(
    search: DocumentID | AuthFindFilter,
    password: string,
  ): Promise<boolean> {
    const user = await (typeof search === "string"
      ? this.getUser(search)
      : this.getUser(search));
    if (!user) return false;

    return Bun.password.verify(password, user.password);
  }
}
