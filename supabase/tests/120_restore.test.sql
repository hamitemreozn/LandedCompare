-- ===========================================================================
-- Phase 21 — export and restore
--
-- One company with a row in every table, exported, changed, and brought back.
-- The refusals matter as much as the success: a restore that fails must leave
-- everything as it was.
-- ===========================================================================
begin;
create extension if not exists pgtap with schema extensions;
set search_path = extensions, public;
select no_plan();

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at) values
  ('00000000-0000-0000-0000-000000000000', '7a000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'restore-owner@example.test', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '7a000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'restore-admin@example.test', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '7a000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'restore-member@example.test', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '7a000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'restore-other@example.test', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '7a000000-0000-4000-8000-000000000005', 'authenticated', 'authenticated', 'restore-second-owner@example.test', now(), now());
insert into app_data.organizations (id, name) values ('7f000000-0000-4000-8000-00000000000a', 'Restore A'), ('7f000000-0000-4000-8000-00000000000b', 'Restore B');
insert into app_data.profiles (user_id, display_name) values
  ('7a000000-0000-4000-8000-000000000001', 'Owner'), ('7a000000-0000-4000-8000-000000000002', 'Admin'), ('7a000000-0000-4000-8000-000000000003', 'Member'),
  ('7a000000-0000-4000-8000-000000000004', 'Other'), ('7a000000-0000-4000-8000-000000000005', 'Second owner');
insert into app_data.memberships (organization_id, user_id, role, status) values
  ('7f000000-0000-4000-8000-00000000000a', '7a000000-0000-4000-8000-000000000001', 'OWNER', 'ACTIVE'),
  ('7f000000-0000-4000-8000-00000000000a', '7a000000-0000-4000-8000-000000000002', 'ADMIN', 'ACTIVE'),
  ('7f000000-0000-4000-8000-00000000000a', '7a000000-0000-4000-8000-000000000003', 'MEMBER', 'ACTIVE'),
  ('7f000000-0000-4000-8000-00000000000a', '7a000000-0000-4000-8000-000000000005', 'OWNER', 'ACTIVE'),
  ('7f000000-0000-4000-8000-00000000000b', '7a000000-0000-4000-8000-000000000004', 'OWNER', 'ACTIVE');

create function pg_temp.act_as(p_user integer) returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"7a000000-0000-4000-8000-%s","role":"authenticated"}', lpad(p_user::text, 12, '0')), true);
$$;
-- The content of a company, minus what a restore is allowed to change.
create function pg_temp.content(p_tables jsonb) returns jsonb language sql as $$
  select jsonb_object_agg(t.key, (select coalesce(jsonb_agg(r - 'version' - 'sequence' order by (r - 'version' - 'sequence')::text), '[]') from jsonb_array_elements(t.value) r))
  from jsonb_each(p_tables) t;
$$;
create temporary table kept (name text primary key, value jsonb);
grant all on kept to authenticated;

select is(
  (select array_agg(t order by t) from unnest(app_private.portable_tables()) t),
  (select array_agg(table_name order by table_name) from app_private.managed_table
    where table_schema = 'app_data' and table_name not in ('organizations','profiles','memberships','provisioning_attempts','admin_events','restore_archives')),
  'every business table is in the backup: a new one cannot be forgotten');

-- ── A company with a row in every table ────────────────────────────────────
select pg_temp.act_as(1);
set local role authenticated;
select lives_ok($$
  select api.create_customer_status('70000000-0000-4000-8000-000000000001', '7f000000-0000-4000-8000-00000000000a', 'A++', 1);
  select api.create_customer('71000000-0000-4000-8000-000000000001', '7f000000-0000-4000-8000-00000000000a', 'Customer', '000120', '70000000-0000-4000-8000-000000000001', 'note');
  select api.create_supplier('72000000-0000-4000-8000-000000000001', '7f000000-0000-4000-8000-00000000000a', 'Supplier', '320.01', '');
  select api.create_product('73000000-0000-4000-8000-000000000001', '7f000000-0000-4000-8000-00000000000a', 'P-1', 'Product', '', 'PIECE', 'BOX', '12345678901234567890.0047', '', '', '');
  select api.create_project('74000000-0000-4000-8000-000000000001', '7f000000-0000-4000-8000-00000000000a', 'Project', 'USD', '');
  select api.save_project('74000000-0000-4000-8000-000000000001', '7f000000-0000-4000-8000-00000000000a', 1, 'Project', 'USD', null, '',
    '[{"id":"74100000-0000-4000-8000-000000000001","productName":"Product","sku":"P-1","productId":"73000000-0000-4000-8000-000000000001","requiredQuantity":"10.50","comparisonUnit":"PIECE"}]',
    array['72000000-0000-4000-8000-000000000001']::uuid[],
    '[{"id":"74200000-0000-4000-8000-000000000001","supplierId":"72000000-0000-4000-8000-000000000001","currency":"EUR","items":[{"id":"74300000-0000-4000-8000-000000000001","requirementId":"74100000-0000-4000-8000-000000000001","unitPrice":"0.0300","quotedUnit":"PIECE"}]}]',
    '[{"id":"74400000-0000-4000-8000-000000000001","supplierId":"72000000-0000-4000-8000-000000000001","kind":"COST","category":"FREIGHT","fixedAmount":"60","fixedCurrency":"USD","includeInComparison":true,"alreadyIncludedInQuote":false,"allocationMethod":"BY_MERCHANDISE_VALUE"}]',
    '[{"fromCurrency":"EUR","rate":"1.0843"}]');
  select api.create_purchase_order('75000000-0000-4000-8000-000000000001', '7f000000-0000-4000-8000-00000000000a', '72000000-0000-4000-8000-000000000001', 'USD', '', '', '', '', '',
    '[{"id":"75100000-0000-4000-8000-000000000001","productId":"73000000-0000-4000-8000-000000000001","description":"Product","orderedQuantity":"10","orderedUnit":"BOX","unitsPerOrderedUnit":"10","unitPrice":"4.85"}]',
    '{"projectId":"74000000-0000-4000-8000-000000000001","projectName":"Project","baseCurrency":"USD","settledLandedTotal":"48.50","comparedSupplierCount":2}');
  select api.set_purchase_order_status('75000000-0000-4000-8000-000000000001', '7f000000-0000-4000-8000-00000000000a', 1, 'ORDERED', '2026-12-01');
  select api.create_inbound_shipment('76000000-0000-4000-8000-000000000001', '7f000000-0000-4000-8000-00000000000a', '72000000-0000-4000-8000-000000000001', '', '', '', '', '', '', '',
    '[{"id":"76100000-0000-4000-8000-000000000001","purchaseOrderLineId":"75100000-0000-4000-8000-000000000001","shippedQuantity":"10","shippedUnit":"BOX","unitsPerShippedUnit":"10"}]', null);
$$, 'the fixture: catalogue, project, order, shipment');
select lives_ok($$
  select api.post_warehouse_receipt('77000000-0000-4000-8000-000000000001', '7f000000-0000-4000-8000-00000000000a', '76000000-0000-4000-8000-000000000001', 1, '2026-12-10', '',
    '[{"id":"77100000-0000-4000-8000-000000000001","inboundShipmentLineId":"76100000-0000-4000-8000-000000000001","receivedQuantity":"10","receivedUnit":"BOX","unitsPerReceivedUnit":"10"}]');
  select api.reverse_warehouse_receipt('77000000-0000-4000-8000-000000000002', '7f000000-0000-4000-8000-00000000000a', '77000000-0000-4000-8000-000000000001',
    (select version from api.inbound_shipments where id = '76000000-0000-4000-8000-000000000001'), '', null);
  select api.post_warehouse_receipt('77000000-0000-4000-8000-000000000003', '7f000000-0000-4000-8000-00000000000a', '76000000-0000-4000-8000-000000000001',
    (select version from api.inbound_shipments where id = '76000000-0000-4000-8000-000000000001'), '2026-12-11', '',
    '[{"id":"77100000-0000-4000-8000-000000000003","inboundShipmentLineId":"76100000-0000-4000-8000-000000000001","receivedQuantity":"9","receivedUnit":"BOX","unitsPerReceivedUnit":"10","discrepancyReason":"SHORTAGE"}]');
  select api.create_inventory_reservation('78000000-0000-4000-8000-000000000001', '7f000000-0000-4000-8000-00000000000a', '73000000-0000-4000-8000-000000000001', '71000000-0000-4000-8000-000000000001', '20', '', '', '');
  select api.create_outbound_shipment('79000000-0000-4000-8000-000000000001', '7f000000-0000-4000-8000-00000000000a', '71000000-0000-4000-8000-000000000001', '', '', '', '', '',
    '[{"id":"79100000-0000-4000-8000-000000000001","productId":"73000000-0000-4000-8000-000000000001","quantity":"15","reservationId":"78000000-0000-4000-8000-000000000001"}]');
  select api.dispatch_outbound_shipment('79000000-0000-4000-8000-000000000001', '7f000000-0000-4000-8000-00000000000a', 1, '2026-12-12', null);
$$, 'the fixture: receipt, its reversal, a corrected receipt, reservation and dispatch');

insert into kept values ('file', api.export_organization_data('7f000000-0000-4000-8000-00000000000a'));
select is_empty($$ select t.key from kept k, jsonb_each(k.value -> 'tables') t where k.name = 'file' and jsonb_array_length(t.value) = 0 $$, 'the fixture fills every table, so the round trip proves every table');
select is_empty($$ select 1 from kept k, jsonb_each(k.value -> 'tables') t, jsonb_array_elements(t.value) r, jsonb_each(r) f where k.name = 'file' and jsonb_typeof(f.value) = 'number' $$, 'no column travels as a JSON number');
select is((select value #>> '{tables,products,0,units_per_purchase_unit}' from kept where name = 'file'), '12345678901234567890.0047', 'a decimal beyond double precision is exact');
select is((select physical from api.stock where id = '73000000-0000-4000-8000-000000000001'), '75', 'stock before: 100 − 100 + 90 − 15');

-- ── Who may do what ────────────────────────────────────────────────────────
select pg_temp.act_as(2);
select lives_ok($$ select api.export_organization_data('7f000000-0000-4000-8000-00000000000a') $$, 'an ADMIN may export');
select throws_ok($$ select api.acquire_write_gate('7f000000-0000-4000-8000-00000000000a') $$, '42501', null, 'an ADMIN may not close the company for writing');
select throws_ok($$ select api.release_write_gate('7f000000-0000-4000-8000-00000000000a') $$, '42501', null, 'an ADMIN may not reopen it');
select throws_ok($$ select api.restore_organization_data('7f000000-0000-4000-8000-00000000000a', gen_random_uuid(), repeat('a', 64), '{}') $$, '42501', null, 'an ADMIN may not restore');
select throws_ok($$ select api.list_restore_archives('7f000000-0000-4000-8000-00000000000a') $$, '42501', null, 'an ADMIN may not see what was replaced');
select pg_temp.act_as(3);
select throws_ok($$ select api.export_organization_data('7f000000-0000-4000-8000-00000000000a') $$, '42501', null, 'a MEMBER may not export');
select throws_ok($$ select * from app_data.restore_archives $$, '42501', null, 'nobody reads the archive table directly');
select pg_temp.act_as(4);
select throws_ok($$ select api.export_organization_data('7f000000-0000-4000-8000-00000000000a') $$, '42501', null, 'another company''s OWNER may not export');
select throws_ok($$ select api.acquire_write_gate('7f000000-0000-4000-8000-00000000000a') $$, '42501', null, '… nor lock it');
select lives_ok($$ select api.create_supplier('72000000-0000-4000-8000-00000000000b', '7f000000-0000-4000-8000-00000000000b', 'B supplier', '', '') $$, 'company B has a record of its own');

-- ── Life goes on after the backup ──────────────────────────────────────────
select pg_temp.act_as(1);
select lives_ok($$
  select api.create_product('73000000-0000-4000-8000-000000000009', '7f000000-0000-4000-8000-00000000000a', 'P-9', 'Added later', '', 'PIECE', '', '', '', '', '');
  select api.post_stock_movement('7b000000-0000-4000-8000-000000000001', '7f000000-0000-4000-8000-00000000000a', '73000000-0000-4000-8000-000000000001', 'NEGATIVE_ADJUSTMENT', '70', '2026-12-20', 'LOSS', null, '', null);
  select api.update_supplier('72000000-0000-4000-8000-000000000001', '7f000000-0000-4000-8000-00000000000a', 1, 'Renamed', '', '');
  select api.update_supplier('72000000-0000-4000-8000-000000000001', '7f000000-0000-4000-8000-00000000000a', 2, 'Renamed twice', '', '');
$$, 'the company changes after its backup');
insert into kept values ('changed', api.export_organization_data('7f000000-0000-4000-8000-00000000000a'));

-- ── The gate ───────────────────────────────────────────────────────────────
select throws_ok($$ select api.restore_organization_data('7f000000-0000-4000-8000-00000000000a', '7c000000-0000-4000-8000-000000000001', repeat('a', 64), (select value -> 'tables' from kept where name = 'file')) $$,
  '55006', null, 'no restore without holding the gate');
select lives_ok($$ select api.acquire_write_gate('7f000000-0000-4000-8000-00000000000a') $$, 'the OWNER closes writing');
select lives_ok($$ select api.acquire_write_gate('7f000000-0000-4000-8000-00000000000a') $$, 'and may pick up their own interrupted attempt');
select throws_ok($$ select api.create_supplier(gen_random_uuid(), '7f000000-0000-4000-8000-00000000000a', 'x', '', '') $$, '55006', null, 'the gate holder''s own ordinary write is refused');
select throws_ok($$ select api.post_stock_movement(gen_random_uuid(), '7f000000-0000-4000-8000-00000000000a', '73000000-0000-4000-8000-000000000001', 'POSITIVE_ADJUSTMENT', '1', '2026-12-20', 'OTHER', null, '', null) $$, '55006', null, 'so is a stock movement');
select pg_temp.act_as(5);
select throws_ok($$ select api.acquire_write_gate('7f000000-0000-4000-8000-00000000000a') $$, '55006', null, 'a second OWNER cannot take a gate that is held');
select throws_ok($$ select api.restore_organization_data('7f000000-0000-4000-8000-00000000000a', '7c000000-0000-4000-8000-000000000001', repeat('a', 64), (select value -> 'tables' from kept where name = 'file')) $$, '55006', null, '… nor restore under it');
select pg_temp.act_as(1);

-- ── A restore that fails changes nothing ───────────────────────────────────
create function pg_temp.broken(p_kind text) returns jsonb language sql as $$
  select case p_kind
    when 'missing table' then (value -> 'tables') - 'counters'
    when 'unknown table' then (value -> 'tables') || '{"memberships":[]}'
    when 'unknown column' then jsonb_set(value -> 'tables', '{suppliers,0,surprise}', '"x"')
    when 'dangling reference' then jsonb_set(value -> 'tables', '{suppliers}', '[]')
    when 'broken rule' then jsonb_set(value -> 'tables', '{products,0,name}', '"  "')
    when 'other company''s id' then jsonb_set(value -> 'tables', '{suppliers,1}', (value #> '{tables,suppliers,0}') || '{"id":"72000000-0000-4000-8000-00000000000b","external_ref":null}')
  end from kept where name = 'file';
$$;
select throws_ok($$ select api.restore_organization_data('7f000000-0000-4000-8000-00000000000a', gen_random_uuid(), repeat('a', 64), pg_temp.broken('missing table')) $$, 'P0001', null, 'a file without one table is refused');
select throws_ok($$ select api.restore_organization_data('7f000000-0000-4000-8000-00000000000a', gen_random_uuid(), repeat('a', 64), pg_temp.broken('unknown table')) $$, 'P0001', null, 'a file cannot name memberships');
select throws_ok($$ select api.restore_organization_data('7f000000-0000-4000-8000-00000000000a', gen_random_uuid(), repeat('a', 64), pg_temp.broken('unknown column')) $$, 'P0001', null, 'an unknown column is refused, not dropped');
select throws_ok($$ select api.restore_organization_data('7f000000-0000-4000-8000-00000000000a', gen_random_uuid(), repeat('a', 64), pg_temp.broken('dangling reference')) $$, '23503', null, 'a reference to nothing is refused');
select throws_ok($$ select api.restore_organization_data('7f000000-0000-4000-8000-00000000000a', gen_random_uuid(), repeat('a', 64), pg_temp.broken('broken rule')) $$, '23514', null, 'the tables'' own rules still apply');
select throws_ok($$ select api.restore_organization_data('7f000000-0000-4000-8000-00000000000a', gen_random_uuid(), repeat('a', 64), pg_temp.broken('other company''s id')) $$, '23505', null, 'a record id owned by another company is refused');
select is(api.export_organization_data('7f000000-0000-4000-8000-00000000000a') -> 'tables', (select value -> 'tables' from kept where name = 'changed'), 'after six refused files the company is exactly as it was');
select is(jsonb_array_length(api.list_restore_archives('7f000000-0000-4000-8000-00000000000a')), 0, 'and no archive was left behind');

-- ── The restore ────────────────────────────────────────────────────────────
insert into kept values ('result', api.restore_organization_data('7f000000-0000-4000-8000-00000000000a', '7c000000-0000-4000-8000-000000000001', repeat('a', 64),
  -- The file claims to be company B's: the caller's company is what counts.
  jsonb_set((select value -> 'tables' from kept where name = 'file'), '{suppliers,0,organization_id}', '"7f000000-0000-4000-8000-00000000000b"')));
insert into kept values ('restored', api.export_organization_data('7f000000-0000-4000-8000-00000000000a'));
select is(pg_temp.content((select value -> 'tables' from kept where name = 'restored')), pg_temp.content((select value -> 'tables' from kept where name = 'file')), 'every table is back, value for value, with its original dates and authors');
select is((select physical from api.stock where id = '73000000-0000-4000-8000-000000000001'), '75', 'stock is what it was on the day of the backup');
select is((select array_agg(balance_after order by sequence) from api.inventory_movements where organization_id = '7f000000-0000-4000-8000-00000000000a'), array['100','0','90','75'], 'the ledger kept its order');
select is_empty($$ select 1 from api.products where sku = 'P-9' $$, 'what was added after the backup is gone');
select is((select version from api.suppliers where id = '72000000-0000-4000-8000-000000000001'), 4, 'the version moved past every earlier one: a screen left open cannot save over it');
select is((select value #>> '{before,products}' || '→' || (value #>> '{after,products}') from kept where name = 'result'), '2→1', 'the answer says what was replaced');
select is(api.restore_organization_data('7f000000-0000-4000-8000-00000000000a', '7c000000-0000-4000-8000-000000000001', repeat('a', 64), '{}'), (select value from kept where name = 'result'), 'asking again for the same restore answers without repeating it');
reset role;
select is((select count(*)::integer from app_data.suppliers where organization_id = '7f000000-0000-4000-8000-00000000000b'), 1, 'company B is untouched');
select throws_ok($$ delete from app_data.inventory_movements where organization_id = '7f000000-0000-4000-8000-00000000000a' $$, '42501', null, 'the ledger is append-only again as soon as the restore is done');
set local role authenticated;

-- ── Opening again, and undoing ─────────────────────────────────────────────
select throws_ok($$ select api.create_supplier(gen_random_uuid(), '7f000000-0000-4000-8000-00000000000a', 'x', '', '') $$, '55006', null, 'writing stays closed until the gate is released');
select pg_temp.act_as(5);
select lives_ok($$ select api.release_write_gate('7f000000-0000-4000-8000-00000000000a') $$, 'any OWNER can release a gate somebody left');
select lives_ok($$ select api.release_write_gate('7f000000-0000-4000-8000-00000000000a') $$, 'releasing twice is harmless');
select lives_ok($$ select api.create_supplier('72000000-0000-4000-8000-000000000008', '7f000000-0000-4000-8000-00000000000a', 'After', '', '') $$, 'writing works again');
insert into kept values ('archive', api.read_restore_archive('7f000000-0000-4000-8000-00000000000a', ((select value from kept where name = 'result') ->> 'archive_id')::uuid));
select is((select value -> 'tables' from kept where name = 'archive'), (select value -> 'tables' from kept where name = 'changed'), 'the archive holds exactly what was replaced');
select lives_ok($$
  select api.acquire_write_gate('7f000000-0000-4000-8000-00000000000a');
  select api.restore_organization_data('7f000000-0000-4000-8000-00000000000a', gen_random_uuid(), repeat('b', 64), (select value -> 'tables' from kept where name = 'archive'));
$$, 'and can itself be restored');
select is(pg_temp.content(api.export_organization_data('7f000000-0000-4000-8000-00000000000a') -> 'tables'), pg_temp.content((select value -> 'tables' from kept where name = 'changed')), 'which undoes the first restore');
select lives_ok($$
  select api.restore_organization_data('7f000000-0000-4000-8000-00000000000a', gen_random_uuid(), repeat('c', 64), (select value -> 'tables' from kept where name = 'archive'));
  select api.restore_organization_data('7f000000-0000-4000-8000-00000000000a', gen_random_uuid(), repeat('d', 64), (select value -> 'tables' from kept where name = 'archive'));
  select api.release_write_gate('7f000000-0000-4000-8000-00000000000a');
$$, 'two more restores');
select is(jsonb_array_length(api.list_restore_archives('7f000000-0000-4000-8000-00000000000a')), 3, 'only the newest three archives are kept');
select is((select array_agg(event_type || ':' || n order by event_type) from (select event_type, count(*) n from api.admin_events where organization_id = '7f000000-0000-4000-8000-00000000000a' group by 1) e),
  array['ORGANIZATION_DATA_RESTORED:4', 'WRITE_GATE_ACQUIRED:2', 'WRITE_GATE_RELEASED:2'], 'every step is in the company''s record');

select * from finish();
rollback;
