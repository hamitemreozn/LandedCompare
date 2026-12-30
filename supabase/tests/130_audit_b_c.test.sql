-- Audits B and C: every fault they found, as the case that showed it.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = extensions, pg_catalog, public;

select no_plan();

create function pg_temp.act_as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
end $$;
-- The refusal's detail, followed by the products a confirmable one names.
create function pg_temp.outcome(p_sql text) returns text language plpgsql as $$
declare v_detail text; v_state text; v_hint text;
begin
  execute p_sql;
  return 'OK';
exception when others then
  get stacked diagnostics v_detail = pg_exception_detail, v_state = returned_sqlstate, v_hint = pg_exception_hint;
  return case when v_state <> 'P0001' then v_state
    when v_detail in ('NEGATIVE_STOCK','RESERVED_STOCK','RESERVATION_EXCEEDED','OVER_SHIPMENT') then v_detail || ' ' || v_hint else v_detail end;
end $$;
create function pg_temp.today() returns text language sql as $$ select (now() at time zone 'utc')::date::text $$;
create function pg_temp.product(p_n integer) returns uuid language sql as $$ select ('52000000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;
create function pg_temp.move(p_n integer, p_type text, p_quantity text, p_reason text default null, p_confirmed text[] default null, p_id uuid default gen_random_uuid()) returns text language sql as $$
  select pg_temp.outcome(format('select api.post_stock_movement(%L, %L, %L, %L, %L, %L, %L, null, null, %L)', p_id, '11111111-1111-4111-8111-111111111111', pg_temp.product(p_n), p_type, p_quantity, pg_temp.today(), p_reason, p_confirmed)) $$;
create function pg_temp.reserve(p_id uuid, p_n integer, p_customer text, p_quantity text) returns text language sql as $$
  select pg_temp.outcome(format('select api.create_inventory_reservation(%L, %L, %L, %L, %L, null, null, null)', p_id, '11111111-1111-4111-8111-111111111111', pg_temp.product(p_n), p_customer, p_quantity)) $$;
create function pg_temp.pack(p_id uuid, p_lines jsonb) returns text language sql as $$
  select pg_temp.outcome(format('select api.create_outbound_shipment(%L, %L, %L, null, null, null, null, null, %L)', p_id, '11111111-1111-4111-8111-111111111111', '57000000-0000-4000-8000-000000000001', p_lines)) $$;
create function pg_temp.out_line(p_n integer, p_quantity text, p_reservation text default null) returns jsonb language sql as $$
  select jsonb_strip_nulls(jsonb_build_object('id', gen_random_uuid(), 'productId', pg_temp.product(p_n), 'quantity', p_quantity, 'reservationId', p_reservation)) $$;
create function pg_temp.send(p_id uuid, p_confirmed text[] default null) returns text language sql as $$
  select pg_temp.outcome(format('select api.dispatch_outbound_shipment(%L, %L, 1, %L, %L)', p_id, '11111111-1111-4111-8111-111111111111', pg_temp.today(), p_confirmed)) $$;
-- An order of one line, placed unless it is refused.
create function pg_temp.buy(p_id uuid, p_line uuid, p_n integer, p_quantity text, p_unit text default 'PIECE', p_factor text default null) returns text language plpgsql as $$
declare v text := pg_temp.outcome(format('select api.create_purchase_order(%L, %L, %L, ''USD'', null, null, null, null, null, %L, null)', p_id, '11111111-1111-4111-8111-111111111111', '51000000-0000-4000-8000-000000000001',
  jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('id', p_line, 'productId', pg_temp.product(p_n), 'description', 'x', 'orderedQuantity', p_quantity, 'orderedUnit', p_unit, 'unitsPerOrderedUnit', p_factor, 'unitPrice', '1')))));
begin
  if v = 'OK' then v := pg_temp.outcome(format('select api.set_purchase_order_status(%L, %L, 1, ''ORDERED'', %L)', p_id, '11111111-1111-4111-8111-111111111111', pg_temp.today())); end if;
  return v;
end $$;
create function pg_temp.ship(p_id uuid, p_line uuid, p_quantity text, p_confirmed text[] default null, p_unit text default 'PIECE', p_factor text default null) returns text language sql as $$
  select pg_temp.outcome(format('select api.create_inbound_shipment(%L, %L, %L, null, null, null, null, null, null, null, %L, %L)', p_id, '11111111-1111-4111-8111-111111111111', '51000000-0000-4000-8000-000000000001',
    jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('id', p_id, 'purchaseOrderLineId', p_line, 'shippedQuantity', p_quantity, 'shippedUnit', p_unit, 'unitsPerShippedUnit', p_factor))), p_confirmed)) $$;
create function pg_temp.set_ship(p_id uuid, p_version integer, p_status text, p_date text default null) returns text language sql as $$
  select pg_temp.outcome(format('select api.set_inbound_shipment_status(%L, %L, %L, %L, %L)', p_id, '11111111-1111-4111-8111-111111111111', p_version, p_status, p_date)) $$;
create function pg_temp.receive(p_ship uuid, p_version integer, p_quantity text, p_unit text default 'PIECE', p_factor text default null, p_id uuid default gen_random_uuid()) returns text language sql as $$
  select pg_temp.outcome(format('select api.post_warehouse_receipt(%L, %L, %L, %L, %L, null, %L)', p_id, '11111111-1111-4111-8111-111111111111', p_ship, p_version, pg_temp.today(),
    jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('id', gen_random_uuid(), 'inboundShipmentLineId', p_ship, 'receivedQuantity', p_quantity, 'receivedUnit', p_unit, 'unitsPerReceivedUnit', p_factor))))) $$;
create function pg_temp.coming(p_n integer) returns text language sql as $$
  select 'on order ' || on_order || ' = not shipped ' || not_shipped || ' + transit ' || in_transit || ' + door ' || arrived from api.stock where id = pg_temp.product(p_n) $$;

\set org '''11111111-1111-4111-8111-111111111111'''
select pg_temp.act_as('aaaaaaaa-0000-4000-8000-000000000002');
select api.create_supplier('51000000-0000-4000-8000-000000000001', :org, 'Tedarikçi', null, null);
select api.create_customer('57000000-0000-4000-8000-000000000001', :org, 'Müşteri 1', null, null, null);
select api.create_customer('57000000-0000-4000-8000-000000000002', :org, 'Müşteri 2', null, null, null);
select api.create_product(pg_temp.product(n), :org, 'P-' || n, 'Ürün ' || n, null, 'PIECE', null, null, null, null, null) from generate_series(1, 9) n;

-- ── BC-1: one yes used to cover every risk of a shipment ───────────────────
select pg_temp.move(1, 'OPENING_BALANCE', '100'), pg_temp.move(2, 'OPENING_BALANCE', '10'), pg_temp.move(3, 'OPENING_BALANCE', '10');
select pg_temp.reserve('78000000-0000-4000-8000-000000000001', 1, '57000000-0000-4000-8000-000000000002', '100');
select pg_temp.pack('79000000-0000-4000-8000-000000000001', jsonb_build_array(pg_temp.out_line(1, '5'), pg_temp.out_line(2, '500'), pg_temp.out_line(3, '11')));
select is(pg_temp.send('79000000-0000-4000-8000-000000000001'), 'NEGATIVE_STOCK P-2, P-3', 'every product that would go below zero is named');
select is(pg_temp.send('79000000-0000-4000-8000-000000000001', '{RESERVED_STOCK}'), 'NEGATIVE_STOCK P-2, P-3', 'a yes to one risk is not a yes to another');
select is(pg_temp.send('79000000-0000-4000-8000-000000000001', '{NEGATIVE_STOCK}'), 'RESERVED_STOCK P-1', '…in either order');
select is((select sum(movement_count) from api.stock), 3::bigint, 'nothing left while a question was open');
select is(pg_temp.send('79000000-0000-4000-8000-000000000001', '{NEGATIVE_STOCK,RESERVED_STOCK}'), 'OK', 'both accepted, it goes');
select is((select string_agg(sku || ' ' || negative_confirmed || ' ' || reserved_confirmed, ', ' order by sku) from api.inventory_movements where type = 'CUSTOMER_DISPATCH'),
  'P-1 false true, P-2 true false, P-3 true false', 'and each acceptance is on the movement it was given for');

-- ── BC-2: a box nobody described was one piece ─────────────────────────────
select is(pg_temp.buy('75000000-0000-4000-8000-000000000001', '75100000-0000-4000-8000-000000000001', 4, '10', 'BOX'), 'RECORD_INVALID', 'an order in boxes says what a box holds');
select is(pg_temp.buy('75000000-0000-4000-8000-000000000001', '75100000-0000-4000-8000-000000000001', 4, '10', 'PIECE', '100'), 'RECORD_INVALID', 'and a piece holds one piece');
select is(pg_temp.buy('75000000-0000-4000-8000-000000000001', '75100000-0000-4000-8000-000000000001', 4, '10', 'BOX', '100'), 'OK', 'ten boxes of a hundred');
select is(pg_temp.ship('76000000-0000-4000-8000-000000000001', '75100000-0000-4000-8000-000000000001', '10', null, 'BOX'), 'RECORD_INVALID', 'so does a shipment');
select is(pg_temp.ship('76000000-0000-4000-8000-000000000001', '75100000-0000-4000-8000-000000000001', '10', null, 'BOX', '100'), 'OK', '…');
select is(pg_temp.receive('76000000-0000-4000-8000-000000000001', 1, '10', 'BOX'), 'RECORD_INVALID', 'and a receipt');
select is((select physical from api.stock where id = pg_temp.product(4)), '0', 'nothing was counted in');

-- ── BC-3: goods promised to a customer went back to the supplier unasked ───
select pg_temp.move(5, 'OPENING_BALANCE', '50'), pg_temp.reserve('78000000-0000-4000-8000-000000000005', 5, '57000000-0000-4000-8000-000000000001', '50');
select is(pg_temp.move(5, 'SUPPLIER_RETURN', '40'), 'RESERVED_STOCK P-5', 'a supplier return asks like a dispatch does');
select is(pg_temp.move(5, 'NEGATIVE_ADJUSTMENT', '1', 'LOSS'), 'OK', 'a loss is a fact, not a choice');
select is(pg_temp.move(5, 'SUPPLIER_RETURN', '40', null, '{RESERVED_STOCK}'), 'OK', 'and it goes when confirmed');
select ok((select reserved_confirmed from api.inventory_movements where type = 'SUPPLIER_RETURN'), '…on the record');

-- ── BC-4, BC-5: shipments of one order ─────────────────────────────────────
select pg_temp.buy('75000000-0000-4000-8000-000000000006', '75100000-0000-4000-8000-000000000006', 6, '100');
select is(pg_temp.ship('76000000-0000-4000-8000-000000000006', '75100000-0000-4000-8000-000000000006', '100'), 'OK', 'the order is shipped');
select is(pg_temp.ship('76000000-0000-4000-8000-000000000016', '75100000-0000-4000-8000-000000000006', '100'), 'OVER_SHIPMENT P-6', 'shipping the same goods again asks');
select is(pg_temp.outcome(format('select api.update_inbound_shipment(%L, %L, 1, ''REF'', null, null, null, null, null, null, null, null, %L, null)', '76000000-0000-4000-8000-000000000006', :org,
  '[{"id":"76000000-0000-4000-8000-000000000006","purchaseOrderLineId":"75100000-0000-4000-8000-000000000006","shippedQuantity":"100","shippedUnit":"PIECE"}]')), 'OK', 'saving a shipment unchanged does not');
select is(pg_temp.receive('76000000-0000-4000-8000-000000000006', 2, '60'), 'OK', '60 of them come');
select is((select lines->0->>'leftToShipStockQuantity' || ' ' || shipment_progress from api.purchase_orders where id = '75000000-0000-4000-8000-000000000006'), '0 FULL', 'the other 40 are still expected on it');
select is(pg_temp.set_ship('76000000-0000-4000-8000-000000000006', 3, 'CLOSED'), 'OK', 'until that shipment is finished');
select is((select lines->0->>'leftToShipStockQuantity' || ' ' || shipment_progress from api.purchase_orders where id = '75000000-0000-4000-8000-000000000006'), '40 PARTIAL', 'then they need another');
select is(pg_temp.ship('76000000-0000-4000-8000-000000000016', '75100000-0000-4000-8000-000000000006', '40'), 'OK', '…which is made without a question');

-- ── BC-6, BC-7: "on order" and where it is ─────────────────────────────────
select is(pg_temp.set_ship('76000000-0000-4000-8000-000000000016', 1, 'IN_TRANSIT'), 'OK', 'the rest leaves');
select is(pg_temp.coming(6), 'on order 40 = not shipped 0 + transit 40 + door 0', 'it is on order and on its way');
select pg_temp.outcome(format('select api.set_purchase_order_status(%L, %L, 2, ''CLOSED'', null)', '75000000-0000-4000-8000-000000000006', :org));
select is(pg_temp.coming(6), 'on order 40 = not shipped 0 + transit 40 + door 0', 'closing the order does not make goods at sea disappear');
select pg_temp.buy('75000000-0000-4000-8000-000000000007', '75100000-0000-4000-8000-000000000007', 7, '100'), pg_temp.buy('75000000-0000-4000-8000-000000000017', '75100000-0000-4000-8000-000000000017', 7, '100');
select pg_temp.ship('76000000-0000-4000-8000-000000000007', '75100000-0000-4000-8000-000000000007', '150', '{OVER_SHIPMENT}'), pg_temp.set_ship('76000000-0000-4000-8000-000000000007', 1, 'IN_TRANSIT');
select is(pg_temp.coming(7), 'on order 250 = not shipped 100 + transit 150 + door 0', 'a surplus on one order does not hide what another is waiting for');

-- ── BC-8: a promise kept twice ─────────────────────────────────────────────
select pg_temp.move(8, 'OPENING_BALANCE', '200'), pg_temp.reserve('78000000-0000-4000-8000-000000000008', 8, '57000000-0000-4000-8000-000000000001', '50');
select pg_temp.pack('79000000-0000-4000-8000-000000000008', jsonb_build_array(pg_temp.out_line(8, '50', '78000000-0000-4000-8000-000000000008')));
select pg_temp.pack('79000000-0000-4000-8000-000000000018', jsonb_build_array(pg_temp.out_line(8, '50', '78000000-0000-4000-8000-000000000008')));
select is(pg_temp.send('79000000-0000-4000-8000-000000000008'), 'OK', 'the reserved goods leave');
select is(pg_temp.send('79000000-0000-4000-8000-000000000018'), 'RESERVATION_EXCEEDED P-8', 'a second shipment on the same promise asks');

-- ── BC-9: reopening is not arriving ────────────────────────────────────────
select is(pg_temp.set_ship('76000000-0000-4000-8000-000000000007', 2, 'ARRIVED', '2026-12-01') || pg_temp.set_ship('76000000-0000-4000-8000-000000000007', 3, 'CLOSED') || pg_temp.set_ship('76000000-0000-4000-8000-000000000007', 4, 'ARRIVED', pg_temp.today()), 'OKOKOK', 'a shipment is reopened');
select is((select actual_arrival_date from api.inbound_shipments where id = '76000000-0000-4000-8000-000000000007'), '2026-12-01', 'its arrival date stands');

-- ── BC-10: a posting repeated because its answer was lost ──────────────────
select is(pg_temp.move(9, 'OPENING_BALANCE', '5', null, null, '60000000-0000-4000-8000-000000000009') || pg_temp.move(9, 'OPENING_BALANCE', '5', null, null, '60000000-0000-4000-8000-000000000009'), 'OKOK', 'the repeat is answered like the first');
select is((select physical || ' ' || movement_count from api.stock where id = pg_temp.product(9)), '5 1', 'and posted once');
select is(pg_temp.move(9, 'POSITIVE_ADJUSTMENT', '6', 'OTHER', null, '60000000-0000-4000-8000-000000000009'), '23505', 'a different posting under the same id is not');

-- ── BC-11: a quoted box compared as one piece ──────────────────────────────
select api.create_project('50000000-0000-4000-8000-000000000001', :org, 'P', 'USD', '');
create function pg_temp.quote(p_version integer, p_unit text, p_factor text) returns text language sql as $$
  select pg_temp.outcome(format('select api.save_project(%L, %L, %L, ''P'', ''USD'', null, null, %L, %L, %L, ''[]'', ''[]'')', '50000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', p_version,
    '[{"id":"53000000-0000-4000-8000-000000000001","productName":"x","requiredQuantity":"100","comparisonUnit":"PIECE"}]', '{51000000-0000-4000-8000-000000000001}',
    jsonb_build_array(jsonb_build_object('id', '54000000-0000-4000-8000-000000000001', 'supplierId', '51000000-0000-4000-8000-000000000001', 'currency', 'USD', 'items', jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'id', '55000000-0000-4000-8000-000000000001', 'requirementId', '53000000-0000-4000-8000-000000000001', 'unitPrice', '4.85', 'quotedUnit', p_unit, 'unitsPerQuotedUnit', p_factor))))))) $$;
select is(pg_temp.quote(1, 'BOX', null), 'RECORD_INVALID', 'a price per box says what a box holds');
select is(pg_temp.quote(1, 'PIECE', '100'), 'RECORD_INVALID', 'a price per piece is for one piece');
select is(pg_temp.quote(1, 'BOX', '100') || pg_temp.quote(2, 'PIECE', null), 'OKOK', 'and both plain cases save');

select * from finish();
rollback;
