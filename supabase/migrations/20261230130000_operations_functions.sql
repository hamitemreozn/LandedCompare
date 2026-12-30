-- ===========================================================================
-- Phases 16–19 — The functions that write operational documents and stock
--
-- Every body: `begin_business_write` (live membership, restore gate, shared
-- organisation lock) → the document's row lock and version → the product
-- locks, in id order → the write. One fixed order, so two postings can wait
-- for each other but never deadlock.
--
-- Refusals are P0001 with a machine-readable `detail`:
--   STATE_CONFLICT          the document is not in a state that allows this
--   DOCUMENT_IN_USE         something later depends on it
--   NEGATIVE_STOCK          physical stock would fall below zero — confirmable
--   RESERVED_STOCK          stock promised to someone else would be used — confirmable
--   RESERVATION_EXCEEDED    more leaves on a reservation than is left of it — confirmable
--   OVER_SHIPMENT           an order's goods are already on another shipment — confirmable
--   INSUFFICIENT_AVAILABLE  a reservation would promise stock that is not free (I4)
--   DISCREPANCY_REASON      more was received than shipped, without a reason
--   OPENING_EXISTS          the product already has an opening balance
--   ALREADY_REVERSED        a second reversal (I10)
--   RESERVATION_INACTIVE    the shipment draws on a reservation that was closed
--   RETURN_EXCEEDS_DISPATCH more would come back than went out
--   STOCK_UNIT_LOCKED       (from products) the unit is already counted in (I11)
--
-- A confirmable refusal is repeated with its own code in `p_confirmed`, and
-- its hint names every product concerned. Saying yes to one never says yes to
-- another: that is why it is a list of codes and not a flag.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Building blocks
-- ---------------------------------------------------------------------------

create function app_private.ask(p_code text, p_products text, p_confirmed text[])
returns void language plpgsql set search_path = '' as $$
begin
  if p_products is not null and not (p_code = any (coalesce(p_confirmed, '{}'))) then perform app_private.refuse(p_code, p_products); end if;
end $$;

-- Locks one document and proves the caller saw its latest version.
create function app_private.lock_document(p_table text, p_id uuid, p_organization_id uuid, p_expected_version integer)
returns void language plpgsql set search_path = '' as $$
declare v_version integer;
begin
  execute format('select version from app_data.%I where id = $1 and organization_id = $2 for update', p_table)
    into v_version using p_id, p_organization_id;
  if v_version is null then perform app_private.refuse('RECORD_NOT_FOUND', p_table); end if;
  if v_version is distinct from p_expected_version then perform app_private.refuse('STALE_WRITE', p_table); end if;
end $$;

-- PO-2026-0007. The counter row is the lock; a rolled-back document returns
-- its number, so the sequence has no gaps.
create function app_private.next_code(p_organization_id uuid, p_prefix text)
returns text language plpgsql set search_path = '' as $$
declare
  v_year text := pg_catalog.to_char(now() at time zone 'utc', 'YYYY');
  v_next bigint;
begin
  insert into app_data.counters as c (organization_id, key, next_value) values (p_organization_id, p_prefix || '-' || v_year, 2)
  on conflict (organization_id, key) do update set next_value = c.next_value + 1
  returning c.next_value - 1 into v_next;
  return p_prefix || '-' || v_year || '-' || pg_catalog.lpad(v_next::text, greatest(4, length(v_next::text)), '0');
end $$;

-- A date something happened on. Tomorrow is allowed only as far as "today"
-- somewhere on Earth: the server does not know the user's time zone.
create function app_private.past_date(p_value text, p_name text)
returns date language plpgsql set search_path = '' as $$
declare v date := app_private.business_date(p_value, p_name);
begin
  if v is null or v > ((now() at time zone 'utc') + interval '14 hours')::date then
    perform app_private.refuse('RECORD_INVALID', p_name);
  end if;
  return v;
end $$;

create function app_private.free_text(p_value text, p_max integer, p_name text)
returns text language plpgsql set search_path = '' as $$
begin
  if length(btrim(p_value)) > p_max then perform app_private.refuse('RECORD_INVALID', p_name); end if;
  return nullif(btrim(p_value), '');
end $$;

-- The lock every stock decision is made behind (I4). Returns the stock unit.
-- NO KEY UPDATE, so it excludes other postings and product edits but not a
-- document merely referring to the product — which could otherwise deadlock.
create function app_private.lock_product(p_organization_id uuid, p_product_id uuid)
returns text language plpgsql set search_path = '' as $$
declare v_unit text;
begin
  select stock_unit into v_unit from app_data.products where id = p_product_id and organization_id = p_organization_id for no key update;
  if v_unit is null then perform app_private.refuse('RECORD_NOT_FOUND', 'product'); end if;
  return v_unit;
end $$;

create function app_private.physical_stock(p_organization_id uuid, p_product_id uuid)
returns numeric language sql stable set search_path = '' as $$
  select coalesce(sum(case direction when 'IN' then quantity else -quantity end), 0)
  from app_data.inventory_movements where product_id = p_product_id and organization_id = p_organization_id;
$$;

create function app_private.dispatched_for(p_reservation_id uuid)
returns numeric language sql stable set search_path = '' as $$
  select coalesce(sum(case m.direction when 'OUT' then m.quantity else -m.quantity end), 0)
  from app_data.outbound_shipment_lines l
  join app_data.inventory_movements m on m.outbound_shipment_line_id = l.id and m.type = 'CUSTOMER_DISPATCH'
  where l.reservation_id = p_reservation_id;
$$;

-- With a shipment given: what would still be promised once it has left.
create function app_private.reserved_stock(p_organization_id uuid, p_product_id uuid, p_leaving_shipment uuid default null)
returns numeric language sql stable set search_path = '' as $$
  select coalesce(sum(greatest(0, r.quantity - app_private.dispatched_for(r.id)
    - coalesce((select sum(l.quantity) from app_data.outbound_shipment_lines l where l.outbound_shipment_id = p_leaving_shipment and l.reservation_id = r.id), 0))), 0)
  from app_data.inventory_reservations r
  where r.product_id = p_product_id and r.organization_id = p_organization_id and r.status = 'ACTIVE';
$$;

create function app_private.received_on_line(p_shipment_line_id uuid)
returns numeric language sql stable set search_path = '' as $$
  select coalesce(sum(case m.direction when 'IN' then m.quantity else -m.quantity end), 0)
  from app_data.warehouse_receipt_lines l
  join app_data.inventory_movements m on m.warehouse_receipt_line_id = l.id and m.type = 'PURCHASE_RECEIPT'
  where l.inbound_shipment_line_id = p_shipment_line_id;
$$;

-- How much of an order line needs no further shipment. The same figure the
-- `purchase_orders` view reports as covered.
create function app_private.covered_on_order_line(p_order_line_id uuid)
returns numeric language sql stable set search_path = '' as $$
  select coalesce(sum(case h.status when 'CLOSED' then app_private.received_on_line(l.id)
    else greatest(app_private.received_on_line(l.id), l.shipped_quantity * coalesce(l.units_per_shipped_unit, 1)) end), 0)
  from app_data.inbound_shipment_lines l join app_data.inbound_shipments h on h.id = l.inbound_shipment_id
  where l.purchase_order_line_id = p_order_line_id and h.status <> 'CANCELLED';
$$;

-- The one INSERT into the ledger (I7). The product must already be locked.
create function app_private.write_movement(
  p_id uuid, p_organization_id uuid, p_product_id uuid, p_type text, p_direction text, p_quantity numeric, p_occurred_on date,
  p_source_kind text, p_reason text, p_receipt_line uuid, p_outbound_line uuid, p_reversal_of uuid, p_note text, p_confirmed text[], p_reserved_confirmed boolean default false
)
returns void language plpgsql set search_path = '' as $$
declare v_negative boolean;
begin
  v_negative := p_direction = 'OUT' and app_private.physical_stock(p_organization_id, p_product_id) - p_quantity < 0;
  if v_negative then perform app_private.ask('NEGATIVE_STOCK', (select sku from app_data.products where id = p_product_id), p_confirmed); end if;
  insert into app_data.inventory_movements (
    id, organization_id, product_id, type, direction, quantity, unit, occurred_on, posted_by, source_kind, reason,
    warehouse_receipt_line_id, outbound_shipment_line_id, reversal_of_movement_id, negative_confirmed, reserved_confirmed, note
  )
  select p_id, p_organization_id, p_product_id, p_type, p_direction, p_quantity, p.stock_unit, p_occurred_on, (select auth.uid()), p_source_kind, p_reason,
    p_receipt_line, p_outbound_line, p_reversal_of, v_negative, p_reserved_confirmed, p_note
  from app_data.products p where p.id = p_product_id;
end $$;

-- The mirror of one movement: same product, type and quantity, other direction (I10).
create function app_private.write_reversal(p_id uuid, p_movement app_data.inventory_movements, p_occurred_on date, p_receipt_line uuid, p_note text, p_confirmed text[])
returns void language plpgsql set search_path = '' as $$
begin
  if p_movement.reversal_of_movement_id is not null then perform app_private.refuse('STATE_CONFLICT', 'a reversal is not reversed'); end if;
  if exists (select 1 from app_data.inventory_movements where reversal_of_movement_id = p_movement.id) then
    perform app_private.refuse('ALREADY_REVERSED', 'movement');
  end if;
  perform app_private.write_movement(p_id, p_movement.organization_id, p_movement.product_id, p_movement.type,
    case p_movement.direction when 'IN' then 'OUT' else 'IN' end, p_movement.quantity, greatest(p_occurred_on, p_movement.occurred_on), p_movement.source_kind, p_movement.reason,
    p_receipt_line, p_movement.outbound_shipment_line_id, p_movement.id, p_note, p_confirmed);
end $$;

do $$
declare v_fn text;
begin
  foreach v_fn in array array[
    'ask(text,text,text[])', 'covered_on_order_line(uuid)', 'lock_document(text,uuid,uuid,integer)', 'next_code(uuid,text)', 'past_date(text,text)', 'free_text(text,integer,text)', 'lock_product(uuid,uuid)',
    'physical_stock(uuid,uuid)', 'dispatched_for(uuid)', 'reserved_stock(uuid,uuid,uuid)', 'received_on_line(uuid)',
    'write_movement(uuid,uuid,uuid,text,text,numeric,date,text,text,uuid,uuid,uuid,text,text[],boolean)',
    'write_reversal(uuid,app_data.inventory_movements,date,uuid,text,text[])'
  ] loop
    execute 'revoke execute on function app_private.' || v_fn || ' from public, anon, authenticated, service_role';
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Phase 16 — manual stock movements
-- ---------------------------------------------------------------------------
create function app_private.post_stock_movement(
  p_id uuid, p_organization_id uuid, p_product_id uuid, p_type text, p_quantity text, p_occurred_on text, p_reason text,
  p_outbound_shipment_line_id uuid, p_note text, p_confirmed text[]
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_quantity numeric := app_private.exact_decimal(p_quantity, 'quantity', false);
  v_date date := app_private.past_date(p_occurred_on, 'occurredOn');
  v_note text := app_private.free_text(p_note, 4000, 'note');
  v_line app_data.outbound_shipment_lines;
  v_left numeric;
  v_reserved boolean := false;
begin
  perform app_private.begin_business_write(p_organization_id);
  if v_quantity is null then perform app_private.refuse('RECORD_INVALID', 'quantity'); end if;
  -- The other two types belong to their documents.
  if p_type is null or p_type not in ('OPENING_BALANCE','CUSTOMER_RETURN','SUPPLIER_RETURN','POSITIVE_ADJUSTMENT','NEGATIVE_ADJUSTMENT') then
    perform app_private.refuse('RECORD_INVALID', 'type');
  end if;
  perform app_private.lock_product(p_organization_id, p_product_id);
  -- The same posting again: its answer was lost on the way, not its effect.
  if exists (select 1 from app_data.inventory_movements where id = p_id and organization_id = p_organization_id and product_id = p_product_id and type = p_type
      and quantity = v_quantity and occurred_on = v_date and reason is not distinct from nullif(p_reason, '') and note is not distinct from v_note
      and outbound_shipment_line_id is not distinct from p_outbound_shipment_line_id and reversal_of_movement_id is null) then return; end if;

  if p_type = 'OPENING_BALANCE' and exists (
    select 1 from app_data.inventory_movements m where m.product_id = p_product_id and m.type = 'OPENING_BALANCE' and m.reversal_of_movement_id is null
      and not exists (select 1 from app_data.inventory_movements r where r.reversal_of_movement_id = m.id)
  ) then perform app_private.refuse('OPENING_EXISTS', 'product'); end if;

  if p_outbound_shipment_line_id is not null then
    select l.* into v_line from app_data.outbound_shipment_lines l join app_data.outbound_shipments h on h.id = l.outbound_shipment_id
    where l.id = p_outbound_shipment_line_id and l.organization_id = p_organization_id and l.product_id = p_product_id
      and h.status in ('DISPATCHED','DELIVERED') and h.dispatch_reversed_at is null;
    if p_type <> 'CUSTOMER_RETURN' or v_line.id is null then perform app_private.refuse('RECORD_INVALID', 'outboundShipmentLineId'); end if;
    -- No more comes back than went out.
    if v_quantity + (select coalesce(sum(case direction when 'IN' then quantity else -quantity end), 0) from app_data.inventory_movements
        where outbound_shipment_line_id = v_line.id and type = 'CUSTOMER_RETURN') > v_line.quantity then
      perform app_private.refuse('RETURN_EXCEEDS_DISPATCH', 'quantity');
    end if;
  end if;

  -- Sending goods back is a choice, so it asks like a dispatch does. A loss
  -- found on the shelf is a fact, and only its going below zero is asked about.
  if p_type = 'SUPPLIER_RETURN' then
    v_left := app_private.physical_stock(p_organization_id, p_product_id) - v_quantity;
    v_reserved := v_left >= 0 and v_left < app_private.reserved_stock(p_organization_id, p_product_id);
    if v_reserved then perform app_private.ask('RESERVED_STOCK', (select sku from app_data.products where id = p_product_id), p_confirmed); end if;
  end if;

  perform app_private.write_movement(p_id, p_organization_id, p_product_id, p_type,
    case when p_type in ('SUPPLIER_RETURN','NEGATIVE_ADJUSTMENT') then 'OUT' else 'IN' end, v_quantity,
    v_date, case p_type when 'OPENING_BALANCE' then 'OPENING' else 'MANUAL' end,
    nullif(p_reason, ''), null, p_outbound_shipment_line_id, null, v_note, p_confirmed, v_reserved);
end $$;

-- Posts the difference between what was counted and what the ledger says. The
-- caller states the balance it compared against: if stock moved meanwhile,
-- the difference on its screen is no longer the difference.
create function app_private.record_stock_count(
  p_id uuid, p_organization_id uuid, p_product_id uuid, p_counted text, p_expected_physical text, p_occurred_on text, p_note text
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_counted numeric := app_private.exact_decimal(p_counted, 'counted', true);
  v_physical numeric;
begin
  perform app_private.begin_business_write(p_organization_id);
  if v_counted is null or p_expected_physical is null or p_expected_physical !~ '^-?[0-9]+(\.[0-9]+)?$' then perform app_private.refuse('RECORD_INVALID', 'counted'); end if;
  perform app_private.lock_product(p_organization_id, p_product_id);
  v_physical := app_private.physical_stock(p_organization_id, p_product_id);
  if v_physical <> p_expected_physical::numeric then perform app_private.refuse('STALE_WRITE', 'physical'); end if;
  if v_counted <> v_physical then
    perform app_private.write_movement(p_id, p_organization_id, p_product_id,
      case when v_counted > v_physical then 'POSITIVE_ADJUSTMENT' else 'NEGATIVE_ADJUSTMENT' end, case when v_counted > v_physical then 'IN' else 'OUT' end,
      abs(v_counted - v_physical), app_private.past_date(p_occurred_on, 'occurredOn'), 'MANUAL', 'STOCK_COUNT', null, null, null,
      app_private.free_text(p_note, 4000, 'note'), null);
  end if;
end $$;

create function app_private.reverse_stock_movement(p_id uuid, p_organization_id uuid, p_movement_id uuid, p_note text, p_confirmed text[])
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_movement app_data.inventory_movements;
begin
  perform app_private.begin_business_write(p_organization_id);
  select * into v_movement from app_data.inventory_movements where id = p_movement_id and organization_id = p_organization_id;
  if v_movement.id is null then perform app_private.refuse('RECORD_NOT_FOUND', 'movement'); end if;
  -- A receipt or a dispatch is undone as a document, or its document would lie.
  if v_movement.source_kind not in ('MANUAL','OPENING') then perform app_private.refuse('STATE_CONFLICT', 'the movement belongs to a document'); end if;
  perform app_private.lock_product(p_organization_id, v_movement.product_id);
  perform app_private.write_reversal(p_id, v_movement, (now() at time zone 'utc')::date, null, app_private.free_text(p_note, 4000, 'note'), p_confirmed);
  return v_movement.product_id;
end $$;

-- ---------------------------------------------------------------------------
-- Phase 17 — purchase orders
-- ---------------------------------------------------------------------------
create function app_private.write_purchase_order_lines(p_id uuid, p_organization_id uuid, p_currency text, p_lines jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  v_line jsonb;
  v_position integer := 0;
begin
  delete from app_data.purchase_order_lines where purchase_order_id = p_id and organization_id = p_organization_id;
  for v_line in select * from app_private.doc_items(p_lines, 500, 'lines') loop
    v_position := v_position + 1;
    perform app_private.doc_keys(v_line, array['id','productId','description','orderedQuantity','orderedUnit','unitsPerOrderedUnit','unitPrice',
      'sourceQuoteItemId','sourceRequirementId','note'], 'line');
    insert into app_data.purchase_order_lines (
      id, organization_id, purchase_order_id, position, product_id, description, ordered_quantity, ordered_unit, units_per_ordered_unit,
      unit_price_amount, unit_price_currency, source_quote_item_id, source_requirement_id, note
    ) values (
      app_private.doc_uuid(v_line, 'id', true), p_organization_id, p_id, v_position, app_private.doc_uuid(v_line, 'productId', true),
      app_private.doc_text(v_line, 'description', true, 300), app_private.doc_decimal(v_line, 'orderedQuantity', true, false),
      app_private.doc_text(v_line, 'orderedUnit', true, 100), app_private.doc_decimal(v_line, 'unitsPerOrderedUnit', false, false),
      app_private.doc_decimal(v_line, 'unitPrice', true, true), p_currency,
      app_private.doc_uuid(v_line, 'sourceQuoteItemId', false), app_private.doc_uuid(v_line, 'sourceRequirementId', false),
      app_private.doc_text(v_line, 'note', false, 4000)
    );
  end loop;
  if exists (select 1 from app_data.purchase_order_lines l join app_data.products p on p.id = l.product_id
      where l.purchase_order_id = p_id and not app_private.unit_factor_valid(l.ordered_unit, l.units_per_ordered_unit, p.stock_unit)) then
    perform app_private.refuse('RECORD_INVALID', 'unitsPerOrderedUnit');
  end if;
end $$;
revoke execute on function app_private.write_purchase_order_lines(uuid, uuid, text, jsonb) from public, anon, authenticated, service_role;

create function app_private.create_purchase_order(
  p_id uuid, p_organization_id uuid, p_supplier_id uuid, p_currency text, p_expected_date text, p_incoterm text, p_payment_terms text,
  p_reference text, p_note text, p_lines jsonb, p_analysis_ref jsonb
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.begin_business_write(p_organization_id);
  if p_analysis_ref is not null then
    perform app_private.doc_keys(p_analysis_ref, array['projectId','projectName','quoteId','baseCurrency','exchangeRates','settledLandedTotal',
      'comparedSupplierCount','decidedAt','engineNote'], 'analysisRef');
    perform app_private.doc_text(p_analysis_ref, 'projectName', true, 300);
    perform app_private.doc_decimal(p_analysis_ref, 'settledLandedTotal', true, true);
    perform app_private.currency_code(app_private.doc_text(p_analysis_ref, 'baseCurrency', true, 3), 'baseCurrency');
    if not exists (select 1 from app_data.projects where id = app_private.doc_uuid(p_analysis_ref, 'projectId', true) and organization_id = p_organization_id)
       or octet_length(p_analysis_ref::text) > 20000 then
      perform app_private.refuse('RECORD_INVALID', 'analysisRef');
    end if;
  end if;
  insert into app_data.purchase_orders (id, organization_id, supplier_id, currency, expected_date, incoterm, payment_terms, reference, note, analysis_ref)
  values (p_id, p_organization_id, p_supplier_id, app_private.currency_code(p_currency, 'currency'), app_private.business_date(p_expected_date, 'expectedDate'),
    app_private.free_text(p_incoterm, 300, 'incoterm'), app_private.free_text(p_payment_terms, 300, 'paymentTerms'),
    app_private.free_text(p_reference, 300, 'reference'), app_private.free_text(p_note, 4000, 'note'), p_analysis_ref);
  perform app_private.write_purchase_order_lines(p_id, p_organization_id, p_currency, p_lines);
end $$;

-- While DRAFT, everything. Afterwards `p_lines` must be null and only what is
-- not commercial may change (I17).
create function app_private.update_purchase_order(
  p_id uuid, p_organization_id uuid, p_expected_version integer, p_supplier_id uuid, p_currency text, p_expected_date text, p_incoterm text,
  p_payment_terms text, p_reference text, p_note text, p_lines jsonb
)
returns void language plpgsql security definer set search_path = '' as $$
declare v_order app_data.purchase_orders;
begin
  perform app_private.begin_business_write(p_organization_id);
  perform app_private.lock_document('purchase_orders', p_id, p_organization_id, p_expected_version);
  select * into v_order from app_data.purchase_orders where id = p_id;
  if v_order.status = 'DRAFT' then
    -- Lines first out: their currency is part of the key they hang on.
    delete from app_data.purchase_order_lines where purchase_order_id = p_id and organization_id = p_organization_id;
    update app_data.purchase_orders set supplier_id = p_supplier_id, currency = app_private.currency_code(p_currency, 'currency'),
      expected_date = app_private.business_date(p_expected_date, 'expectedDate'), incoterm = app_private.free_text(p_incoterm, 300, 'incoterm'),
      payment_terms = app_private.free_text(p_payment_terms, 300, 'paymentTerms'), reference = app_private.free_text(p_reference, 300, 'reference'),
      note = app_private.free_text(p_note, 4000, 'note')
    where id = p_id;
    perform app_private.write_purchase_order_lines(p_id, p_organization_id, p_currency, p_lines);
  elsif v_order.status = 'CANCELLED' or p_lines is not null or p_supplier_id is distinct from v_order.supplier_id or p_currency is distinct from v_order.currency
     or app_private.free_text(p_incoterm, 300, 'incoterm') is distinct from v_order.incoterm
     or app_private.free_text(p_payment_terms, 300, 'paymentTerms') is distinct from v_order.payment_terms then
    perform app_private.refuse('STATE_CONFLICT', 'the order is placed; its commercial fields are frozen');
  else
    update app_data.purchase_orders set expected_date = app_private.business_date(p_expected_date, 'expectedDate'),
      reference = app_private.free_text(p_reference, 300, 'reference'), note = app_private.free_text(p_note, 4000, 'note')
    where id = p_id;
  end if;
end $$;

create function app_private.set_purchase_order_status(p_id uuid, p_organization_id uuid, p_expected_version integer, p_status text, p_date text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_from text;
begin
  perform app_private.begin_business_write(p_organization_id);
  perform app_private.lock_document('purchase_orders', p_id, p_organization_id, p_expected_version);
  select status into v_from from app_data.purchase_orders where id = p_id;

  if v_from = 'DRAFT' and p_status = 'ORDERED' then
    if not exists (select 1 from app_data.purchase_order_lines where purchase_order_id = p_id) then perform app_private.refuse('RECORD_INVALID', 'lines'); end if;
    update app_data.purchase_orders set status = 'ORDERED', code = app_private.next_code(p_organization_id, 'PO'), ordered_at = now(),
      order_date = app_private.past_date(p_date, 'orderDate') where id = p_id;
  elsif v_from = 'ORDERED' and p_status = 'CLOSED' then
    update app_data.purchase_orders set status = 'CLOSED', closed_at = now() where id = p_id;
  elsif v_from = 'CLOSED' and p_status = 'ORDERED' then
    update app_data.purchase_orders set status = 'ORDERED', closed_at = null where id = p_id;
  elsif v_from in ('DRAFT','ORDERED') and p_status = 'CANCELLED' then
    -- I12: nothing received, and nothing still on its way.
    if exists (
      select 1 from app_data.inbound_shipment_lines sl join app_data.inbound_shipments h on h.id = sl.inbound_shipment_id
      join app_data.purchase_order_lines pl on pl.id = sl.purchase_order_line_id
      where pl.purchase_order_id = p_id and h.status <> 'CANCELLED'
    ) then perform app_private.refuse('DOCUMENT_IN_USE', 'the order has shipments'); end if;
    update app_data.purchase_orders set status = 'CANCELLED', cancelled_at = now() where id = p_id;
  else
    perform app_private.refuse('STATE_CONFLICT', coalesce(v_from, '?') || ' to ' || coalesce(p_status, '?'));
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Phase 18 — inbound shipments and warehouse receipts
-- ---------------------------------------------------------------------------
create function app_private.write_inbound_lines(p_id uuid, p_organization_id uuid, p_supplier_id uuid, p_lines jsonb, p_confirmed text[])
returns void language plpgsql set search_path = '' as $$
declare
  v_line jsonb;
  v_position integer := 0;
  v_order_line app_data.purchase_order_lines;
  v_order app_data.purchase_orders;
  v_order_id uuid;
  v_before jsonb;
begin
  select coalesce(jsonb_object_agg(purchase_order_line_id, shipped_quantity * coalesce(units_per_shipped_unit, 1)), '{}') into v_before
    from app_data.inbound_shipment_lines where inbound_shipment_id = p_id and organization_id = p_organization_id;
  delete from app_data.inbound_shipment_lines where inbound_shipment_id = p_id and organization_id = p_organization_id;
  for v_line in select * from app_private.doc_items(p_lines, 500, 'lines') loop
    v_position := v_position + 1;
    perform app_private.doc_keys(v_line, array['id','purchaseOrderLineId','shippedQuantity','shippedUnit','unitsPerShippedUnit','note'], 'line');
    select * into v_order_line from app_data.purchase_order_lines
      where id = app_private.doc_uuid(v_line, 'purchaseOrderLineId', true) and organization_id = p_organization_id;
    -- The order cannot be cancelled between this check and commit, and two
    -- people shipping it at once are counted one after the other.
    select * into v_order from app_data.purchase_orders where id = v_order_line.purchase_order_id for no key update;
    if v_order.id is null or v_order.status not in ('ORDERED','CLOSED') or v_order.supplier_id <> p_supplier_id then
      perform app_private.refuse('RECORD_INVALID', 'purchaseOrderLineId');
    end if;
    -- I15, the pilot's rule. Removing this check is all consolidation needs.
    if v_order_id is not null and v_order_id <> v_order.id then perform app_private.refuse('RECORD_INVALID', 'one shipment, one purchase order'); end if;
    v_order_id := v_order.id;
    insert into app_data.inbound_shipment_lines (
      id, organization_id, inbound_shipment_id, position, purchase_order_line_id, product_id, shipped_quantity, shipped_unit, units_per_shipped_unit, note
    ) values (
      app_private.doc_uuid(v_line, 'id', true), p_organization_id, p_id, v_position, v_order_line.id, v_order_line.product_id,
      app_private.doc_decimal(v_line, 'shippedQuantity', true, false), app_private.doc_text(v_line, 'shippedUnit', true, 100),
      app_private.doc_decimal(v_line, 'unitsPerShippedUnit', false, false), app_private.doc_text(v_line, 'note', false, 4000)
    );
  end loop;
  if v_position = 0 then perform app_private.refuse('RECORD_INVALID', 'lines'); end if;
  if exists (select 1 from app_data.inbound_shipment_lines l join app_data.products p on p.id = l.product_id
      where l.inbound_shipment_id = p_id and not app_private.unit_factor_valid(l.shipped_unit, l.units_per_shipped_unit, p.stock_unit)) then
    perform app_private.refuse('RECORD_INVALID', 'unitsPerShippedUnit');
  end if;
  -- Asked when this edit is what goes past the order, not on every later save.
  perform app_private.ask('OVER_SHIPMENT', (
    select string_agg(p.sku, ', ' order by p.sku)
    from app_data.inbound_shipment_lines l
    join app_data.purchase_order_lines o on o.id = l.purchase_order_line_id
    join app_data.products p on p.id = l.product_id
    where l.inbound_shipment_id = p_id
      and l.shipped_quantity * coalesce(l.units_per_shipped_unit, 1) > coalesce((v_before ->> l.purchase_order_line_id::text)::numeric, 0)
      and app_private.covered_on_order_line(o.id) > o.ordered_quantity * coalesce(o.units_per_ordered_unit, 1)
  ), p_confirmed);
end $$;
revoke execute on function app_private.write_inbound_lines(uuid, uuid, uuid, jsonb, text[]) from public, anon, authenticated, service_role;

create function app_private.create_inbound_shipment(
  p_id uuid, p_organization_id uuid, p_supplier_id uuid, p_reference text, p_carrier text, p_tracking_ref text, p_transport_mode text,
  p_departure_date text, p_eta text, p_note text, p_lines jsonb, p_confirmed text[]
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.begin_business_write(p_organization_id);
  insert into app_data.inbound_shipments (id, organization_id, code, supplier_id, reference, carrier, tracking_ref, transport_mode, departure_date, eta, note)
  values (p_id, p_organization_id, app_private.next_code(p_organization_id, 'SHP'), p_supplier_id, app_private.free_text(p_reference, 300, 'reference'),
    app_private.free_text(p_carrier, 300, 'carrier'), app_private.free_text(p_tracking_ref, 300, 'trackingRef'), nullif(p_transport_mode, ''),
    app_private.business_date(p_departure_date, 'departureDate'), app_private.business_date(p_eta, 'eta'), app_private.free_text(p_note, 4000, 'note'));
  perform app_private.write_inbound_lines(p_id, p_organization_id, p_supplier_id, p_lines, p_confirmed);
end $$;

-- `p_lines` null keeps the lines. They are editable until the first receipt.
create function app_private.update_inbound_shipment(
  p_id uuid, p_organization_id uuid, p_expected_version integer, p_reference text, p_carrier text, p_tracking_ref text, p_transport_mode text,
  p_departure_date text, p_eta text, p_customs_cleared_on text, p_actual_arrival_date text, p_note text, p_lines jsonb, p_confirmed text[]
)
returns void language plpgsql security definer set search_path = '' as $$
declare v_shipment app_data.inbound_shipments;
begin
  perform app_private.begin_business_write(p_organization_id);
  perform app_private.lock_document('inbound_shipments', p_id, p_organization_id, p_expected_version);
  select * into v_shipment from app_data.inbound_shipments where id = p_id;
  if v_shipment.status = 'CANCELLED' then perform app_private.refuse('STATE_CONFLICT', 'shipment'); end if;
  if p_lines is not null then
    if exists (select 1 from app_data.warehouse_receipts where inbound_shipment_id = p_id) then perform app_private.refuse('DOCUMENT_IN_USE', 'the shipment has receipts'); end if;
    perform app_private.write_inbound_lines(p_id, p_organization_id, v_shipment.supplier_id, p_lines, p_confirmed);
  end if;
  update app_data.inbound_shipments set reference = app_private.free_text(p_reference, 300, 'reference'), carrier = app_private.free_text(p_carrier, 300, 'carrier'),
    tracking_ref = app_private.free_text(p_tracking_ref, 300, 'trackingRef'), transport_mode = nullif(p_transport_mode, ''),
    departure_date = app_private.business_date(p_departure_date, 'departureDate'), eta = app_private.business_date(p_eta, 'eta'),
    customs_cleared_on = app_private.business_date(p_customs_cleared_on, 'customsClearedOn'),
    actual_arrival_date = app_private.business_date(p_actual_arrival_date, 'actualArrivalDate'), note = app_private.free_text(p_note, 4000, 'note')
  where id = p_id;
end $$;

create function app_private.set_inbound_shipment_status(p_id uuid, p_organization_id uuid, p_expected_version integer, p_status text, p_date text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_order constant text[] := array['PLANNED','IN_TRANSIT','IN_CUSTOMS','ARRIVED','CLOSED'];
  v_from text;
  v_received boolean;
  v_date date := app_private.business_date(p_date, 'date');
begin
  perform app_private.begin_business_write(p_organization_id);
  perform app_private.lock_document('inbound_shipments', p_id, p_organization_id, p_expected_version);
  select status into v_from from app_data.inbound_shipments where id = p_id;
  select coalesce(bool_or(app_private.received_on_line(l.id) > 0), false) into v_received from app_data.inbound_shipment_lines l where l.inbound_shipment_id = p_id;

  if p_status = 'CANCELLED' and v_from not in ('CANCELLED','CLOSED') then
    if v_received then perform app_private.refuse('DOCUMENT_IN_USE', 'goods were received'); end if;
  elsif v_from = 'CANCELLED' or array_position(v_order, p_status) is null or p_status = v_from then
    perform app_private.refuse('STATE_CONFLICT', v_from || ' to ' || coalesce(p_status, '?'));
  elsif array_position(v_order, p_status) < array_position(v_order, v_from) and v_received and not (v_from = 'CLOSED' and p_status = 'ARRIVED') then
    -- Backwards only while nothing was received. Reopening is the exception.
    perform app_private.refuse('DOCUMENT_IN_USE', 'goods were received');
  end if;
  -- A state's date is recorded with it when one is given, and never erased.
  update app_data.inbound_shipments set status = p_status,
    departure_date = case when p_status = 'IN_TRANSIT' then coalesce(v_date, departure_date) else departure_date end,
    customs_cleared_on = case when p_status = 'ARRIVED' and v_from = 'IN_CUSTOMS' then coalesce(customs_cleared_on, v_date) else customs_cleared_on end,
    -- Reopening is not a second arrival.
    actual_arrival_date = case when p_status <> 'ARRIVED' then actual_arrival_date when v_from = 'CLOSED' then coalesce(actual_arrival_date, v_date) else coalesce(v_date, actual_arrival_date) end
  where id = p_id;
end $$;

create function app_private.post_warehouse_receipt(
  p_id uuid, p_organization_id uuid, p_inbound_shipment_id uuid, p_expected_version integer, p_receipt_date text, p_note text, p_lines jsonb
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_date date := app_private.past_date(p_receipt_date, 'receiptDate');
  v_status text;
  v_line jsonb;
  v_position integer := 0;
  v_shipped app_data.inbound_shipment_lines;
  v_line_id uuid;
  v_quantity numeric;
  v_factor numeric;
  v_reason text;
begin
  perform app_private.begin_business_write(p_organization_id);
  perform app_private.lock_document('inbound_shipments', p_inbound_shipment_id, p_organization_id, p_expected_version);
  select status into v_status from app_data.inbound_shipments where id = p_inbound_shipment_id;
  if v_status in ('CLOSED','CANCELLED') then perform app_private.refuse('STATE_CONFLICT', 'the shipment is finished'); end if;

  -- Every product, in one order, before any of them is written.
  perform app_private.lock_product(p_organization_id, x.product_id)
  from (select distinct product_id from app_data.inbound_shipment_lines where inbound_shipment_id = p_inbound_shipment_id order by product_id) x;

  insert into app_data.warehouse_receipts (id, organization_id, code, inbound_shipment_id, receipt_date, posted_by, note)
  values (p_id, p_organization_id, app_private.next_code(p_organization_id, 'RCP'), p_inbound_shipment_id, v_date, (select auth.uid()), app_private.free_text(p_note, 4000, 'note'));

  for v_line in select * from app_private.doc_items(p_lines, 500, 'lines') loop
    v_position := v_position + 1;
    perform app_private.doc_keys(v_line, array['id','inboundShipmentLineId','receivedQuantity','receivedUnit','unitsPerReceivedUnit','discrepancyReason','note'], 'line');
    select * into v_shipped from app_data.inbound_shipment_lines
      where id = app_private.doc_uuid(v_line, 'inboundShipmentLineId', true) and inbound_shipment_id = p_inbound_shipment_id;
    if v_shipped.id is null then perform app_private.refuse('RECORD_INVALID', 'inboundShipmentLineId'); end if;
    v_line_id := app_private.doc_uuid(v_line, 'id', true);
    v_quantity := app_private.doc_decimal(v_line, 'receivedQuantity', true, true);
    v_factor := app_private.doc_decimal(v_line, 'unitsPerReceivedUnit', false, false);
    v_reason := app_private.doc_text(v_line, 'discrepancyReason', false, 100);
    if not app_private.unit_factor_valid(app_private.doc_text(v_line, 'receivedUnit', true, 100), v_factor, (select stock_unit from app_data.products where id = v_shipped.product_id)) then
      perform app_private.refuse('RECORD_INVALID', 'unitsPerReceivedUnit');
    end if;
    insert into app_data.warehouse_receipt_lines (
      id, organization_id, receipt_id, inbound_shipment_id, position, inbound_shipment_line_id, product_id, received_quantity, received_unit,
      units_per_received_unit, discrepancy_reason, note
    ) values (
      v_line_id, p_organization_id, p_id, p_inbound_shipment_id, v_position, v_shipped.id, v_shipped.product_id, v_quantity,
      app_private.doc_text(v_line, 'receivedUnit', true, 100), v_factor, v_reason, app_private.doc_text(v_line, 'note', false, 4000)
    );
    if v_quantity > 0 then
      perform app_private.write_movement(gen_random_uuid(), p_organization_id, v_shipped.product_id, 'PURCHASE_RECEIPT', 'IN',
        v_quantity * coalesce(v_factor, 1), v_date, 'WAREHOUSE_RECEIPT', null, v_line_id, null, null, null, null);
      if v_reason is null and app_private.received_on_line(v_shipped.id) > v_shipped.shipped_quantity * coalesce(v_shipped.units_per_shipped_unit, 1) then
        perform app_private.refuse('DISCREPANCY_REASON', 'more was received than shipped');
      end if;
    end if;
  end loop;
  if v_position = 0 then perform app_private.refuse('RECORD_INVALID', 'lines'); end if;

  -- Goods that were counted in have arrived. This also moves the version, so
  -- a colleague receiving the same shipment from an older screen is stopped.
  update app_data.inbound_shipments set status = 'ARRIVED', actual_arrival_date = coalesce(actual_arrival_date, v_date) where id = p_inbound_shipment_id;
end $$;

create function app_private.reverse_warehouse_receipt(p_id uuid, p_organization_id uuid, p_receipt_id uuid, p_expected_version integer, p_note text, p_confirmed text[])
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_receipt app_data.warehouse_receipts;
  v_line record;
  v_line_id uuid;
  v_movement app_data.inventory_movements;
  v_today date := (now() at time zone 'utc')::date;
begin
  perform app_private.begin_business_write(p_organization_id);
  select * into v_receipt from app_data.warehouse_receipts where id = p_receipt_id and organization_id = p_organization_id;
  if v_receipt.id is null then perform app_private.refuse('RECORD_NOT_FOUND', 'receipt'); end if;
  if v_receipt.reverses_receipt_id is not null then perform app_private.refuse('STATE_CONFLICT', 'a reversal is not reversed'); end if;
  perform app_private.lock_document('inbound_shipments', v_receipt.inbound_shipment_id, p_organization_id, p_expected_version);
  if exists (select 1 from app_data.warehouse_receipts where reverses_receipt_id = p_receipt_id) then perform app_private.refuse('ALREADY_REVERSED', 'receipt'); end if;
  perform app_private.lock_product(p_organization_id, x.product_id)
  from (select distinct product_id from app_data.warehouse_receipt_lines where receipt_id = p_receipt_id order by product_id) x;
  perform app_private.ask('NEGATIVE_STOCK', (
    select string_agg(p.sku, ', ' order by p.sku)
    from (select m.product_id, sum(m.quantity) as quantity from app_data.warehouse_receipt_lines l
      join app_data.inventory_movements m on m.warehouse_receipt_line_id = l.id where l.receipt_id = p_receipt_id group by m.product_id) t
    join app_data.products p on p.id = t.product_id
    where app_private.physical_stock(p_organization_id, t.product_id) < t.quantity
  ), p_confirmed);

  insert into app_data.warehouse_receipts (id, organization_id, code, inbound_shipment_id, receipt_date, posted_by, reverses_receipt_id, note)
  values (p_id, p_organization_id, app_private.next_code(p_organization_id, 'RCP'), v_receipt.inbound_shipment_id, v_today, (select auth.uid()), p_receipt_id,
    app_private.free_text(p_note, 4000, 'note'));
  for v_line in select * from app_data.warehouse_receipt_lines where receipt_id = p_receipt_id order by position loop
    v_line_id := gen_random_uuid();
    insert into app_data.warehouse_receipt_lines (
      id, organization_id, receipt_id, inbound_shipment_id, position, inbound_shipment_line_id, product_id, received_quantity, received_unit,
      units_per_received_unit, discrepancy_reason, note
    ) values (v_line_id, p_organization_id, p_id, v_line.inbound_shipment_id, v_line.position, v_line.inbound_shipment_line_id, v_line.product_id,
      v_line.received_quantity, v_line.received_unit, v_line.units_per_received_unit, v_line.discrepancy_reason, v_line.note);
    select * into v_movement from app_data.inventory_movements where warehouse_receipt_line_id = v_line.id and type = 'PURCHASE_RECEIPT';
    if v_movement.id is not null then
      perform app_private.write_reversal(gen_random_uuid(), v_movement, v_today, v_line_id, null, p_confirmed);
    end if;
  end loop;
  -- A finished shipment whose receipt is undone is waiting for goods again.
  update app_data.inbound_shipments set status = 'ARRIVED' where id = v_receipt.inbound_shipment_id;
  return v_receipt.inbound_shipment_id;
end $$;

-- ---------------------------------------------------------------------------
-- Phase 19 — reservations and outbound shipments
-- ---------------------------------------------------------------------------
create function app_private.assert_available(p_organization_id uuid, p_product_id uuid)
returns void language plpgsql set search_path = '' as $$
begin
  if app_private.physical_stock(p_organization_id, p_product_id) - app_private.reserved_stock(p_organization_id, p_product_id) < 0 then
    perform app_private.refuse('INSUFFICIENT_AVAILABLE', 'quantity');
  end if;
end $$;
revoke execute on function app_private.assert_available(uuid, uuid) from public, anon, authenticated, service_role;

create function app_private.create_inventory_reservation(
  p_id uuid, p_organization_id uuid, p_product_id uuid, p_customer_id uuid, p_quantity text, p_reference text, p_expected_dispatch_date text, p_note text
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_quantity numeric := app_private.exact_decimal(p_quantity, 'quantity', false);
begin
  perform app_private.begin_business_write(p_organization_id);
  perform app_private.lock_product(p_organization_id, p_product_id);
  -- The same request again after its answer was lost.
  if exists (select 1 from app_data.inventory_reservations where id = p_id and organization_id = p_organization_id and product_id = p_product_id
      and customer_id = p_customer_id and quantity = v_quantity) then return; end if;
  insert into app_data.inventory_reservations (id, organization_id, product_id, customer_id, quantity, reference, expected_dispatch_date, note)
  values (p_id, p_organization_id, p_product_id, p_customer_id, v_quantity, app_private.free_text(p_reference, 300, 'reference'),
    app_private.business_date(p_expected_dispatch_date, 'expectedDispatchDate'), app_private.free_text(p_note, 4000, 'note'));
  perform app_private.assert_available(p_organization_id, p_product_id);
end $$;

create function app_private.update_inventory_reservation(
  p_id uuid, p_organization_id uuid, p_expected_version integer, p_quantity text, p_reference text, p_expected_dispatch_date text, p_note text
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_reservation app_data.inventory_reservations;
  v_quantity numeric := app_private.exact_decimal(p_quantity, 'quantity', false);
begin
  perform app_private.begin_business_write(p_organization_id);
  perform app_private.lock_document('inventory_reservations', p_id, p_organization_id, p_expected_version);
  select * into v_reservation from app_data.inventory_reservations where id = p_id;
  if v_reservation.status <> 'ACTIVE' then perform app_private.refuse('STATE_CONFLICT', 'reservation'); end if;
  perform app_private.lock_product(p_organization_id, v_reservation.product_id);
  if v_quantity is null or v_quantity < app_private.dispatched_for(p_id) then perform app_private.refuse('RECORD_INVALID', 'quantity'); end if;
  update app_data.inventory_reservations set quantity = v_quantity, reference = app_private.free_text(p_reference, 300, 'reference'),
    expected_dispatch_date = app_private.business_date(p_expected_dispatch_date, 'expectedDispatchDate'), note = app_private.free_text(p_note, 4000, 'note')
  where id = p_id;
  -- Reducing a promise is always allowed, even when stock is already short.
  if v_quantity > v_reservation.quantity then perform app_private.assert_available(p_organization_id, v_reservation.product_id); end if;
end $$;

create function app_private.set_inventory_reservation_status(p_id uuid, p_organization_id uuid, p_expected_version integer, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_from text;
  v_product uuid;
begin
  perform app_private.begin_business_write(p_organization_id);
  perform app_private.lock_document('inventory_reservations', p_id, p_organization_id, p_expected_version);
  select status, product_id into v_from, v_product from app_data.inventory_reservations where id = p_id;
  perform app_private.lock_product(p_organization_id, v_product);
  if v_from <> 'ACTIVE' or p_status is null or p_status not in ('CLOSED','CANCELLED') then perform app_private.refuse('STATE_CONFLICT', 'reservation'); end if;
  if p_status = 'CANCELLED' and app_private.dispatched_for(p_id) > 0 then perform app_private.refuse('DOCUMENT_IN_USE', 'part of it was dispatched'); end if;
  update app_data.inventory_reservations set status = p_status, closed_at = case p_status when 'CLOSED' then now() end,
    cancelled_at = case p_status when 'CANCELLED' then now() end where id = p_id;
end $$;

create function app_private.write_outbound_lines(p_id uuid, p_organization_id uuid, p_customer_id uuid, p_lines jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  v_line jsonb;
  v_position integer := 0;
  v_reservation uuid;
begin
  delete from app_data.outbound_shipment_lines where outbound_shipment_id = p_id and organization_id = p_organization_id;
  for v_line in select * from app_private.doc_items(p_lines, 500, 'lines') loop
    v_position := v_position + 1;
    perform app_private.doc_keys(v_line, array['id','productId','quantity','reservationId','note'], 'line');
    v_reservation := app_private.doc_uuid(v_line, 'reservationId', false);
    if v_reservation is not null and not exists (
      select 1 from app_data.inventory_reservations where id = v_reservation and organization_id = p_organization_id and customer_id = p_customer_id
    ) then perform app_private.refuse('RECORD_INVALID', 'reservationId'); end if;
    insert into app_data.outbound_shipment_lines (id, organization_id, outbound_shipment_id, position, product_id, quantity, reservation_id, note)
    values (app_private.doc_uuid(v_line, 'id', true), p_organization_id, p_id, v_position, app_private.doc_uuid(v_line, 'productId', true),
      app_private.doc_decimal(v_line, 'quantity', true, false), v_reservation, app_private.doc_text(v_line, 'note', false, 4000));
  end loop;
end $$;
revoke execute on function app_private.write_outbound_lines(uuid, uuid, uuid, jsonb) from public, anon, authenticated, service_role;

create function app_private.create_outbound_shipment(
  p_id uuid, p_organization_id uuid, p_customer_id uuid, p_recipient_note text, p_planned_dispatch_date text, p_reference text, p_carrier text, p_note text, p_lines jsonb
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.begin_business_write(p_organization_id);
  insert into app_data.outbound_shipments (id, organization_id, code, customer_id, recipient_note, planned_dispatch_date, reference, carrier, note)
  values (p_id, p_organization_id, app_private.next_code(p_organization_id, 'OUT'), p_customer_id, app_private.free_text(p_recipient_note, 300, 'recipientNote'),
    app_private.business_date(p_planned_dispatch_date, 'plannedDispatchDate'), app_private.free_text(p_reference, 300, 'reference'),
    app_private.free_text(p_carrier, 300, 'carrier'), app_private.free_text(p_note, 4000, 'note'));
  perform app_private.write_outbound_lines(p_id, p_organization_id, p_customer_id, p_lines);
end $$;

-- Lines and recipient are frozen from dispatch: `p_lines` is then null.
create function app_private.update_outbound_shipment(
  p_id uuid, p_organization_id uuid, p_expected_version integer, p_customer_id uuid, p_recipient_note text, p_planned_dispatch_date text,
  p_reference text, p_carrier text, p_note text, p_lines jsonb
)
returns void language plpgsql security definer set search_path = '' as $$
declare v_shipment app_data.outbound_shipments;
begin
  perform app_private.begin_business_write(p_organization_id);
  perform app_private.lock_document('outbound_shipments', p_id, p_organization_id, p_expected_version);
  select * into v_shipment from app_data.outbound_shipments where id = p_id;
  if v_shipment.status = 'DRAFT' then
    update app_data.outbound_shipments set customer_id = p_customer_id, recipient_note = app_private.free_text(p_recipient_note, 300, 'recipientNote'),
      planned_dispatch_date = app_private.business_date(p_planned_dispatch_date, 'plannedDispatchDate') where id = p_id;
    perform app_private.write_outbound_lines(p_id, p_organization_id, p_customer_id, p_lines);
  elsif v_shipment.status = 'CANCELLED' or p_lines is not null or p_customer_id is distinct from v_shipment.customer_id then
    perform app_private.refuse('STATE_CONFLICT', 'the shipment left');
  end if;
  update app_data.outbound_shipments set reference = app_private.free_text(p_reference, 300, 'reference'), carrier = app_private.free_text(p_carrier, 300, 'carrier'),
    note = app_private.free_text(p_note, 4000, 'note') where id = p_id;
end $$;

create function app_private.dispatch_outbound_shipment(p_id uuid, p_organization_id uuid, p_expected_version integer, p_dispatched_on text, p_confirmed text[])
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_date date := app_private.past_date(p_dispatched_on, 'dispatchedOn');
  v_status text;
  v_line app_data.outbound_shipment_lines;
  v_negative text;
  v_reserved text;
  v_reserved_products uuid[];
begin
  perform app_private.begin_business_write(p_organization_id);
  perform app_private.lock_document('outbound_shipments', p_id, p_organization_id, p_expected_version);
  select status into v_status from app_data.outbound_shipments where id = p_id;
  if v_status <> 'DRAFT' then perform app_private.refuse('STATE_CONFLICT', 'shipment'); end if;
  if not exists (select 1 from app_data.outbound_shipment_lines where outbound_shipment_id = p_id) then perform app_private.refuse('RECORD_INVALID', 'lines'); end if;
  perform app_private.lock_product(p_organization_id, x.product_id)
  from (select distinct product_id from app_data.outbound_shipment_lines where outbound_shipment_id = p_id order by product_id) x;

  -- Behind the locks, because a reservation is closed behind them too.
  if exists (select 1 from app_data.outbound_shipment_lines l join app_data.inventory_reservations r on r.id = l.reservation_id
      where l.outbound_shipment_id = p_id and r.status <> 'ACTIVE') then
    perform app_private.refuse('RESERVATION_INACTIVE', 'reservationId');
  end if;

  -- The whole shipment is judged before any of it is written, and each risk is
  -- asked about once, naming every product it concerns. What is left must
  -- still cover what was promised to everyone else.
  select string_agg(x.sku, ', ' order by x.sku) filter (where x.left_over < 0),
    string_agg(x.sku, ', ' order by x.sku) filter (where x.left_over >= 0 and x.left_over < x.reserved),
    array_agg(x.product_id) filter (where x.left_over >= 0 and x.left_over < x.reserved)
  into v_negative, v_reserved, v_reserved_products
  from (
    select p.sku, t.product_id, app_private.physical_stock(p_organization_id, t.product_id) - t.quantity as left_over,
      app_private.reserved_stock(p_organization_id, t.product_id, p_id) as reserved
    from (select product_id, sum(quantity) as quantity from app_data.outbound_shipment_lines where outbound_shipment_id = p_id group by product_id) t
    join app_data.products p on p.id = t.product_id
  ) x;
  perform app_private.ask('NEGATIVE_STOCK', v_negative, p_confirmed);
  perform app_private.ask('RESERVED_STOCK', v_reserved, p_confirmed);
  -- Usually a second shipment prepared for a promise already kept.
  perform app_private.ask('RESERVATION_EXCEEDED', (
    select string_agg(distinct p.sku, ', ')
    from (select reservation_id, product_id, sum(quantity) as quantity from app_data.outbound_shipment_lines
      where outbound_shipment_id = p_id and reservation_id is not null group by reservation_id, product_id) t
    join app_data.inventory_reservations r on r.id = t.reservation_id
    join app_data.products p on p.id = t.product_id
    where t.quantity > greatest(0, r.quantity - app_private.dispatched_for(r.id))
  ), p_confirmed);

  for v_line in select * from app_data.outbound_shipment_lines where outbound_shipment_id = p_id order by product_id, position loop
    perform app_private.write_movement(gen_random_uuid(), p_organization_id, v_line.product_id, 'CUSTOMER_DISPATCH', 'OUT', v_line.quantity, v_date,
      'OUTBOUND_SHIPMENT', null, null, v_line.id, null, null, p_confirmed, coalesce(v_line.product_id = any (v_reserved_products), false));
  end loop;
  update app_data.outbound_shipments set status = 'DISPATCHED', dispatched_at = now(), dispatched_on = v_date where id = p_id;
end $$;

create function app_private.set_outbound_shipment_status(p_id uuid, p_organization_id uuid, p_expected_version integer, p_status text, p_date text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_shipment app_data.outbound_shipments;
begin
  perform app_private.begin_business_write(p_organization_id);
  perform app_private.lock_document('outbound_shipments', p_id, p_organization_id, p_expected_version);
  select * into v_shipment from app_data.outbound_shipments where id = p_id;
  if v_shipment.status = 'DRAFT' and p_status = 'CANCELLED' then
    update app_data.outbound_shipments set status = 'CANCELLED' where id = p_id;
  elsif v_shipment.status = 'DISPATCHED' and p_status = 'DELIVERED' and v_shipment.dispatch_reversed_at is null then
    update app_data.outbound_shipments set status = 'DELIVERED', delivered_date = app_private.past_date(p_date, 'deliveredDate') where id = p_id;
  elsif v_shipment.status = 'DELIVERED' and p_status = 'DISPATCHED' then
    update app_data.outbound_shipments set status = 'DISPATCHED', delivered_date = null where id = p_id;
  else
    perform app_private.refuse('STATE_CONFLICT', v_shipment.status || ' to ' || coalesce(p_status, '?'));
  end if;
end $$;

-- A dispatch recorded in error: every line comes back in the ledger, and any
-- reservation it was drawn against is open again.
create function app_private.reverse_outbound_dispatch(p_id uuid, p_organization_id uuid, p_expected_version integer, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_shipment app_data.outbound_shipments;
  v_movement app_data.inventory_movements;
begin
  perform app_private.begin_business_write(p_organization_id);
  perform app_private.lock_document('outbound_shipments', p_id, p_organization_id, p_expected_version);
  select * into v_shipment from app_data.outbound_shipments where id = p_id;
  if v_shipment.status <> 'DISPATCHED' or v_shipment.dispatch_reversed_at is not null then perform app_private.refuse('STATE_CONFLICT', 'shipment'); end if;
  perform app_private.lock_product(p_organization_id, x.product_id)
  from (select distinct product_id from app_data.outbound_shipment_lines where outbound_shipment_id = p_id order by product_id) x;
  -- Goods already returned would come back twice.
  if exists (select 1 from app_data.outbound_shipment_lines l join app_data.inventory_movements m on m.outbound_shipment_line_id = l.id and m.type = 'CUSTOMER_RETURN'
      where l.outbound_shipment_id = p_id group by l.id having sum(case m.direction when 'IN' then m.quantity else -m.quantity end) > 0) then
    perform app_private.refuse('DOCUMENT_IN_USE', 'goods were returned');
  end if;
  for v_movement in select m.* from app_data.inventory_movements m join app_data.outbound_shipment_lines l on l.id = m.outbound_shipment_line_id
      where l.outbound_shipment_id = p_id and m.type = 'CUSTOMER_DISPATCH' and m.reversal_of_movement_id is null order by m.sequence loop
    perform app_private.write_reversal(gen_random_uuid(), v_movement, (now() at time zone 'utc')::date, null, app_private.free_text(p_note, 4000, 'note'), null);
  end loop;
  update app_data.outbound_shipments set dispatch_reversed_at = now() where id = p_id;
end $$;

-- ---------------------------------------------------------------------------
-- The api surface: INVOKER wrappers, each returning the stored document
-- ---------------------------------------------------------------------------
create function api.post_stock_movement(p_id uuid, p_organization_id uuid, p_product_id uuid, p_type text, p_quantity text, p_occurred_on text, p_reason text,
  p_outbound_shipment_line_id uuid, p_note text, p_confirmed text[])
returns setof api.stock language plpgsql set search_path = '' as $$ begin
  perform app_private.post_stock_movement(p_id, p_organization_id, p_product_id, p_type, p_quantity, p_occurred_on, p_reason, p_outbound_shipment_line_id, p_note, p_confirmed);
  return query select * from api.stock where id = p_product_id;
end $$;
create function api.record_stock_count(p_id uuid, p_organization_id uuid, p_product_id uuid, p_counted text, p_expected_physical text, p_occurred_on text, p_note text)
returns setof api.stock language plpgsql set search_path = '' as $$ begin
  perform app_private.record_stock_count(p_id, p_organization_id, p_product_id, p_counted, p_expected_physical, p_occurred_on, p_note);
  return query select * from api.stock where id = p_product_id;
end $$;
create function api.reverse_stock_movement(p_id uuid, p_organization_id uuid, p_movement_id uuid, p_note text, p_confirmed text[])
returns setof api.stock language plpgsql set search_path = '' as $$
declare v_product uuid;
begin
  v_product := app_private.reverse_stock_movement(p_id, p_organization_id, p_movement_id, p_note, p_confirmed);
  return query select * from api.stock where id = v_product;
end $$;

create function api.create_purchase_order(p_id uuid, p_organization_id uuid, p_supplier_id uuid, p_currency text, p_expected_date text, p_incoterm text, p_payment_terms text,
  p_reference text, p_note text, p_lines jsonb, p_analysis_ref jsonb)
returns setof api.purchase_orders language plpgsql set search_path = '' as $$ begin
  perform app_private.create_purchase_order(p_id, p_organization_id, p_supplier_id, p_currency, p_expected_date, p_incoterm, p_payment_terms, p_reference, p_note, p_lines, p_analysis_ref);
  return query select * from api.purchase_orders where id = p_id;
end $$;
create function api.update_purchase_order(p_id uuid, p_organization_id uuid, p_expected_version integer, p_supplier_id uuid, p_currency text, p_expected_date text, p_incoterm text,
  p_payment_terms text, p_reference text, p_note text, p_lines jsonb)
returns setof api.purchase_orders language plpgsql set search_path = '' as $$ begin
  perform app_private.update_purchase_order(p_id, p_organization_id, p_expected_version, p_supplier_id, p_currency, p_expected_date, p_incoterm, p_payment_terms, p_reference, p_note, p_lines);
  return query select * from api.purchase_orders where id = p_id;
end $$;
create function api.set_purchase_order_status(p_id uuid, p_organization_id uuid, p_expected_version integer, p_status text, p_date text)
returns setof api.purchase_orders language plpgsql set search_path = '' as $$ begin
  perform app_private.set_purchase_order_status(p_id, p_organization_id, p_expected_version, p_status, p_date);
  return query select * from api.purchase_orders where id = p_id;
end $$;

create function api.create_inbound_shipment(p_id uuid, p_organization_id uuid, p_supplier_id uuid, p_reference text, p_carrier text, p_tracking_ref text, p_transport_mode text,
  p_departure_date text, p_eta text, p_note text, p_lines jsonb, p_confirmed text[])
returns setof api.inbound_shipments language plpgsql set search_path = '' as $$ begin
  perform app_private.create_inbound_shipment(p_id, p_organization_id, p_supplier_id, p_reference, p_carrier, p_tracking_ref, p_transport_mode, p_departure_date, p_eta, p_note, p_lines, p_confirmed);
  return query select * from api.inbound_shipments where id = p_id;
end $$;
create function api.update_inbound_shipment(p_id uuid, p_organization_id uuid, p_expected_version integer, p_reference text, p_carrier text, p_tracking_ref text, p_transport_mode text,
  p_departure_date text, p_eta text, p_customs_cleared_on text, p_actual_arrival_date text, p_note text, p_lines jsonb, p_confirmed text[])
returns setof api.inbound_shipments language plpgsql set search_path = '' as $$ begin
  perform app_private.update_inbound_shipment(p_id, p_organization_id, p_expected_version, p_reference, p_carrier, p_tracking_ref, p_transport_mode, p_departure_date, p_eta,
    p_customs_cleared_on, p_actual_arrival_date, p_note, p_lines, p_confirmed);
  return query select * from api.inbound_shipments where id = p_id;
end $$;
create function api.set_inbound_shipment_status(p_id uuid, p_organization_id uuid, p_expected_version integer, p_status text, p_date text)
returns setof api.inbound_shipments language plpgsql set search_path = '' as $$ begin
  perform app_private.set_inbound_shipment_status(p_id, p_organization_id, p_expected_version, p_status, p_date);
  return query select * from api.inbound_shipments where id = p_id;
end $$;
create function api.post_warehouse_receipt(p_id uuid, p_organization_id uuid, p_inbound_shipment_id uuid, p_expected_version integer, p_receipt_date text, p_note text, p_lines jsonb)
returns setof api.inbound_shipments language plpgsql set search_path = '' as $$ begin
  perform app_private.post_warehouse_receipt(p_id, p_organization_id, p_inbound_shipment_id, p_expected_version, p_receipt_date, p_note, p_lines);
  return query select * from api.inbound_shipments where id = p_inbound_shipment_id;
end $$;
create function api.reverse_warehouse_receipt(p_id uuid, p_organization_id uuid, p_receipt_id uuid, p_expected_version integer, p_note text, p_confirmed text[])
returns setof api.inbound_shipments language plpgsql set search_path = '' as $$
declare v_shipment uuid;
begin
  v_shipment := app_private.reverse_warehouse_receipt(p_id, p_organization_id, p_receipt_id, p_expected_version, p_note, p_confirmed);
  return query select * from api.inbound_shipments where id = v_shipment;
end $$;

create function api.create_inventory_reservation(p_id uuid, p_organization_id uuid, p_product_id uuid, p_customer_id uuid, p_quantity text, p_reference text, p_expected_dispatch_date text, p_note text)
returns setof api.inventory_reservations language plpgsql set search_path = '' as $$ begin
  perform app_private.create_inventory_reservation(p_id, p_organization_id, p_product_id, p_customer_id, p_quantity, p_reference, p_expected_dispatch_date, p_note);
  return query select * from api.inventory_reservations where id = p_id;
end $$;
create function api.update_inventory_reservation(p_id uuid, p_organization_id uuid, p_expected_version integer, p_quantity text, p_reference text, p_expected_dispatch_date text, p_note text)
returns setof api.inventory_reservations language plpgsql set search_path = '' as $$ begin
  perform app_private.update_inventory_reservation(p_id, p_organization_id, p_expected_version, p_quantity, p_reference, p_expected_dispatch_date, p_note);
  return query select * from api.inventory_reservations where id = p_id;
end $$;
create function api.set_inventory_reservation_status(p_id uuid, p_organization_id uuid, p_expected_version integer, p_status text)
returns setof api.inventory_reservations language plpgsql set search_path = '' as $$ begin
  perform app_private.set_inventory_reservation_status(p_id, p_organization_id, p_expected_version, p_status);
  return query select * from api.inventory_reservations where id = p_id;
end $$;

create function api.create_outbound_shipment(p_id uuid, p_organization_id uuid, p_customer_id uuid, p_recipient_note text, p_planned_dispatch_date text, p_reference text, p_carrier text, p_note text, p_lines jsonb)
returns setof api.outbound_shipments language plpgsql set search_path = '' as $$ begin
  perform app_private.create_outbound_shipment(p_id, p_organization_id, p_customer_id, p_recipient_note, p_planned_dispatch_date, p_reference, p_carrier, p_note, p_lines);
  return query select * from api.outbound_shipments where id = p_id;
end $$;
create function api.update_outbound_shipment(p_id uuid, p_organization_id uuid, p_expected_version integer, p_customer_id uuid, p_recipient_note text, p_planned_dispatch_date text,
  p_reference text, p_carrier text, p_note text, p_lines jsonb)
returns setof api.outbound_shipments language plpgsql set search_path = '' as $$ begin
  perform app_private.update_outbound_shipment(p_id, p_organization_id, p_expected_version, p_customer_id, p_recipient_note, p_planned_dispatch_date, p_reference, p_carrier, p_note, p_lines);
  return query select * from api.outbound_shipments where id = p_id;
end $$;
create function api.dispatch_outbound_shipment(p_id uuid, p_organization_id uuid, p_expected_version integer, p_dispatched_on text, p_confirmed text[])
returns setof api.outbound_shipments language plpgsql set search_path = '' as $$ begin
  perform app_private.dispatch_outbound_shipment(p_id, p_organization_id, p_expected_version, p_dispatched_on, p_confirmed);
  return query select * from api.outbound_shipments where id = p_id;
end $$;
create function api.set_outbound_shipment_status(p_id uuid, p_organization_id uuid, p_expected_version integer, p_status text, p_date text)
returns setof api.outbound_shipments language plpgsql set search_path = '' as $$ begin
  perform app_private.set_outbound_shipment_status(p_id, p_organization_id, p_expected_version, p_status, p_date);
  return query select * from api.outbound_shipments where id = p_id;
end $$;
create function api.reverse_outbound_dispatch(p_id uuid, p_organization_id uuid, p_expected_version integer, p_note text)
returns setof api.outbound_shipments language plpgsql set search_path = '' as $$ begin
  perform app_private.reverse_outbound_dispatch(p_id, p_organization_id, p_expected_version, p_note);
  return query select * from api.outbound_shipments where id = p_id;
end $$;

select app_private.publish_rpc('post_stock_movement(uuid,uuid,uuid,text,text,text,text,uuid,text,text[])');
select app_private.publish_rpc('record_stock_count(uuid,uuid,uuid,text,text,text,text)');
select app_private.publish_rpc('reverse_stock_movement(uuid,uuid,uuid,text,text[])');
select app_private.publish_rpc('create_purchase_order(uuid,uuid,uuid,text,text,text,text,text,text,jsonb,jsonb)');
select app_private.publish_rpc('update_purchase_order(uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb)');
select app_private.publish_rpc('set_purchase_order_status(uuid,uuid,integer,text,text)');
select app_private.publish_rpc('create_inbound_shipment(uuid,uuid,uuid,text,text,text,text,text,text,text,jsonb,text[])');
select app_private.publish_rpc('update_inbound_shipment(uuid,uuid,integer,text,text,text,text,text,text,text,text,text,jsonb,text[])');
select app_private.publish_rpc('set_inbound_shipment_status(uuid,uuid,integer,text,text)');
select app_private.publish_rpc('post_warehouse_receipt(uuid,uuid,uuid,integer,text,text,jsonb)');
select app_private.publish_rpc('reverse_warehouse_receipt(uuid,uuid,uuid,integer,text,text[])');
select app_private.publish_rpc('create_inventory_reservation(uuid,uuid,uuid,uuid,text,text,text,text)');
select app_private.publish_rpc('update_inventory_reservation(uuid,uuid,integer,text,text,text,text)');
select app_private.publish_rpc('set_inventory_reservation_status(uuid,uuid,integer,text)');
select app_private.publish_rpc('create_outbound_shipment(uuid,uuid,uuid,text,text,text,text,text,jsonb)');
select app_private.publish_rpc('update_outbound_shipment(uuid,uuid,integer,uuid,text,text,text,text,text,jsonb)');
select app_private.publish_rpc('dispatch_outbound_shipment(uuid,uuid,integer,text,text[])');
select app_private.publish_rpc('set_outbound_shipment_status(uuid,uuid,integer,text,text)');
select app_private.publish_rpc('reverse_outbound_dispatch(uuid,uuid,integer,text)');
