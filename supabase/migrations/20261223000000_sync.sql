-- MyTrack sync: all synced records of all users in one table.
-- Users can read their own rows. The only way to write is the function sync_push.

create table public.records (
  user_id    uuid   not null references auth.users (id) on delete cascade,
  kind       text   not null check (kind in ('task', 'category', 'checkOff')),
  id         text   not null check (length(id) between 1 and 200),
  data       jsonb  not null check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 65536),
  updated_at bigint not null, -- ms since 1970, set by the device, never later than the server's clock
  deleted_at bigint,          -- set when the record is deleted
  rev        bigint not null, -- counts up per user; devices ask for everything after the last rev they saw
  primary key (user_id, kind, id)
);
create unique index records_user_rev on public.records (user_id, rev);

-- Last rev per user. Locking this row makes a user's devices save one after another,
-- so a device can never see rev 8 before rev 7 and then miss rev 7.
create table public.sync_counters (
  user_id uuid primary key references auth.users (id) on delete cascade,
  rev     bigint not null
);

alter table public.records enable row level security;
alter table public.sync_counters enable row level security;

create policy "Users read their own records" on public.records
  for select to authenticated
  using ((select auth.uid()) = user_id);

revoke all on table public.records, public.sync_counters from public, anon, authenticated;
grant select on table public.records to authenticated;

-- Saves changes of the signed-in user. The newest updated_at wins per record.
--   changes: [{ "kind", "id", "data", "updated_at", "deleted_at" }, ...], at most 500
--   returns: { "rev": <last rev>, "rejected": [<stored record>, ...] }
-- "rejected" holds the stored version of records where the server already had the same or a newer one.
create function public.sync_push(changes jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid      uuid := auth.uid();
  now_ms   bigint := floor(extract(epoch from clock_timestamp()) * 1000);
  last_rev bigint;
  item     jsonb;
  stored   jsonb;
  rejected jsonb := '[]'::jsonb;
begin
  if uid is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if changes is null or jsonb_typeof(changes) <> 'array' or jsonb_array_length(changes) > 500 then
    raise exception 'changes must be a list of at most 500 records' using errcode = '22023';
  end if;

  insert into public.sync_counters as c (user_id, rev) values (uid, 0)
  on conflict (user_id) do update set rev = c.rev
  returning c.rev into last_rev;

  for item in select value from jsonb_array_elements(changes) loop
    insert into public.records as r (user_id, kind, id, data, updated_at, deleted_at, rev)
    values (
      uid, item ->> 'kind', item ->> 'id', item -> 'data',
      least((item ->> 'updated_at')::bigint, now_ms),
      least((item ->> 'deleted_at')::bigint, case when item ->> 'deleted_at' is not null then now_ms end),
      last_rev + 1
    )
    on conflict (user_id, kind, id) do update
      set data = excluded.data, updated_at = excluded.updated_at,
          deleted_at = excluded.deleted_at, rev = excluded.rev
      where r.updated_at < excluded.updated_at;

    if found then
      last_rev := last_rev + 1;
    else
      select to_jsonb(r) - 'user_id' into stored
      from public.records r
      where r.user_id = uid and r.kind = item ->> 'kind' and r.id = item ->> 'id';
      rejected := rejected || jsonb_build_array(stored);
    end if;
  end loop;

  update public.sync_counters set rev = last_rev where user_id = uid;
  return jsonb_build_object('rev', last_rev, 'rejected', rejected);
end;
$$;

revoke execute on function public.sync_push(jsonb) from public, anon;
grant execute on function public.sync_push(jsonb) to authenticated;
