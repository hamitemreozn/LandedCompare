-- ===========================================================================
-- Phases 13–14 — Procurement analysis
--
-- Canonical design: docs/DATA_MODEL.md §1 (R5), §4;
-- docs/CLOUD_MULTIUSER_ARCHITECTURE.md §8, §10, §11 Group 3.
--
-- A project is ONE aggregate: its requirements, compared suppliers, quotes,
-- additional costs and exchange rates are read together and written together,
-- by `api.save_project`, in one transaction. Nothing here calculates: the
-- database stores exact inputs and the engine in the client derives results.
--
-- Security mode. Replacing an aggregate's children needs DELETE, which no
-- Data API role holds on any table (posture P4a/P4b). The bodies therefore
-- live in `app_private` as SECURITY DEFINER behind SECURITY INVOKER wrappers in
-- `api` — the split Phase 12 established — and each one starts with
-- `begin_business_write`, which re-proves live membership and takes the
-- restore write gate. Every statement filters by organisation explicitly,
-- because the owner bypasses RLS.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Shared by this and every later business migration
-- ---------------------------------------------------------------------------

create function app_private.instant_text(p_value timestamptz)
returns text language sql stable set search_path = '' as $$
  select pg_catalog.to_char(p_value at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
$$;
comment on function app_private.instant_text(timestamptz) is
  'The one wire format for an instant: UTC, milliseconds, Z. Used by api views, so authenticated needs EXECUTE.';
revoke execute on function app_private.instant_text(timestamptz) from public, anon;
grant execute on function app_private.instant_text(timestamptz) to authenticated;

-- Applies the whole posture of a business table in one call, so a new table
-- cannot receive half of it. Called only by migrations.
--   TENANT_READONLY        a document header: stamped, versioned, RPC-written
--   TENANT_SERVER_WRITTEN  a child row; its parent carries stamps and version
--   TENANT_APPEND_ONLY     history; never updated or deleted
create function app_private.install_business_table(p_table text, p_class text, p_note text)
returns void language plpgsql set search_path = '' as $$
begin
  insert into app_private.managed_table (table_schema, table_name, policy_class, note)
  values ('app_data', p_table, p_class, p_note);

  if p_class = 'TENANT_READONLY' then
    execute format('create trigger %I before insert or update on app_data.%I for each row execute function app_private.stamp_row()', p_table || '_stamp', p_table);
  end if;
  if p_class = 'TENANT_APPEND_ONLY' then
    execute format('create trigger %I before update or delete on app_data.%I for each row execute function app_private.assert_append_only()', p_table || '_append_only', p_table);
    execute format('create trigger %I before insert on app_data.%I for each row execute function app_private.write_gate()', p_table || '_write_gate', p_table);
  else
    execute format('create trigger %I before update on app_data.%I for each row execute function app_private.assert_tenant_immutable()', p_table || '_tenant_immutable', p_table);
    execute format('create trigger %I before insert or update on app_data.%I for each row execute function app_private.write_gate()', p_table || '_write_gate', p_table);
  end if;

  execute format('alter table app_data.%I enable row level security', p_table);
  execute format('alter table app_data.%I force row level security', p_table);
  execute format('create policy %I on app_data.%I for select to authenticated using (organization_id = any ((select app_private.current_org_ids())::uuid[]))', p_table || '_select', p_table);
  execute format('revoke all on app_data.%I from public, anon, authenticated, service_role', p_table);
  execute format('grant select on app_data.%I to authenticated', p_table);
end $$;
revoke execute on function app_private.install_business_table(text, text, text) from public, anon, authenticated, service_role;

-- The first statement of every business write: who, then whether writing is
-- open at all. Holds the shared organisation lock until commit.
create function app_private.begin_business_write(p_organization_id uuid)
returns void language plpgsql set search_path = '' as $$
begin
  if not app_private.has_org_role(p_organization_id, array['OWNER','ADMIN','MEMBER']) then
    raise exception 'not an active member of this organization' using errcode = '42501', detail = 'FORBIDDEN';
  end if;
  perform app_private.assert_write_allowed(p_organization_id);
end $$;
revoke execute on function app_private.begin_business_write(uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Typed readers for the jsonb line arrays an aggregate RPC accepts.
--
-- A value of the wrong JSON type is refused, never coerced — a JSON number
-- where a decimal string belongs has already lost digits. `hint` names the
-- field, for whoever reads the server log.
-- ---------------------------------------------------------------------------
create function app_private.refuse(p_detail text, p_hint text)
returns void language plpgsql set search_path = '' as $$
begin
  raise exception 'refused: %', p_hint using errcode = 'P0001', detail = p_detail, hint = p_hint;
end $$;

create function app_private.doc_items(p_value jsonb, p_max integer, p_name text)
returns setof jsonb language plpgsql set search_path = '' as $$
begin
  if jsonb_typeof(p_value) is distinct from 'array' then
    perform app_private.refuse('RECORD_INVALID', p_name || ' must be an array');
  end if;
  if jsonb_array_length(p_value) > p_max then
    perform app_private.refuse('RECORD_INVALID', p_name || ' is too long');
  end if;
  return query select value from jsonb_array_elements(p_value);
end $$;

create function app_private.doc_keys(p_item jsonb, p_allowed text[], p_name text)
returns void language plpgsql set search_path = '' as $$
begin
  if jsonb_typeof(p_item) is distinct from 'object' then
    perform app_private.refuse('RECORD_INVALID', p_name || ' must be an object');
  end if;
  if exists (select 1 from jsonb_object_keys(p_item) k where k <> all (p_allowed)) then
    perform app_private.refuse('RECORD_INVALID', p_name || ' carries an unknown field');
  end if;
end $$;

create function app_private.doc_text(p_item jsonb, p_key text, p_required boolean, p_max integer)
returns text language plpgsql set search_path = '' as $$
begin
  if not app_private.catalog_import_text(p_item, p_key, p_required, p_max, p_required) then
    perform app_private.refuse('RECORD_INVALID', p_key);
  end if;
  return nullif(btrim(p_item ->> p_key), '');
end $$;

create function app_private.doc_choice(p_item jsonb, p_key text, p_required boolean, p_allowed text[])
returns text language plpgsql set search_path = '' as $$
declare v text := app_private.doc_text(p_item, p_key, p_required, 100);
begin
  if v is not null and v <> all (p_allowed) then
    perform app_private.refuse('RECORD_INVALID', p_key);
  end if;
  return v;
end $$;

create function app_private.doc_uuid(p_item jsonb, p_key text, p_required boolean)
returns uuid language plpgsql set search_path = '' as $$
declare v text := app_private.doc_text(p_item, p_key, p_required, 36);
begin
  if v is not null and v !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    perform app_private.refuse('RECORD_INVALID', p_key);
  end if;
  return v::uuid;
end $$;

create function app_private.exact_decimal(p_value text, p_name text, p_allow_zero boolean)
returns numeric language plpgsql set search_path = '' as $$
begin
  if p_value is null then return null; end if;
  if length(p_value) > 80 or p_value !~ '^(0|[1-9][0-9]*)(\.[0-9]+)?$' then
    perform app_private.refuse('RECORD_INVALID', p_name);
  end if;
  if not p_allow_zero and p_value::numeric = 0 then
    perform app_private.refuse('RECORD_INVALID', p_name || ' must be positive');
  end if;
  return p_value::numeric;
end $$;

create function app_private.doc_decimal(p_item jsonb, p_key text, p_required boolean, p_allow_zero boolean)
returns numeric language plpgsql set search_path = '' as $$
begin
  return app_private.exact_decimal(app_private.doc_text(p_item, p_key, p_required, 80), p_key, p_allow_zero);
end $$;

-- One rule for every quantity that is not in its base unit: another unit says
-- how much it holds, and the base unit holds exactly itself. A box nobody
-- described would otherwise be counted, and priced, as one piece.
create function app_private.unit_factor_valid(p_unit text, p_factor numeric, p_base_unit text)
returns boolean language sql immutable set search_path = '' as $$
  select case when p_unit = p_base_unit then coalesce(p_factor, 1) = 1 else p_factor is not null end;
$$;
revoke execute on function app_private.unit_factor_valid(text, numeric, text) from public, anon, authenticated, service_role;

create function app_private.doc_boolean(p_item jsonb, p_key text)
returns boolean language plpgsql set search_path = '' as $$
begin
  if jsonb_typeof(p_item -> p_key) is distinct from 'boolean' then
    perform app_private.refuse('RECORD_INVALID', p_key);
  end if;
  return (p_item ->> p_key)::boolean;
end $$;

create function app_private.business_date(p_value text, p_name text)
returns date language plpgsql set search_path = '' as $$
begin
  if nullif(p_value, '') is null then return null; end if;
  if p_value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    perform app_private.refuse('RECORD_INVALID', p_name);
  end if;
  return p_value::date;
end $$;

create function app_private.currency_code(p_value text, p_name text)
returns text language plpgsql set search_path = '' as $$
begin
  if p_value is null or p_value !~ '^[A-Z]{3}$' then
    perform app_private.refuse('RECORD_INVALID', p_name);
  end if;
  return p_value;
end $$;

do $$
declare v_fn text;
begin
  foreach v_fn in array array[
    'refuse(text,text)', 'doc_items(jsonb,integer,text)', 'doc_keys(jsonb,text[],text)',
    'doc_text(jsonb,text,boolean,integer)', 'doc_choice(jsonb,text,boolean,text[])',
    'doc_uuid(jsonb,text,boolean)', 'exact_decimal(text,text,boolean)',
    'doc_decimal(jsonb,text,boolean,boolean)', 'doc_boolean(jsonb,text)',
    'business_date(text,text)', 'currency_code(text,text)'
  ] loop
    execute 'revoke execute on function app_private.' || v_fn || ' from public, anon, authenticated, service_role';
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table app_data.projects (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references app_data.organizations (id) on delete restrict,
  name              text not null,
  base_currency     text not null,
  -- Settlement digits of the base currency, for a currency the engine has no
  -- built-in for. The engine refuses to guess, so the user states it.
  base_minor_unit   smallint,
  note              text,
  active            boolean not null default true,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  created_by        uuid references auth.users (id) on delete set null,
  updated_by        uuid references auth.users (id) on delete set null,
  version           integer not null default 1,
  unique (id, organization_id),
  unique (id, organization_id, base_currency),
  constraint projects_name_valid check (btrim(name) <> '' and length(name) <= 300),
  constraint projects_currency_valid check (base_currency ~ '^[A-Z]{3}$'),
  constraint projects_minor_unit_valid check (base_minor_unit between 0 and 30),
  constraint projects_note_valid check (note is null or (btrim(note) <> '' and length(note) <= 4000))
);
create index projects_org_updated_idx on app_data.projects (organization_id, updated_at desc);

create table app_data.project_suppliers (
  organization_id  uuid not null,
  project_id       uuid not null,
  supplier_id      uuid not null,
  position         integer not null,
  primary key (project_id, supplier_id),
  unique (project_id, supplier_id, organization_id),
  constraint project_suppliers_project_fk foreign key (project_id, organization_id)
    references app_data.projects (id, organization_id) on delete cascade,
  constraint project_suppliers_supplier_fk foreign key (supplier_id, organization_id)
    references app_data.suppliers (id, organization_id) on delete restrict
);
create index project_suppliers_supplier_idx on app_data.project_suppliers (supplier_id, organization_id);

create table app_data.requirement_items (
  id                 uuid primary key,
  organization_id    uuid not null,
  project_id         uuid not null,
  position           integer not null,
  product_name       text not null,
  sku                text,
  product_id         uuid,
  required_quantity  numeric not null,
  comparison_unit    text not null,
  unique (id, project_id, organization_id),
  constraint requirement_items_project_fk foreign key (project_id, organization_id)
    references app_data.projects (id, organization_id) on delete cascade,
  constraint requirement_items_product_fk foreign key (product_id, organization_id)
    references app_data.products (id, organization_id) on delete restrict,
  constraint requirement_items_quantity_positive check (required_quantity > 0)
);
create index requirement_items_project_idx on app_data.requirement_items (project_id, organization_id);
create index requirement_items_product_idx on app_data.requirement_items (product_id, organization_id);

create table app_data.quotes (
  id               uuid primary key,
  organization_id  uuid not null,
  project_id       uuid not null,
  supplier_id      uuid not null,
  currency         text not null,
  quote_date       date,
  incoterm         text,
  payment_terms    text,
  lead_time        text,
  warranty         text,
  notes            text,
  -- One quote per supplier per project: the engine compares exactly one.
  unique (project_id, supplier_id),
  unique (id, project_id, organization_id, currency),
  constraint quotes_supplier_fk foreign key (project_id, supplier_id, organization_id)
    references app_data.project_suppliers (project_id, supplier_id, organization_id) on delete cascade,
  constraint quotes_currency_valid check (currency ~ '^[A-Z]{3}$')
);

create table app_data.quote_items (
  id                     uuid primary key,
  organization_id        uuid not null,
  project_id             uuid not null,
  quote_id               uuid not null,
  requirement_id         uuid not null,
  unit_price_amount      numeric not null,
  unit_price_currency    text not null,
  quoted_unit            text not null,
  units_per_quoted_unit  numeric,
  moq                    numeric,
  unique (quote_id, requirement_id),
  -- The currency is part of the key: a line cannot be priced in another
  -- currency than its quote, and cannot price another project's requirement.
  constraint quote_items_quote_fk foreign key (quote_id, project_id, organization_id, unit_price_currency)
    references app_data.quotes (id, project_id, organization_id, currency) on delete cascade,
  constraint quote_items_requirement_fk foreign key (requirement_id, project_id, organization_id)
    references app_data.requirement_items (id, project_id, organization_id) on delete cascade,
  constraint quote_items_price_valid check (unit_price_amount >= 0),
  constraint quote_items_pack_positive check (units_per_quoted_unit > 0),
  constraint quote_items_moq_positive check (moq > 0)
);
create index quote_items_requirement_idx on app_data.quote_items (requirement_id, project_id, organization_id);

create table app_data.additional_costs (
  id                         uuid primary key,
  organization_id            uuid not null,
  project_id                 uuid not null,
  supplier_id                uuid not null,
  position                   integer not null,
  kind                       text not null,
  category                   text not null,
  label                      text,
  fixed_amount               numeric,
  fixed_currency             text,
  percentage_rate            numeric,
  percentage_base            text,
  include_in_comparison      boolean not null,
  already_included_in_quote  boolean not null,
  allocation_method          text not null,
  constraint additional_costs_supplier_fk foreign key (project_id, supplier_id, organization_id)
    references app_data.project_suppliers (project_id, supplier_id, organization_id) on delete cascade,
  constraint additional_costs_kind_known check (kind in ('COST','DISCOUNT','SURCHARGE')),
  constraint additional_costs_category_known check (category in ('FREIGHT','INSURANCE','DUTY','BROKERAGE','BANK_FEE','LOCAL_TRANSPORT','PACKAGING','TAX','OTHER')),
  constraint additional_costs_base_known check (percentage_base in ('MERCHANDISE','MERCHANDISE_AFTER_DISCOUNT','MERCHANDISE_PLUS_FREIGHT_INSURANCE')),
  constraint additional_costs_method_known check (allocation_method in ('BY_MERCHANDISE_VALUE','EQUAL_PER_LINE','BY_QUANTITY')),
  constraint additional_costs_currency_valid check (fixed_currency ~ '^[A-Z]{3}$'),
  constraint additional_costs_amount_valid check (fixed_amount >= 0),
  constraint additional_costs_rate_valid check (percentage_rate >= 0),
  -- Exactly one basis, whole.
  constraint additional_costs_one_basis check (
    (fixed_amount is not null and fixed_currency is not null and percentage_rate is null and percentage_base is null)
    or (fixed_amount is null and fixed_currency is null and percentage_rate is not null and percentage_base is not null)
  )
);
create index additional_costs_supplier_idx on app_data.additional_costs (project_id, supplier_id, organization_id);

create table app_data.exchange_rates (
  organization_id  uuid not null,
  project_id       uuid not null,
  from_currency    text not null,
  to_currency      text not null,
  rate             numeric not null,
  primary key (project_id, from_currency),
  -- `to` is the project's base currency by key: changing the base currency
  -- cannot silently reinterpret the rates that were entered for the old one.
  constraint exchange_rates_project_fk foreign key (project_id, organization_id, to_currency)
    references app_data.projects (id, organization_id, base_currency) on delete cascade,
  constraint exchange_rates_from_valid check (from_currency ~ '^[A-Z]{3}$' and from_currency <> to_currency),
  constraint exchange_rates_rate_positive check (rate > 0)
);

select app_private.install_business_table('projects', 'TENANT_READONLY', 'Aggregate root of procurement analysis. Written by api.create_project, api.save_project, api.set_project_active.');
select app_private.install_business_table('project_suppliers', 'TENANT_SERVER_WRITTEN', 'Child of projects: the compared suppliers.');
select app_private.install_business_table('requirement_items', 'TENANT_SERVER_WRITTEN', 'Child of projects: what is needed.');
select app_private.install_business_table('quotes', 'TENANT_SERVER_WRITTEN', 'Child of projects: one quote per compared supplier.');
select app_private.install_business_table('quote_items', 'TENANT_SERVER_WRITTEN', 'Child of quotes.');
select app_private.install_business_table('additional_costs', 'TENANT_SERVER_WRITTEN', 'Child of projects: per-supplier costs, discounts and surcharges.');
select app_private.install_business_table('exchange_rates', 'TENANT_SERVER_WRITTEN', 'Child of projects: manual rates into the base currency.');

-- ---------------------------------------------------------------------------
-- Read projection. The list selects the header and counts; the editor selects
-- the child arrays too. One row is one statement, so an aggregate is always
-- read whole and consistent.
-- ---------------------------------------------------------------------------
create view api.projects with (security_invoker = on) as
select
  p.id, p.organization_id, p.name, p.base_currency, p.base_minor_unit, p.note, p.active,
  p.created_by, p.updated_by, p.version,
  app_private.instant_text(p.created_at) as created_at,
  app_private.instant_text(p.updated_at) as updated_at,
  (select count(*)::integer from app_data.requirement_items r where r.project_id = p.id) as requirement_count,
  (select count(*)::integer from app_data.project_suppliers s where s.project_id = p.id) as supplier_count,
  (select count(*)::integer from app_data.quotes q where q.project_id = p.id) as quote_count,
  (select coalesce(jsonb_agg(s.supplier_id order by s.position), '[]'::jsonb)
     from app_data.project_suppliers s where s.project_id = p.id) as supplier_ids,
  (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id', r.id, 'productName', r.product_name, 'sku', r.sku, 'productId', r.product_id,
      'requiredQuantity', r.required_quantity::text, 'comparisonUnit', r.comparison_unit)) order by r.position), '[]'::jsonb)
     from app_data.requirement_items r where r.project_id = p.id) as requirements,
  (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id', q.id, 'supplierId', q.supplier_id, 'currency', q.currency, 'quoteDate', q.quote_date::text,
      'incoterm', q.incoterm, 'paymentTerms', q.payment_terms, 'leadTime', q.lead_time,
      'warranty', q.warranty, 'notes', q.notes,
      'items', (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
          'id', i.id, 'requirementId', i.requirement_id, 'unitPrice', i.unit_price_amount::text,
          'quotedUnit', i.quoted_unit, 'unitsPerQuotedUnit', i.units_per_quoted_unit::text,
          'moq', i.moq::text)) order by r.position), '[]'::jsonb)
        from app_data.quote_items i join app_data.requirement_items r on r.id = i.requirement_id
        where i.quote_id = q.id))) order by s.position), '[]'::jsonb)
     from app_data.quotes q
     join app_data.project_suppliers s on s.project_id = q.project_id and s.supplier_id = q.supplier_id
     where q.project_id = p.id) as quotes,
  (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id', c.id, 'supplierId', c.supplier_id, 'kind', c.kind, 'category', c.category, 'label', c.label,
      'fixedAmount', c.fixed_amount::text, 'fixedCurrency', c.fixed_currency,
      'percentageRate', c.percentage_rate::text, 'percentageBase', c.percentage_base,
      'includeInComparison', c.include_in_comparison, 'alreadyIncludedInQuote', c.already_included_in_quote,
      'allocationMethod', c.allocation_method)) order by c.position), '[]'::jsonb)
     from app_data.additional_costs c where c.project_id = p.id) as additional_costs,
  (select coalesce(jsonb_agg(jsonb_build_object('fromCurrency', x.from_currency, 'rate', x.rate::text)
      order by x.from_currency), '[]'::jsonb)
     from app_data.exchange_rates x where x.project_id = p.id) as exchange_rates
from app_data.projects p;
revoke all on api.projects from public, anon, authenticated, service_role;
grant select on api.projects to authenticated;

-- ---------------------------------------------------------------------------
-- Writes
-- ---------------------------------------------------------------------------
create function app_private.create_project(
  p_id uuid, p_organization_id uuid, p_name text, p_base_currency text, p_note text
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.begin_business_write(p_organization_id);
  insert into app_data.projects (id, organization_id, name, base_currency, note)
  values (p_id, p_organization_id, btrim(p_name), app_private.currency_code(p_base_currency, 'baseCurrency'), nullif(btrim(p_note), ''));
end $$;

create function app_private.save_project(
  p_id uuid, p_organization_id uuid, p_expected_version integer,
  p_name text, p_base_currency text, p_base_minor_unit integer, p_note text,
  p_requirements jsonb, p_supplier_ids uuid[], p_quotes jsonb,
  p_additional_costs jsonb, p_exchange_rates jsonb
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_version integer;
  v_item jsonb;
  v_line jsonb;
  v_position integer;
  v_quote_id uuid;
  v_currency text;
begin
  perform app_private.begin_business_write(p_organization_id);

  -- The project row is the aggregate's lock: two saves of one project queue
  -- here, and the second then fails its version check.
  select p.version into v_version from app_data.projects p
  where p.id = p_id and p.organization_id = p_organization_id for update;
  if not found then perform app_private.refuse('RECORD_NOT_FOUND', 'project'); end if;
  if v_version is distinct from p_expected_version then perform app_private.refuse('STALE_WRITE', 'project'); end if;

  delete from app_data.exchange_rates where project_id = p_id and organization_id = p_organization_id;
  delete from app_data.project_suppliers where project_id = p_id and organization_id = p_organization_id;
  delete from app_data.requirement_items where project_id = p_id and organization_id = p_organization_id;

  update app_data.projects set
    name = btrim(p_name), base_currency = app_private.currency_code(p_base_currency, 'baseCurrency'),
    base_minor_unit = p_base_minor_unit, note = nullif(btrim(p_note), '')
  where id = p_id and organization_id = p_organization_id;

  if coalesce(array_length(p_supplier_ids, 1), 0) > 50 then perform app_private.refuse('RECORD_INVALID', 'supplierIds'); end if;
  insert into app_data.project_suppliers (organization_id, project_id, supplier_id, position)
  select p_organization_id, p_id, s.id, s.position::integer
  from unnest(p_supplier_ids) with ordinality as s(id, position);

  v_position := 0;
  for v_item in select * from app_private.doc_items(p_requirements, 500, 'requirements') loop
    v_position := v_position + 1;
    perform app_private.doc_keys(v_item, array['id','productName','sku','productId','requiredQuantity','comparisonUnit'], 'requirement');
    insert into app_data.requirement_items (
      id, organization_id, project_id, position, product_name, sku, product_id, required_quantity, comparison_unit
    ) values (
      app_private.doc_uuid(v_item, 'id', true), p_organization_id, p_id, v_position,
      app_private.doc_text(v_item, 'productName', true, 300), app_private.doc_text(v_item, 'sku', false, 100),
      app_private.doc_uuid(v_item, 'productId', false),
      app_private.doc_decimal(v_item, 'requiredQuantity', true, false),
      app_private.doc_text(v_item, 'comparisonUnit', true, 100)
    );
  end loop;

  for v_item in select * from app_private.doc_items(p_quotes, 50, 'quotes') loop
    perform app_private.doc_keys(v_item, array['id','supplierId','currency','quoteDate','incoterm','paymentTerms','leadTime','warranty','notes','items'], 'quote');
    v_quote_id := app_private.doc_uuid(v_item, 'id', true);
    v_currency := app_private.currency_code(app_private.doc_text(v_item, 'currency', true, 3), 'currency');
    insert into app_data.quotes (
      id, organization_id, project_id, supplier_id, currency, quote_date, incoterm, payment_terms, lead_time, warranty, notes
    ) values (
      v_quote_id, p_organization_id, p_id, app_private.doc_uuid(v_item, 'supplierId', true), v_currency,
      app_private.business_date(app_private.doc_text(v_item, 'quoteDate', false, 10), 'quoteDate'),
      app_private.doc_text(v_item, 'incoterm', false, 300), app_private.doc_text(v_item, 'paymentTerms', false, 300),
      app_private.doc_text(v_item, 'leadTime', false, 300), app_private.doc_text(v_item, 'warranty', false, 300),
      app_private.doc_text(v_item, 'notes', false, 4000)
    );
    for v_line in select * from app_private.doc_items(v_item -> 'items', 500, 'quote items') loop
      perform app_private.doc_keys(v_line, array['id','requirementId','unitPrice','quotedUnit','unitsPerQuotedUnit','moq'], 'quote item');
      insert into app_data.quote_items (
        id, organization_id, project_id, quote_id, requirement_id, unit_price_amount, unit_price_currency,
        quoted_unit, units_per_quoted_unit, moq
      ) values (
        app_private.doc_uuid(v_line, 'id', true), p_organization_id, p_id, v_quote_id,
        app_private.doc_uuid(v_line, 'requirementId', true),
        app_private.doc_decimal(v_line, 'unitPrice', true, true), v_currency,
        app_private.doc_text(v_line, 'quotedUnit', true, 100),
        app_private.doc_decimal(v_line, 'unitsPerQuotedUnit', false, false),
        app_private.doc_decimal(v_line, 'moq', false, false)
      );
    end loop;
  end loop;
  if exists (select 1 from app_data.quote_items i join app_data.requirement_items r on r.id = i.requirement_id
      where i.project_id = p_id and not app_private.unit_factor_valid(i.quoted_unit, i.units_per_quoted_unit, r.comparison_unit)) then
    perform app_private.refuse('RECORD_INVALID', 'unitsPerQuotedUnit');
  end if;

  v_position := 0;
  for v_item in select * from app_private.doc_items(p_additional_costs, 1000, 'additionalCosts') loop
    v_position := v_position + 1;
    perform app_private.doc_keys(v_item, array['id','supplierId','kind','category','label','fixedAmount','fixedCurrency',
      'percentageRate','percentageBase','includeInComparison','alreadyIncludedInQuote','allocationMethod'], 'additional cost');
    insert into app_data.additional_costs (
      id, organization_id, project_id, supplier_id, position, kind, category, label, fixed_amount, fixed_currency,
      percentage_rate, percentage_base, include_in_comparison, already_included_in_quote, allocation_method
    ) values (
      app_private.doc_uuid(v_item, 'id', true), p_organization_id, p_id, app_private.doc_uuid(v_item, 'supplierId', true), v_position,
      app_private.doc_text(v_item, 'kind', true, 100), app_private.doc_text(v_item, 'category', true, 100),
      app_private.doc_text(v_item, 'label', false, 300),
      app_private.doc_decimal(v_item, 'fixedAmount', false, true), app_private.doc_text(v_item, 'fixedCurrency', false, 3),
      app_private.doc_decimal(v_item, 'percentageRate', false, true), app_private.doc_text(v_item, 'percentageBase', false, 100),
      app_private.doc_boolean(v_item, 'includeInComparison'), app_private.doc_boolean(v_item, 'alreadyIncludedInQuote'),
      app_private.doc_text(v_item, 'allocationMethod', true, 100)
    );
  end loop;

  for v_item in select * from app_private.doc_items(p_exchange_rates, 50, 'exchangeRates') loop
    perform app_private.doc_keys(v_item, array['fromCurrency','rate'], 'exchange rate');
    insert into app_data.exchange_rates (organization_id, project_id, from_currency, to_currency, rate)
    values (p_organization_id, p_id, app_private.currency_code(app_private.doc_text(v_item, 'fromCurrency', true, 3), 'fromCurrency'),
      p_base_currency, app_private.doc_decimal(v_item, 'rate', true, false));
  end loop;
end $$;

create function app_private.set_project_active(p_id uuid, p_organization_id uuid, p_expected_version integer, p_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.begin_business_write(p_organization_id);
  if not exists (select 1 from app_data.projects where id = p_id and organization_id = p_organization_id) then
    perform app_private.refuse('RECORD_NOT_FOUND', 'project');
  end if;
  update app_data.projects set active = p_active
  where id = p_id and organization_id = p_organization_id and version = p_expected_version;
  if not found then perform app_private.refuse('STALE_WRITE', 'project'); end if;
end $$;

create function api.create_project(p_id uuid, p_organization_id uuid, p_name text, p_base_currency text, p_note text)
returns setof api.projects language plpgsql set search_path = '' as $$
begin
  perform app_private.create_project(p_id, p_organization_id, p_name, p_base_currency, p_note);
  return query select * from api.projects where id = p_id;
end $$;

create function api.save_project(
  p_id uuid, p_organization_id uuid, p_expected_version integer,
  p_name text, p_base_currency text, p_base_minor_unit integer, p_note text,
  p_requirements jsonb, p_supplier_ids uuid[], p_quotes jsonb,
  p_additional_costs jsonb, p_exchange_rates jsonb
)
returns setof api.projects language plpgsql set search_path = '' as $$
begin
  perform app_private.save_project(p_id, p_organization_id, p_expected_version, p_name, p_base_currency, p_base_minor_unit,
    p_note, p_requirements, p_supplier_ids, p_quotes, p_additional_costs, p_exchange_rates);
  return query select * from api.projects where id = p_id;
end $$;

create function api.set_project_active(p_id uuid, p_organization_id uuid, p_expected_version integer, p_active boolean)
returns setof api.projects language plpgsql set search_path = '' as $$
begin
  perform app_private.set_project_active(p_id, p_organization_id, p_expected_version, p_active);
  return query select * from api.projects where id = p_id;
end $$;

-- Publishes one wrapper/body pair: revoked from everyone, then granted to
-- authenticated. Called only by migrations.
create function app_private.publish_rpc(p_signature text)
returns void language plpgsql set search_path = '' as $$
begin
  execute 'revoke execute on function api.' || p_signature || ' from public, anon, service_role';
  execute 'revoke execute on function app_private.' || p_signature || ' from public, anon, service_role';
  execute 'grant execute on function api.' || p_signature || ' to authenticated';
  execute 'grant execute on function app_private.' || p_signature || ' to authenticated';
end $$;
revoke execute on function app_private.publish_rpc(text) from public, anon, authenticated, service_role;

select app_private.publish_rpc('create_project(uuid,uuid,text,text,text)');
select app_private.publish_rpc('save_project(uuid,uuid,integer,text,text,integer,text,jsonb,uuid[],jsonb,jsonb,jsonb)');
select app_private.publish_rpc('set_project_active(uuid,uuid,integer,boolean)');
