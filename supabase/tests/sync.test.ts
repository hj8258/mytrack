import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { USER_A, USER_B, emptyDb, queryAs, startDb } from './local';

interface Row { kind: string; id: string; data: unknown; updated_at: number; deleted_at: number | null; rev: number }
type Change = Partial<Row>;

let db: PGlite;

const as = <T>(user: string | null, sql: string, params: unknown[] = []) => queryAs<T>(db, user, sql, params);
const change = (id: string, updated_at: number, extra: Change = {}): Change =>
  ({ kind: 'task', id, data: { name: id, v: updated_at }, updated_at, ...extra });
async function push(user: string | null, ...changes: Change[]) {
  const rows = await as<{ r: { rev: number; rejected: Row[] } }>(
    user, 'select public.sync_push($1::jsonb) as r', [JSON.stringify(changes)],
  );
  return rows[0].r;
}
const pull = (user: string | null, after = 0) =>
  as<Row>(user, 'select kind, id, data, updated_at, deleted_at, rev from public.records where rev > $1 order by rev', [after]);

// The tests share one database and start with empty tables.
beforeAll(async () => { db = await startDb(); }, 30_000);
beforeEach(() => emptyDb(db));

describe('access', () => {
  it('shows users only their own records, even with the same IDs', async () => {
    await push(USER_A, change('same', 100));
    await push(USER_B, change('same', 200), change('hers', 200));
    expect((await pull(USER_A)).map((r) => [r.id, Number(r.updated_at)])).toEqual([['same', 100]]);
    expect((await pull(USER_B)).map((r) => r.id)).toEqual(['same', 'hers']);
  });

  it('gives visitors nothing', async () => {
    await expect(pull(null)).rejects.toThrow(/permission denied/);
    await expect(push(null, change('x', 1))).rejects.toThrow(/permission denied/);
  });

  it('refuses a session without a user', async () => {
    await expect(db.transaction(async (tx) => {
      await tx.exec('set local role authenticated');
      await tx.query(`select public.sync_push('[]'::jsonb)`);
    })).rejects.toThrow(/Not signed in/);
  });

  it('allows no direct writes and hides the counters', async () => {
    await push(USER_A, change('a', 100));
    for (const sql of [
      `insert into public.records values ('${USER_A}', 'task', 'z', '{}', 1, null, 9)`,
      `update public.records set data = '{}'`,
      'delete from public.records',
      'truncate public.records',
      'select * from public.sync_counters',
      'update public.sync_counters set rev = 0',
    ]) await expect(as(USER_A, sql)).rejects.toThrow(/permission denied/);
  });

  it('ignores a user ID sent by the device', async () => {
    await push(USER_A, { ...change('a', 100), user_id: USER_B } as Change);
    expect(await pull(USER_B)).toEqual([]);
    expect(await pull(USER_A)).toHaveLength(1);
  });
});

describe('saving', () => {
  it('numbers changes so that a device can fetch only what is new', async () => {
    expect((await push(USER_A, change('a', 100), change('b', 100))).rev).toBe(2);
    expect((await push(USER_A, change('a', 200))).rev).toBe(3);
    expect((await pull(USER_A, 2)).map((r) => [r.id, Number(r.rev)])).toEqual([['a', 3]]);
  });

  it('keeps the newest change and returns it to a device that is behind', async () => {
    await push(USER_A, change('a', 200));
    const late = await push(USER_A, change('a', 100));
    expect(late.rev).toBe(1);
    expect(late.rejected).toMatchObject([{ kind: 'task', id: 'a', updated_at: 200, data: { v: 200 }, rev: 1 }]);
    expect(late.rejected[0]).not.toHaveProperty('user_id');
  });

  it('changes nothing when the same batch is sent twice', async () => {
    const batch = [change('a', 100), change('b', 100, { deleted_at: 100 })];
    await push(USER_A, ...batch);
    const before = await pull(USER_A);
    expect((await push(USER_A, ...batch)).rev).toBe(2);
    expect(await pull(USER_A)).toEqual(before);
  });

  it('passes on deletions, and a later change brings a record back', async () => {
    await push(USER_A, change('a', 100));
    await push(USER_A, change('a', 200, { deleted_at: 200 }));
    expect(Number((await pull(USER_A, 1))[0].deleted_at)).toBe(200);
    await push(USER_A, change('a', 300));
    expect((await pull(USER_A, 2))[0].deleted_at).toBeNull();
  });

  it('does not let a clock set in the future win forever', async () => {
    const future = Date.now() + 365 * 86_400_000;
    await push(USER_A, change('a', future, { deleted_at: future }));
    const [row] = await pull(USER_A);
    expect(Number(row.updated_at)).toBeLessThanOrEqual(Date.now() + 1000);
    expect(Number(row.deleted_at)).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it('saves a batch completely or not at all', async () => {
    await expect(push(USER_A, change('a', 100), change('b', 100, { kind: 'secret' }))).rejects.toThrow();
    expect(await pull(USER_A)).toEqual([]);
    expect((await push(USER_A, change('a', 100))).rev).toBe(1);
  });

  it('refuses oversized batches and records', async () => {
    await expect(push(USER_A, ...Array.from({ length: 501 }, (_, i) => change(`t${i}`, 1)))).rejects.toThrow(/at most 500/);
    await expect(push(USER_A, change('a', 1, { data: { notes: 'x'.repeat(70_000) } }))).rejects.toThrow(/check constraint/);
  });

  it('removes all records with the account', async () => {
    await push(USER_A, change('a', 100));
    await push(USER_B, change('b', 100));
    await db.exec(`delete from auth.users where id = '${USER_A}'`);
    expect((await db.query('select id from public.records')).rows).toEqual([{ id: 'b' }]);
  });
});
