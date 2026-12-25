import { PGlite } from '@electric-sql/pglite';
import migration from '../migrations/20261223000000_sync.sql?raw';

export const USER_A = '00000000-0000-0000-0000-00000000000a';
export const USER_B = '00000000-0000-0000-0000-00000000000b';

/** The parts of a Supabase project the migration relies on, with its generous default grants. */
const SUPABASE = `
  create role anon nologin;
  create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('test.user', true), '')::uuid $$;
  grant usage on schema auth, public to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant execute on functions to anon, authenticated;
`;

/** A Postgres inside the test process with the real migration applied. Slow to start, so share it. */
export async function startDb(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(SUPABASE);
  await db.exec(migration);
  return db;
}

export const emptyDb = (db: PGlite) => db.exec(`
  truncate auth.users cascade;
  insert into auth.users values ('${USER_A}'), ('${USER_B}');
`);

/** Runs a query the way the web API does: as a signed-in user, or as a visitor (null). */
export async function queryAs<T>(db: PGlite, user: string | null, sql: string, params: unknown[] = []): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('test.user', $1, true)`, [user ?? '']);
    await tx.exec(`set local role ${user ? 'authenticated' : 'anon'}`);
    return (await tx.query<T>(sql, params)).rows;
  });
}
