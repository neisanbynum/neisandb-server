import { Collection } from "@collection";
import {
  InsertDataSchema,
  type DocumentID,
  type FindCondition,
  type FindFilter,
} from "@collection/types";
import type { Database } from "@engine/database";
import { Mutex } from "async-mutex";
import {
  CreateDatabaseUserSchema,
  DatabaseUsernameSchema,
  DatabaseUserSchema,
  UserSearchSchema,
  type CreateDatabaseUserData,
  type DatabaseUser,
  type UserSearch,
} from "./types";

export type AuthFindFilter = { username: string };

export class DatabaseAuth {
  private readonly users: Collection;
  private readonly mutex = new Mutex();

  constructor(database: Database) {
    this.users = new Collection(database, "__auth__");
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }

  async authenticateUser(
    search: UserSearch,
    password: string,
  ): Promise<boolean> {
    const user = await this.getUser(search);
    if (!user || !user.active) return false;

    return Bun.password.verify(password, user.password);
  }

  async createUser(data: CreateDatabaseUserData): Promise<DocumentID | null> {
    const { username, password } = CreateDatabaseUserSchema.parse(data);

    const hash = await Bun.password.hash(password, "argon2id");

    return this.mutex.runExclusive(async () => {
      if (await this.getUser({ username })) {
        return null;
      }

      const now = Date.now();

      const user = DatabaseUserSchema.omit({
        _id: true,
      }).parse({
        username,
        password: hash,
        active: true,
        permissions: {},
        created: now,
        updated: now,
      });

      return this.users.insert(InsertDataSchema.parse(user));
    });
  }

  async getUser(search: UserSearch): Promise<DatabaseUser | null> {
    const user = await this.users.findOne(UserSearchSchema.parse(search));
    return user ? DatabaseUserSchema.parse(user) : null;
  }

  async close(): Promise<void> {
    await this.users.close();
  }
}
