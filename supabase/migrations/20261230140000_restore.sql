-- ===========================================================================
-- Phase 21 — One-snapshot export, and restore
--
-- Canonical design: docs/CLOUD_MULTIUSER_ARCHITECTURE.md §16.
--
-- Three transactions, each its own RPC, because a lock is only a lock once it
-- has committed:
--
--   acquire_write_gate          closes writing for EVERY session, and commits
--   restore_organization_data   waits for writers in flight, archives, replaces,
--                               verifies — or changes nothing at all
--   release_write_gate          reopens writing; also the way out if a restore
--                               was abandoned half-way
--
-- The payload is rows, table by table, with every number as text. Export and
-- restore share the table list below, and a pgTAP test compares that list with
-- the catalogue of managed tables: a table added later cannot be left out of
-- the backup unnoticed.
-- ===========================================================================

-- Parents before children: restore inserts in this order and deletes in reverse.
create function app_private.portable_tables()
returns text[] language sql stable set search_path = '' as $$
  select array[
    'customer_statuses', 'customers', 'suppliers', 'products',
    'projects', 'project_suppliers', 'requirement_items', 'quotes', 'quote_items', 'additional_costs', 'exchange_rates',
    'purchase_orders', 'purchase_order_lines', 'inbound_shipments', 'inbound_shipment_lines',
    'warehouse_receipts', 'warehouse_receipt_lines',
    'inventory_reservations', 'outbound_shipments', 'outbound_shipment_lines',
    'inventory_movements', 'counters'
  ];
$$;
revoke execute on function app_private.portable_tables() from public, anon, authenticated, service_role;

-- What a restore replaced, kept so that a restore can itself be undone.
create table app_data.restore_archives (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references app_data.organizations (id) on delete restrict,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  created_by        uuid references auth.users (id) on delete set null,
  updated_by        uuid references auth.users (id) on delete set null,
  -- The file that replaced this content.
  restored_checksum text not null check (restored_checksum ~ '^[0-9a-f]{64}$'),
  counts            jsonb not null check (jsonb_typeof(counts) = 'object'),
  data              jsonb not null check (jsonb_typeof(data) = 'object')
);
create index restore_archives_org_time_idx on app_data.restore_archives (organization_id, created_at desc);
comment on table app_data.restore_archives is
  'The content a restore replaced, written in the restore''s own transaction. The newest three per organisation are kept. OWNER-only, through RPCs.';
insert into app_private.managed_table (table_schema, table_name, policy_class, note)
values ('app_data', 'restore_archives', 'SERVER_ONLY', 'Whole-company snapshots; readable only through OWNER-checked RPCs');
create trigger restore_archives_stamp before insert or update on app_data.restore_archives for each row execute function app_private.stamp_row_unversioned();
alter table app_data.restore_archives enable row level security;
alter table app_data.restore_archives force row level security;
revoke all on table app_data.restore_archives from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- The trigger rules a restore, and only a restore, steps outside of.
--
-- A restored row keeps its own history: who created it and when. And history
-- that is replaced as a whole has to be deleted first. Both exemptions hold
-- only for the organisation named by `app.restore_in_progress`, which is set
-- transaction-locally by the function below after it has proved the caller is
-- an OWNER holding the write gate. `admin_events` is never exempt.
-- ---------------------------------------------------------------------------
create or replace function app_private.stamp_row()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_actor uuid := coalesce(
    nullif(current_setting('app.actor_user_id', true), '')::uuid,
    (select auth.uid())
  );
begin
  if tg_op = 'INSERT' then
    if coalesce(current_setting('app.restore_in_progress', true), '') <> ''
       and tg_table_name <> all (array['organizations','profiles','memberships'])
       and to_jsonb(new) ->> 'organization_id' = current_setting('app.restore_in_progress', true) then
      return new;
    end if;
    new.created_at := now();
    new.created_by := v_actor;
    new.updated_at := new.created_at;
    new.updated_by := v_actor;
    new.version    := 1;
  else
    new.created_at := old.created_at;
    new.created_by := old.created_by;
    new.updated_at := now();
    new.updated_by := v_actor;
    new.version    := old.version + 1;
  end if;
  return new;
end $$;

create or replace function app_private.stamp_row_unversioned()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_actor uuid := coalesce(
    nullif(current_setting('app.actor_user_id', true), '')::uuid,
    (select auth.uid())
  );
begin
  if tg_op = 'INSERT' then
    if coalesce(current_setting('app.restore_in_progress', true), '') <> ''
       and to_jsonb(new) ->> 'organization_id' = current_setting('app.restore_in_progress', true) then
      return new;
    end if;
    new.created_at := now();
    new.created_by := v_actor;
    new.updated_at := new.created_at;
    new.updated_by := v_actor;
  else
    new.created_at := old.created_at;
    new.created_by := old.created_by;
    new.updated_at := now();
    new.updated_by := v_actor;
  end if;
  return new;
end $$;

create or replace function app_private.assert_append_only()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' and tg_table_name = any (array['inventory_movements','warehouse_receipts','warehouse_receipt_lines'])
     and coalesce(current_setting('app.restore_in_progress', true), '') = to_jsonb(old) ->> 'organization_id' then
    return old;
  end if;
  raise exception '% is append-only; % is not permitted', tg_table_name, tg_op
    using errcode = '42501';
end $$;

-- ---------------------------------------------------------------------------
-- Reading one organisation as rows
-- ---------------------------------------------------------------------------

-- Numbers become text: a JSON number would be rounded by whatever parses it.
create function app_private.portable_row(p_row jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(key, case when jsonb_typeof(value) = 'number' then to_jsonb(value #>> '{}') else value end), '{}'::jsonb)
  from jsonb_each(p_row);
$$;
revoke execute on function app_private.portable_row(jsonb) from public, anon, authenticated, service_role;

create function app_private.organization_tables(p_organization_id uuid)
returns jsonb language plpgsql stable set search_path = '' set timezone = 'UTC' as $$
declare
  v_table text;
  v_rows  jsonb;
  v_all   jsonb := '{}'::jsonb;
begin
  foreach v_table in array app_private.portable_tables() loop
    -- Ordered by the row's own text, so equal data gives an equal file.
    execute format(
      'select coalesce(jsonb_agg(r.j order by r.j ->> ''id'', r.j::text), ''[]''::jsonb)
         from (select app_private.portable_row(to_jsonb(t)) as j from app_data.%I t where t.organization_id = $1) r', v_table)
      into v_rows using p_organization_id;
    v_all := v_all || jsonb_build_object(v_table, v_rows);
  end loop;
  return v_all;
end $$;
revoke execute on function app_private.organization_tables(uuid) from public, anon, authenticated, service_role;

create function app_private.table_counts(p_tables jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(key, jsonb_array_length(value)), '{}'::jsonb) from jsonb_each(p_tables);
$$;
revoke execute on function app_private.table_counts(jsonb) from public, anon, authenticated, service_role;

-- STABLE, so every table is read through the one snapshot of the calling
-- statement: the file is the company at a single instant.
create function app_private.export_organization_data(p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not app_private.has_org_role(p_organization_id, array['OWNER','ADMIN']) then
    raise exception 'only an owner or administrator may export' using errcode = '42501', detail = 'FORBIDDEN';
  end if;
  return jsonb_build_object(
    'organization', (select jsonb_build_object('id', o.id, 'name', o.name) from app_data.organizations o where o.id = p_organization_id),
    'members', app_private.organization_members(p_organization_id),
    'tables', app_private.organization_tables(p_organization_id)
  );
end $$;

-- ---------------------------------------------------------------------------
-- The write gate
-- ---------------------------------------------------------------------------
create function app_private.require_owner(p_organization_id uuid)
returns void language plpgsql stable set search_path = '' as $$
begin
  if not app_private.has_org_role(p_organization_id, array['OWNER']) then
    raise exception 'only an owner may do this' using errcode = '42501', detail = 'FORBIDDEN';
  end if;
end $$;
revoke execute on function app_private.require_owner(uuid) from public, anon, authenticated, service_role;

-- True when this call closed it.
create function app_private.acquire_write_gate(p_organization_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_holder uuid;
begin
  perform app_private.require_owner(p_organization_id);
  select o.write_locked_by into v_holder from app_data.organizations o where o.id = p_organization_id for update;
  if v_holder = (select auth.uid()) then
    return false; -- Their own gate, left by an interrupted attempt: carry on from there.
  end if;
  if v_holder is not null then
    raise exception 'the write gate is already held' using errcode = '55006';
  end if;
  update app_data.organizations
     set write_locked_at = now(), write_locked_by = (select auth.uid()), write_lock_reason = 'RESTORE'
   where id = p_organization_id;
  insert into app_data.admin_events (organization_id, event_type, actor_user_id, details)
  values (p_organization_id, 'WRITE_GATE_ACQUIRED', (select auth.uid()), jsonb_build_object('reason', 'RESTORE'));
  return true;
end $$;

-- Any OWNER, not only the holder: the person who left it may be unreachable.
-- FOR UPDATE makes it wait for a restore that is still running.
create function app_private.release_write_gate(p_organization_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_organization app_data.organizations;
begin
  perform app_private.require_owner(p_organization_id);
  select * into v_organization from app_data.organizations o where o.id = p_organization_id for update;
  if v_organization.write_locked_by is null then
    return false;
  end if;
  update app_data.organizations set write_locked_at = null, write_locked_by = null, write_lock_reason = null where id = p_organization_id;
  insert into app_data.admin_events (organization_id, event_type, actor_user_id, subject_user_id, details)
  values (p_organization_id, 'WRITE_GATE_RELEASED', (select auth.uid()), v_organization.write_locked_by,
    jsonb_build_object('locked_at', app_private.instant_text(v_organization.write_locked_at)));
  return true;
end $$;

-- ---------------------------------------------------------------------------
-- Restore: replace everything, or change nothing
-- ---------------------------------------------------------------------------

-- Columns a restore writes: all but identity and generated ones.
create function app_private.portable_columns(p_table text)
returns text[] language sql stable set search_path = '' as $$
  select array_agg(a.attname::text order by a.attnum)
  from pg_catalog.pg_attribute a
  where a.attrelid = format('app_data.%I', p_table)::regclass and a.attnum > 0 and not a.attisdropped and a.attidentity = '' and a.attgenerated = '';
$$;
revoke execute on function app_private.portable_columns(text) from public, anon, authenticated, service_role;

create function app_private.restore_organization_data(p_organization_id uuid, p_request_id uuid, p_checksum text, p_tables jsonb)
returns jsonb language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare
  v_tables   text[] := app_private.portable_tables();
  v_table    text;
  v_columns  text[];
  v_select   text;
  v_holder   uuid;
  v_done     jsonb;
  v_before   jsonb;
  v_archive  uuid;
  v_result   jsonb;
  v_expected integer;
  v_missing  integer;
  v_stored   integer;
  v_unknown  text;
begin
  perform app_private.require_owner(p_organization_id);
  if p_request_id is null or p_checksum is null or p_checksum !~ '^[0-9a-f]{64}$' or jsonb_typeof(p_tables) is distinct from 'object' then
    perform app_private.refuse('RECORD_INVALID', 'restore request');
  end if;

  -- Granted only once every writer in flight has finished.
  select o.write_locked_by into v_holder from app_data.organizations o where o.id = p_organization_id for update;

  -- The same request again: its answer was lost, its work was not.
  select e.details into v_done from app_data.admin_events e
   where e.organization_id = p_organization_id and e.event_type = 'ORGANIZATION_DATA_RESTORED' and e.details ->> 'request_id' = p_request_id::text;
  if found then
    return v_done;
  end if;
  if v_holder is distinct from (select auth.uid()) then
    raise exception 'the caller does not hold the write gate' using errcode = '55006';
  end if;

  select k into v_unknown from jsonb_object_keys(p_tables) k where k <> all (v_tables) limit 1;
  if v_unknown is not null then
    perform app_private.refuse('RECORD_INVALID', 'unknown table');
  end if;
  foreach v_table in array v_tables loop
    if jsonb_typeof(p_tables -> v_table) is distinct from 'array' then
      perform app_private.refuse('RECORD_INVALID', v_table || ' is missing');
    end if;
    if exists (select 1 from jsonb_array_elements(p_tables -> v_table) r where jsonb_typeof(r) <> 'object') then
      perform app_private.refuse('RECORD_INVALID', v_table || ' holds something that is not a row');
    end if;
  end loop;

  v_before := app_private.organization_tables(p_organization_id);
  insert into app_data.restore_archives (organization_id, restored_checksum, counts, data)
  values (p_organization_id, p_checksum, app_private.table_counts(v_before), jsonb_build_object('tables', v_before))
  returning id into v_archive;
  delete from app_data.restore_archives a
   where a.organization_id = p_organization_id and a.id <> v_archive
     and a.id not in (select k.id from app_data.restore_archives k where k.organization_id = p_organization_id and k.id <> v_archive
                       order by k.created_at desc, k.id limit 2);

  perform set_config('app.restore_in_progress', p_organization_id::text, true);
  for i in reverse array_length(v_tables, 1)..1 loop
    execute format('delete from app_data.%I where organization_id = $1', v_tables[i]) using p_organization_id;
  end loop;

  foreach v_table in array v_tables loop
    v_columns := app_private.portable_columns(v_table);
    select k into v_unknown
      from jsonb_array_elements(p_tables -> v_table) r, jsonb_object_keys(r) k
     where k <> all (v_columns) and not (v_table = 'inventory_movements' and k = 'sequence') limit 1;
    if v_unknown is not null then
      perform app_private.refuse('RECORD_INVALID', v_table || ' carries an unknown column');
    end if;

    -- The organisation is the caller's, whatever the file says. A user who no
    -- longer exists cannot be named. A version moves past every version this
    -- record ever had here, so a screen opened before the restore cannot save
    -- over the restored record believing nothing changed.
    select string_agg(case
        when c = 'organization_id' then '$2'
        when c in ('created_by', 'updated_by', 'posted_by') then format('(select u.id from auth.users u where u.id = r.%I)', c)
        when c = 'version' then 'greatest(r.version, coalesce(b.version, 0)) + 1'
        else format('r.%I', c) end, ', ' order by o)
      into v_select from unnest(v_columns) with ordinality as x(c, o);

    execute format('insert into app_data.%1$I (%2$s) select %3$s from jsonb_populate_recordset(null::app_data.%1$I, $1) r %4$s %5$s',
      v_table,
      (select string_agg(quote_ident(c), ', ' order by o) from unnest(v_columns) with ordinality as x(c, o)),
      v_select,
      case when 'version' = any (v_columns) then
        'left join (select (p ->> ''id'')::uuid as id, (p ->> ''version'')::integer as version from jsonb_array_elements($3) p) b on b.id = r.id' else '' end,
      -- The ledger's order is its meaning; new sequence numbers follow the old order.
      case when v_table = 'inventory_movements' then 'order by r.sequence' else '' end)
      using p_tables -> v_table, p_organization_id, v_before -> v_table;

    -- Read back and compared with the file, typed, column by column.
    execute format(
      'select jsonb_array_length($1), count(*) from (
         select to_jsonb(r) - $3 from jsonb_populate_recordset(null::app_data.%1$I, $1) r
         except all
         select to_jsonb(t) - $3 from app_data.%1$I t where t.organization_id = $2) d', v_table)
      into v_expected, v_missing
      using p_tables -> v_table, p_organization_id, array['organization_id','created_by','updated_by','posted_by','version','sequence'];
    execute format('select count(*) from app_data.%I where organization_id = $1', v_table) into v_stored using p_organization_id;
    if v_missing <> 0 or v_stored <> v_expected then
      raise exception 'restore verification failed for %', v_table using errcode = 'P0001', detail = 'RECORD_INVALID';
    end if;
  end loop;

  v_result := jsonb_build_object('request_id', p_request_id, 'checksum', p_checksum, 'archive_id', v_archive,
    'before', app_private.table_counts(v_before), 'after', app_private.table_counts(p_tables));
  insert into app_data.admin_events (organization_id, event_type, actor_user_id, details)
  values (p_organization_id, 'ORGANIZATION_DATA_RESTORED', (select auth.uid()), v_result);

  perform set_config('app.restore_in_progress', '', true);
  return v_result;
end $$;

create function app_private.list_restore_archives(p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app_private.require_owner(p_organization_id);
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'createdAt', app_private.instant_text(a.created_at),
      'createdByName', (select p.display_name from app_data.profiles p where p.user_id = a.created_by), 'counts', a.counts) order by a.created_at desc), '[]'::jsonb)
    from app_data.restore_archives a where a.organization_id = p_organization_id);
end $$;

-- In the export's own shape, so it can be saved as a file and restored.
create function app_private.read_restore_archive(p_organization_id uuid, p_archive_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_data jsonb;
begin
  perform app_private.require_owner(p_organization_id);
  select a.data into v_data from app_data.restore_archives a where a.organization_id = p_organization_id and a.id = p_archive_id;
  if not found then
    raise exception 'no such archive' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'organization', (select jsonb_build_object('id', o.id, 'name', o.name) from app_data.organizations o where o.id = p_organization_id),
    'members', app_private.organization_members(p_organization_id), 'tables', v_data -> 'tables');
end $$;

-- ---------------------------------------------------------------------------
-- The API. The timeouts are read by PostgREST before it calls the function:
-- the ordinary limit for a signed-in user is meant for a form, not a company.
-- ---------------------------------------------------------------------------
create function api.export_organization_data(p_organization_id uuid)
returns jsonb language sql stable set search_path = '' set statement_timeout = '60s' as $$
  select app_private.export_organization_data(p_organization_id);
$$;
create function api.acquire_write_gate(p_organization_id uuid)
returns boolean language sql set search_path = '' as $$
  select app_private.acquire_write_gate(p_organization_id);
$$;
create function api.release_write_gate(p_organization_id uuid)
returns boolean language sql set search_path = '' as $$
  select app_private.release_write_gate(p_organization_id);
$$;
create function api.restore_organization_data(p_organization_id uuid, p_request_id uuid, p_checksum text, p_tables jsonb)
returns jsonb language sql set search_path = '' set statement_timeout = '120s' as $$
  select app_private.restore_organization_data(p_organization_id, p_request_id, p_checksum, p_tables);
$$;
create function api.list_restore_archives(p_organization_id uuid)
returns jsonb language sql stable set search_path = '' as $$
  select app_private.list_restore_archives(p_organization_id);
$$;
create function api.read_restore_archive(p_organization_id uuid, p_archive_id uuid)
returns jsonb language sql stable set search_path = '' set statement_timeout = '60s' as $$
  select app_private.read_restore_archive(p_organization_id, p_archive_id);
$$;

select app_private.publish_rpc('export_organization_data(uuid)');
select app_private.publish_rpc('acquire_write_gate(uuid)');
select app_private.publish_rpc('release_write_gate(uuid)');
select app_private.publish_rpc('restore_organization_data(uuid,uuid,text,jsonb)');
select app_private.publish_rpc('list_restore_archives(uuid)');
select app_private.publish_rpc('read_restore_archive(uuid,uuid)');

-- The whole ledger as one value: a page at a time would recompute every running
-- balance for every page. SECURITY INVOKER, so RLS decides the rows.
create function api.export_stock_movements(p_organization_id uuid)
returns jsonb language sql stable set search_path = '' set statement_timeout = '60s' as $$
  select coalesce(jsonb_agg(to_jsonb(m) order by m.sequence), '[]'::jsonb) from api.inventory_movements m where m.organization_id = p_organization_id;
$$;
revoke execute on function api.export_stock_movements(uuid) from public, anon, service_role;
grant execute on function api.export_stock_movements(uuid) to authenticated;

notify pgrst, 'reload schema';
