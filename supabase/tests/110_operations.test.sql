-- Phases 16–19: one importing story from order to delivery, with every
-- invariant of docs/DATA_MODEL.md §11 checked where it can break.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = extensions, pg_catalog, public;

select plan(95);

create function pg_temp.act_as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
end $$;
-- The refusal's machine-readable detail, or 'OK'.
create function pg_temp.outcome(p_sql text) returns text language plpgsql as $$
declare v_detail text; v_state text;
begin
  execute p_sql;
  return 'OK';
exception when others then
  get stacked diagnostics v_detail = pg_exception_detail, v_state = returned_sqlstate;
  return case when v_state = 'P0001' then v_detail else v_state end;
end $$;
create function pg_temp.stock(p_product uuid) returns text language sql as $$
  select physical || '/' || reserved || '/' || available from api.stock where id = p_product;
$$;
create function pg_temp.today() returns text language sql as $$ select (now() at time zone 'utc')::date::text $$;

\set org '''11111111-1111-4111-8111-111111111111'''
\set p1 '''52000000-0000-4000-8000-000000000001'''
\set p2 '''52000000-0000-4000-8000-000000000002'''

select pg_temp.act_as('aaaaaaaa-0000-4000-8000-000000000002');
select api.create_supplier('51000000-0000-4000-8000-000000000001', :org, 'Tedarikçi 1', null, null);
select api.create_supplier('51000000-0000-4000-8000-000000000002', :org, 'Tedarikçi 2', null, null);
select api.create_customer('57000000-0000-4000-8000-000000000001', :org, 'Müşteri 1', null, null, null);
select api.create_customer('57000000-0000-4000-8000-000000000002', :org, 'Müşteri 2', null, null, null);
select api.create_product(:p1, :org, 'P-1', 'Eldiven', null, 'PIECE', null, null, null, null, null);
select api.create_product(:p2, :org, 'P-2', 'İğne', null, 'PIECE', null, null, null, null, null);

-- ── Phase 16: the ledger ───────────────────────────────────────────────────
select is(pg_temp.stock(:p1), '0/0/0', 'a product that never moved has zero stock');
select is(pg_temp.outcome(format('select api.update_product(%L, %L, 1, ''P-1'', ''Eldiven'', null, ''BOX'', null, null, null, null, null)', :p1, :org)), 'OK', 'its stock unit can still change');
select is(pg_temp.outcome(format('select api.update_product(%L, %L, 2, ''P-1'', ''Eldiven'', null, ''PIECE'', null, null, null, null, null)', :p1, :org)), 'OK', '…and back');

create function pg_temp.move(p_n integer, p_product uuid, p_type text, p_quantity text, p_reason text default null, p_confirmed text[] default null, p_line uuid default null, p_on text default null)
returns text language sql as $$
  select pg_temp.outcome(format('select api.post_stock_movement(%L, %L, %L, %L, %L, %L, %L, %L, null, %L)',
    ('60000000-0000-4000-8000-' || lpad(p_n::text, 12, '0')), '11111111-1111-4111-8111-111111111111', p_product, p_type, p_quantity, coalesce(p_on, pg_temp.today()), p_reason, p_line, p_confirmed))
$$;
select is(pg_temp.move(1, :p1, 'OPENING_BALANCE', '100.5'), 'OK', 'an opening balance is posted');
select is(pg_temp.stock(:p1), '100.5/0/100.5', 'I1: physical stock is the sum of movements, exactly');
select is(pg_temp.move(2, :p1, 'OPENING_BALANCE', '5'), 'OPENING_EXISTS', 'a product has one opening balance');
select is(pg_temp.move(3, :p1, 'POSITIVE_ADJUSTMENT', '1'), '23514', 'an adjustment needs a reason');
select is(pg_temp.move(3, :p1, 'CUSTOMER_RETURN', '1', 'DAMAGE'), '23514', '…and nothing else may have one');
select is(pg_temp.move(3, :p1, 'PURCHASE_RECEIPT', '1'), 'RECORD_INVALID', 'I7: a receipt cannot be posted without its document');
select is(pg_temp.move(3, :p1, 'CUSTOMER_DISPATCH', '1'), 'RECORD_INVALID', 'I7: nor can a dispatch');
select is(pg_temp.move(3, :p1, 'NEGATIVE_ADJUSTMENT', '0', 'LOSS'), 'RECORD_INVALID', 'a movement has a positive quantity');
select is(pg_temp.move(3, :p1, 'NEGATIVE_ADJUSTMENT', '1e2', 'LOSS'), 'RECORD_INVALID', 'only plain decimals are read');
select is(pg_temp.move(3, :p1, 'POSITIVE_ADJUSTMENT', '1', 'OTHER', null, null, '2999-01-01'), 'RECORD_INVALID', 'nothing happened in the future');
select is(pg_temp.move(3, :p1, 'NEGATIVE_ADJUSTMENT', '200', 'LOSS'), 'NEGATIVE_STOCK', 'stock does not silently go below zero');
select is(pg_temp.move(3, :p1, 'NEGATIVE_ADJUSTMENT', '200', 'LOSS', '{NEGATIVE_STOCK}'), 'OK', '…but may, when confirmed');
select is((select balance_after || ' ' || negative_confirmed from api.inventory_movements where id = '60000000-0000-4000-8000-000000000003'), '-99.5 true', 'the confirmation is on the record');
select is(pg_temp.outcome(format('select api.reverse_stock_movement(%L, %L, %L, ''yanlış'', null)', '60000000-0000-4000-8000-000000000004', :org, '60000000-0000-4000-8000-000000000003')), 'OK', 'a wrong movement is reversed');
select is((select type || ' ' || direction || ' ' || quantity || ' ' || reason from api.inventory_movements where id = '60000000-0000-4000-8000-000000000004'), 'NEGATIVE_ADJUSTMENT IN 200 LOSS', 'I10: same type and quantity, other direction');
select is(pg_temp.outcome(format('select api.reverse_stock_movement(%L, %L, %L, null, null)', '60000000-0000-4000-8000-000000000005', :org, '60000000-0000-4000-8000-000000000003')), 'ALREADY_REVERSED', 'I10: only once');
select is(pg_temp.outcome(format('select api.reverse_stock_movement(%L, %L, %L, null, null)', '60000000-0000-4000-8000-000000000005', :org, '60000000-0000-4000-8000-000000000004')), 'STATE_CONFLICT', 'a reversal is not itself reversed');
select is(pg_temp.stock(:p1), '100.5/0/100.5', 'the balance is what it was before the mistake');
select is(pg_temp.outcome(format('select api.record_stock_count(%L, %L, %L, ''98'', ''50'', %L, null)', '60000000-0000-4000-8000-000000000006', :org, :p1, pg_temp.today())), 'STALE_WRITE', 'a count compared against an outdated balance is refused');
select is(pg_temp.outcome(format('select api.record_stock_count(%L, %L, %L, ''100'', ''100.50'', %L, ''sayım'')', '60000000-0000-4000-8000-000000000006', :org, :p1, pg_temp.today())), 'OK', 'a count is recorded');
select is((select type || ' ' || quantity || ' ' || reason from api.inventory_movements where id = '60000000-0000-4000-8000-000000000006'), 'NEGATIVE_ADJUSTMENT 0.5 STOCK_COUNT', '…as the difference');
select is(pg_temp.outcome(format('select api.record_stock_count(%L, %L, %L, ''100'', ''100'', %L, null)', '60000000-0000-4000-8000-000000000007', :org, :p1, pg_temp.today())), 'OK', 'a count that agrees is accepted');
select is((select count(*)::integer from api.inventory_movements where id = '60000000-0000-4000-8000-000000000007'), 0, '…and posts nothing');
select is(pg_temp.outcome(format('select api.update_product(%L, %L, 3, ''P-1'', ''Eldiven'', null, ''BOX'', null, null, null, null, null)', :p1, :org)), 'STOCK_UNIT_LOCKED', 'I11: the unit is fixed once something was counted in it');
select is(pg_temp.outcome('update app_data.inventory_movements set quantity = 1'), '42501', 'I9: no client can update a movement');
select is(pg_temp.outcome('delete from app_data.inventory_movements'), '42501', 'I9: …or delete one');

-- ── Phase 17: purchase orders ──────────────────────────────────────────────
\set order '''70000000-0000-4000-8000-000000000001'''
\set line1 '''71000000-0000-4000-8000-000000000001'''
\set line2 '''71000000-0000-4000-8000-000000000002'''
create function pg_temp.lines(p_quantity text) returns jsonb language sql as $$ select jsonb_build_array(
  jsonb_build_object('id', '71000000-0000-4000-8000-000000000001', 'productId', '52000000-0000-4000-8000-000000000001', 'description', 'Eldiven', 'orderedQuantity', p_quantity, 'orderedUnit', 'BOX', 'unitsPerOrderedUnit', '50', 'unitPrice', '4.85'),
  jsonb_build_object('id', '71000000-0000-4000-8000-000000000002', 'productId', '52000000-0000-4000-8000-000000000002', 'description', 'İğne', 'orderedQuantity', '30', 'orderedUnit', 'PIECE', 'unitPrice', '0.0047')) $$;
select is(pg_temp.outcome(format('select api.create_purchase_order(%L, %L, %L, ''USD'', null, null, null, null, null, %L, null)', :order, :org, '51000000-0000-4000-8000-000000000001', pg_temp.lines('3'))), 'OK', 'a draft order is created');
select is((select status || coalesce(code, ' no code') || ' ' || total from api.purchase_orders where id = :order), 'DRAFT no code 14.691', 'a draft has no number, and an exact total');
select is(pg_temp.outcome(format('select api.create_purchase_order(%L, %L, %L, ''USD'', null, null, null, null, null, ''[]'', ''{"projectId":"50000000-0000-4000-8000-00000000dead","projectName":"x","settledLandedTotal":"1","baseCurrency":"USD"}'')', '70000000-0000-4000-8000-000000000009', :org, '51000000-0000-4000-8000-000000000001')), 'RECORD_INVALID', 'a decision record names a project of this company');
select is(pg_temp.outcome(format('select api.update_purchase_order(%L, %L, 1, %L, ''EUR'', ''2027-01-15'', ''FOB'', null, null, null, %L)', :order, :org, '51000000-0000-4000-8000-000000000001', pg_temp.lines('4'))), 'OK', 'a draft changes freely, currency included');
select is((select on_order from api.stock where id = :p1), '0', 'a draft is not on order');
select is(pg_temp.outcome(format('select api.set_purchase_order_status(%L, %L, 1, ''ORDERED'', %L)', :order, :org, pg_temp.today())), 'STALE_WRITE', 'placing needs the latest version');
select is(pg_temp.outcome(format('select api.set_purchase_order_status(%L, %L, 2, ''ORDERED'', %L)', :order, :org, pg_temp.today())), 'OK', 'the order is placed');
select matches((select code from api.purchase_orders where id = :order), '^PO-20[0-9]{2}-0001$', 'it receives the first number of the year');
select is((select on_order || ' ' || not_shipped from api.stock where id = :p1), '200 200', '4 boxes of 50 are on order, none shipped');
select is(pg_temp.stock(:p1), '100/0/100', 'I5: ordering moves no stock');
select is(pg_temp.outcome(format('select api.update_purchase_order(%L, %L, 3, %L, ''EUR'', null, ''FOB'', null, null, null, %L)', :order, :org, '51000000-0000-4000-8000-000000000001', pg_temp.lines('9'))), 'STATE_CONFLICT', 'I17: lines are frozen');
select is(pg_temp.outcome(format('select api.update_purchase_order(%L, %L, 3, %L, ''USD'', null, ''FOB'', null, null, null, null)', :order, :org, '51000000-0000-4000-8000-000000000001')), 'STATE_CONFLICT', 'I17: so is the currency');
select is(pg_temp.outcome(format('select api.update_purchase_order(%L, %L, 3, %L, ''EUR'', ''2027-02-01'', ''FOB'', null, ''PI-77'', null, null)', :order, :org, '51000000-0000-4000-8000-000000000001')), 'OK', 'the expected date and reference are not commercial');

-- ── Phase 18: shipments and receipts ───────────────────────────────────────
\set ship '''72000000-0000-4000-8000-000000000001'''
create function pg_temp.ship(p_id uuid, p_supplier text, p_lines text) returns text language sql as $$
  select pg_temp.outcome(format('select api.create_inbound_shipment(%L, %L, %L, null, null, null, ''SEA'', null, ''2027-01-20'', null, %L, null)', p_id, '11111111-1111-4111-8111-111111111111', p_supplier, p_lines)) $$;
select is(pg_temp.ship(:ship, '51000000-0000-4000-8000-000000000002', '[{"id":"73000000-0000-4000-8000-000000000001","purchaseOrderLineId":"71000000-0000-4000-8000-000000000001","shippedQuantity":"3","shippedUnit":"BOX","unitsPerShippedUnit":"50"}]'), 'RECORD_INVALID', 'a shipment carries its own supplier’s order');
select is(pg_temp.ship(:ship, '51000000-0000-4000-8000-000000000001', '[]'), 'RECORD_INVALID', 'a shipment carries something');
select is(pg_temp.ship(:ship, '51000000-0000-4000-8000-000000000001', '[{"id":"73000000-0000-4000-8000-000000000001","purchaseOrderLineId":"71000000-0000-4000-8000-000000000001","shippedQuantity":"3","shippedUnit":"BOX","unitsPerShippedUnit":"50"},{"id":"73000000-0000-4000-8000-000000000002","purchaseOrderLineId":"71000000-0000-4000-8000-000000000002","shippedQuantity":"30","shippedUnit":"PIECE"}]'), 'OK', 'a partial shipment is planned');
select matches((select code || purchase_order_code from api.inbound_shipments where id = :ship), '^SHP-20[0-9]{2}-0001PO-20[0-9]{2}-0001$', 'it is numbered — refused attempts burned no number — and names its order');
select is(pg_temp.outcome(format('select api.set_purchase_order_status(%L, %L, 4, ''CANCELLED'', null)', :order, :org)), 'DOCUMENT_IN_USE', 'I12: an order with a shipment is not cancelled');
select is(pg_temp.outcome(format('select api.set_inbound_shipment_status(%L, %L, 1, ''IN_CUSTOMS'', null)', :ship, :org)), 'OK', 'states may be skipped forwards');
select is((select on_order || ' ' || in_customs || ' ' || not_shipped from api.stock where id = :p1), '200 150 50', '§9: transit buckets are a breakdown of what is on order');
select is(pg_temp.outcome(format('select api.set_inbound_shipment_status(%L, %L, 2, ''IN_TRANSIT'', ''2026-12-20'')', :ship, :org)), 'OK', 'and backwards while nothing was received');
select is(pg_temp.stock(:p1), '100/0/100', 'I6: a shipment moves no stock');

\set receipt '''74000000-0000-4000-8000-000000000001'''
create function pg_temp.receive(p_id uuid, p_version integer, p_quantity text, p_reason text, p_factor text default null) returns text language sql as $$
  select pg_temp.outcome(format('select api.post_warehouse_receipt(%L, %L, %L, %L, %L, null, %L)', p_id, '11111111-1111-4111-8111-111111111111', '72000000-0000-4000-8000-000000000001', p_version, pg_temp.today(),
    jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('id', gen_random_uuid(), 'inboundShipmentLineId', '73000000-0000-4000-8000-000000000001', 'receivedQuantity', p_quantity, 'receivedUnit', case when p_factor is null then 'PIECE' else 'BOX' end, 'unitsPerReceivedUnit', p_factor, 'discrepancyReason', p_reason))))) $$;
select is(pg_temp.receive(:receipt, 3, '160', null), 'DISCREPANCY_REASON', 'receiving more than was shipped needs a reason');
select is(pg_temp.receive(:receipt, 3, '0', null), '23514', 'receiving none of it needs one too');
select is(pg_temp.stock(:p1), '100/0/100', 'a refused receipt moved nothing');
select is(pg_temp.receive(:receipt, 3, '97', 'DAMAGE'), 'OK', '97 of 150 are received');
select is(pg_temp.stock(:p1), '197/0/197', 'the receipt and only the receipt moved stock');
select is((select status || ' ' || receipt_progress || ' ' || (lines->0->>'receivedStockQuantity') from api.inbound_shipments where id = :ship), 'ARRIVED PARTIAL 97', 'received goods have arrived, and the rest is still expected');
select is((select on_order || ' ' || arrived || ' ' || not_shipped from api.stock where id = :p1), '103 53 50', 'I8: what stands at the door is not stock');
select is((select receipt_progress from api.purchase_orders where id = :order), 'PARTIAL', 'the order’s progress follows');
select is(pg_temp.receive('74000000-0000-4000-8000-000000000002', 3, '53', null), 'STALE_WRITE', 'a second receipt from an outdated screen is stopped');
select is(pg_temp.outcome(format('select api.update_inbound_shipment(%L, %L, 4, null, null, null, null, null, null, null, null, null, ''[]'', null)', :ship, :org)), 'DOCUMENT_IN_USE', 'lines are frozen once something was received');
select is(pg_temp.outcome(format('select api.set_inbound_shipment_status(%L, %L, 4, ''CANCELLED'', null)', :ship, :org)), 'DOCUMENT_IN_USE', 'I12: nor is the shipment cancelled');
select is(pg_temp.outcome(format('select api.set_inbound_shipment_status(%L, %L, 4, ''PLANNED'', null)', :ship, :org)), 'DOCUMENT_IN_USE', '…or moved back');
select is(pg_temp.outcome('update app_data.warehouse_receipts set note = ''x'''), '42501', 'I13: a posted receipt is immutable');
select is(pg_temp.outcome(format('select api.reverse_stock_movement(%L, %L, %L, null, null)', '60000000-0000-4000-8000-000000000008', :org, (select id from api.inventory_movements where type = 'PURCHASE_RECEIPT'))), 'STATE_CONFLICT', 'its movement is not undone behind its back');
select is(pg_temp.outcome(format('select api.reverse_warehouse_receipt(%L, %L, %L, 4, ''yanlış sayıldı'', null)', '74000000-0000-4000-8000-000000000003', :org, :receipt)), 'OK', 'it is corrected by a reversing receipt');
select is(pg_temp.stock(:p1), '100/0/100', 'which takes the goods back out');
select is(pg_temp.outcome(format('select api.reverse_warehouse_receipt(%L, %L, %L, 5, null, null)', '74000000-0000-4000-8000-000000000004', :org, :receipt)), 'ALREADY_REVERSED', 'once');
select is(pg_temp.receive('74000000-0000-4000-8000-000000000005', 5, '3', null, '50'), 'OK', 'and the right figure is a third receipt, in boxes');
select is(pg_temp.stock(:p1), '250/0/250', 'converted to the stock unit');
select is((select jsonb_array_length(receipts) from api.inbound_shipments where id = :ship), 3, 'all three stay visible');

-- ── Phase 19: reservations and dispatch ────────────────────────────────────
\set res '''75000000-0000-4000-8000-000000000001'''
create function pg_temp.reserve(p_id uuid, p_customer text, p_quantity text) returns text language sql as $$
  select pg_temp.outcome(format('select api.create_inventory_reservation(%L, %L, %L, %L, %L, null, null, null)', p_id, '11111111-1111-4111-8111-111111111111', '52000000-0000-4000-8000-000000000001', p_customer, p_quantity)) $$;
select is(pg_temp.reserve(:res, '57000000-0000-4000-8000-000000000001', '251'), 'INSUFFICIENT_AVAILABLE', 'I4: stock that is not there is not promised');
select is(pg_temp.reserve(:res, '57000000-0000-4000-8000-000000000001', '120'), 'OK', '120 are reserved');
select is(pg_temp.stock(:p1), '250/120/130', 'I2, I3: reserved leaves physical alone and reduces available');
select is(pg_temp.reserve('75000000-0000-4000-8000-000000000002', '57000000-0000-4000-8000-000000000002', '131'), 'INSUFFICIENT_AVAILABLE', 'the next customer gets what is left, no more');
select is(pg_temp.outcome(format('select api.update_inventory_reservation(%L, %L, 1, ''260'', null, null, null)', :res, :org)), 'INSUFFICIENT_AVAILABLE', 'I4: nor is a promise raised beyond it');

\set out '''76000000-0000-4000-8000-000000000001'''
create function pg_temp.pack(p_id uuid, p_customer text, p_quantity text, p_reservation text) returns text language sql as $$
  select pg_temp.outcome(format('select api.create_outbound_shipment(%L, %L, %L, null, null, null, null, null, %L)', p_id, '11111111-1111-4111-8111-111111111111', p_customer,
    jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('id', left(p_id::text, 1) || '7' || substr(p_id::text, 3), 'productId', '52000000-0000-4000-8000-000000000001', 'quantity', p_quantity, 'reservationId', p_reservation))))) $$;
create function pg_temp.send(p_id uuid, p_version integer, p_confirmed text[] default null) returns text language sql as $$
  select pg_temp.outcome(format('select api.dispatch_outbound_shipment(%L, %L, %L, %L, %L)', p_id, '11111111-1111-4111-8111-111111111111', p_version, pg_temp.today(), p_confirmed)) $$;
select is(pg_temp.pack(:out, '57000000-0000-4000-8000-000000000002', '50', :res), 'RECORD_INVALID', 'one customer’s reservation is not another’s shipment');
select is(pg_temp.pack(:out, '57000000-0000-4000-8000-000000000001', '50', :res), 'OK', 'a shipment is prepared against the reservation');
select is(pg_temp.stock(:p1), '250/120/130', 'preparing it moves nothing');
select is(pg_temp.send(:out, 1), 'OK', 'it is dispatched');
select is(pg_temp.stock(:p1), '200/70/130', 'dispatch uses the promise: physical and reserved fall together');
select is((select fulfilment_state || ' ' || dispatched_quantity || ' ' || remaining_quantity from api.inventory_reservations where id = :res), 'PARTIALLY_FULFILLED 50 70', 'the rest stays reserved');
select is(pg_temp.outcome(format('select api.set_inventory_reservation_status(%L, %L, 1, ''CANCELLED'')', :res, :org)), 'DOCUMENT_IN_USE', 'a reservation partly used is closed, not cancelled');
select is(pg_temp.pack('76000000-0000-4000-8000-000000000002', '57000000-0000-4000-8000-000000000002', '150', null) || pg_temp.send('76000000-0000-4000-8000-000000000002', 1), 'OKRESERVED_STOCK', 'dispatching goods promised to someone else asks first');
select is(pg_temp.stock(:p1), '200/70/130', '…and until then nothing left');
select is(pg_temp.pack('76000000-0000-4000-8000-000000000003', '57000000-0000-4000-8000-000000000002', '201', null) || pg_temp.send('76000000-0000-4000-8000-000000000003', 1), 'OKNEGATIVE_STOCK', 'dispatching more than there is asks first');
select is(pg_temp.send('76000000-0000-4000-8000-000000000002', 1, '{RESERVED_STOCK}'), 'OK', 'and goes when confirmed');
select is(pg_temp.move(20, :p1, 'CUSTOMER_RETURN', '151', null, null, '77000000-0000-4000-8000-000000000002'), 'RETURN_EXCEEDS_DISPATCH', 'no more comes back than went out');
select is(pg_temp.move(20, :p1, 'CUSTOMER_RETURN', '100', null, null, '77000000-0000-4000-8000-000000000002'), 'OK', 'a customer return comes back in');
select is(pg_temp.outcome(format('select api.reverse_outbound_dispatch(%L, %L, 2, null)', '76000000-0000-4000-8000-000000000002', :org)), 'DOCUMENT_IN_USE', 'a dispatch with returns is not undone');
select is(pg_temp.outcome(format('select api.reverse_outbound_dispatch(%L, %L, 2, ''yanlış sevk'')', :out, :org)), 'OK', 'a dispatch recorded in error is');
select is(pg_temp.stock(:p1), '200/120/80', 'goods and promise are both back');

-- ── Isolation ──────────────────────────────────────────────────────────────
select pg_temp.act_as('bbbbbbbb-0000-4000-8000-000000000001');
select is((select count(*) from api.inventory_movements) + (select count(*) from api.purchase_orders) + (select count(*) from api.inbound_shipments)
  + (select count(*) from api.inventory_reservations) + (select count(*) from api.outbound_shipments) + (select count(*) from api.stock where physical <> '0'), 0::bigint, 'another company sees none of it');
select is(pg_temp.move(30, :p1, 'POSITIVE_ADJUSTMENT', '1', 'OTHER'), '42501', '…and writes none of it');
select is(pg_temp.outcome(format('select api.post_stock_movement(%L, %L, %L, ''OPENING_BALANCE'', ''1'', %L, null, null, null, null)', '60000000-0000-4000-8000-000000000031', '22222222-2222-4222-8222-222222222222', :p1, pg_temp.today())), 'RECORD_NOT_FOUND', '…not even through its own organisation');

select * from finish();
rollback;
