import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite, type PgliteDatabase } from "drizzle-orm/pglite";
import { drizzle as drizzlePostgres, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";
import { BOOTSTRAP_DDL_STATEMENTS } from "./bootstrap";

export type DomynDb =
  | PgliteDatabase<typeof schema>
  | PostgresJsDatabase<typeof schema>;

type GlobalDbCache = {
  __domynDb?: DomynDb;
  __domynPglite?: PGlite;
  __domynPgSql?: postgres.Sql;
  __domynDbInitPromise?: Promise<DomynDb>;
};

const globalCache = globalThis as unknown as GlobalDbCache;

async function applyBootstrapDdl(exec: (sql: string) => Promise<unknown>): Promise<void> {
  for (const statement of BOOTSTRAP_DDL_STATEMENTS) {
    await exec(statement);
  }
}

export async function createIsolatedTestDb(): Promise<{
  db: PgliteDatabase<typeof schema>;
  client: PGlite;
}> {
  const client = new PGlite("memory://");
  await client.waitReady;
  await applyBootstrapDdl((stmt) => client.exec(stmt));
  const db = drizzlePglite(client, { schema });
  return { db, client };
}

async function initSingletonDb(): Promise<DomynDb> {
  if (globalCache.__domynDb) {
    return globalCache.__domynDb;
  }

  const dbMode = process.env.DOMYN_DB_MODE;
  const databaseUrl = process.env.DATABASE_URL;

  if (databaseUrl && dbMode !== "pglite") {
    const sqlClient = postgres(databaseUrl, {
      max: 10,
      idle_timeout: 20,
      connect_timeout: 10,
    });
    await applyBootstrapDdl((stmt) => sqlClient.unsafe(stmt));
    const db = drizzlePostgres(sqlClient, { schema });
    globalCache.__domynPgSql = sqlClient;
    globalCache.__domynDb = db;
    return db;
  }

  const defaultPglitePath =
    process.env.VERCEL === "1" ? "/tmp/domyn-pglite" : "./.data/domyn-pglite";
  const pglitePath = process.env.DOMYN_PGLITE_PATH ?? defaultPglitePath;
  if (pglitePath !== "memory://") {
    const absPath = path.isAbsolute(pglitePath)
      ? pglitePath
      : path.resolve(/*turbopackIgnore: true*/ process.cwd(), pglitePath);
    fs.mkdirSync(absPath, { recursive: true });
  }

  const client = new PGlite(pglitePath);
  await client.waitReady;
  await applyBootstrapDdl((stmt) => client.exec(stmt));
  const db = drizzlePglite(client, { schema });

  globalCache.__domynPglite = client;
  globalCache.__domynDb = db;
  return db;
}

export async function getDb(): Promise<DomynDb> {
  if (globalCache.__domynDb) {
    return globalCache.__domynDb;
  }
  if (!globalCache.__domynDbInitPromise) {
    globalCache.__domynDbInitPromise = initSingletonDb();
  }
  return globalCache.__domynDbInitPromise;
}

export function setTestDbOverride(db: DomynDb | undefined): void {
  globalCache.__domynDb = db;
  globalCache.__domynDbInitPromise = db ? Promise.resolve(db) : undefined;
}
