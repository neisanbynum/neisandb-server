import PouchDB from "pouchdb";
import type { DatabasePermissions } from "./types";
import type { Database } from "@engine/database";
import * as path from "node:path";

export class DatabaseAuth {
  private readonly pouch: PouchDB.Database;
  private permissions?: DatabasePermissions;

  constructor(database: Database) {
    this.pouch = new PouchDB(path.join(database.directory, "__auth__"));
  }
}
