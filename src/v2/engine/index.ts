import PouchDB from "pouchdb";
import PouchDBFind from "pouchdb-find";
import * as fs from "node:fs";
import * as path from "node:path";

PouchDB.plugin(PouchDBFind);

const directory = process.env.NEISANDB_DATA_DIR ?? "./data";
fs.mkdirSync(directory, { recursive: true });

export class Database {
  private db: PouchDB.Database;

  constructor(
    name: string,
    options?: PouchDB.Configuration.DatabaseConfiguration | undefined,
  ) {
    this.db = new PouchDB(name, options);
  }
}
