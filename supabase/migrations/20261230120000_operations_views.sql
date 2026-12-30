-- ===========================================================================
-- Phases 16–20 — Read projections of the operational documents
--
-- Everything derived is derived here, on every read (I19): progress, received
-- and dispatched quantities, balances and the stock buckets. All decimals
-- leave as text. All views are security_invoker, so RLS decides every row.
--
-- "Received" and "dispatched" are read from the LEDGER, never from the
-- documents, so a reversal is reflected everywhere without anyone having to
-- remember it.
-- ===========================================================================

create view api.inventory_movements with (security_invoker = on) as
select
  m.id, m.organization_id, m.sequence, m.product_id, p.sku, p.name as product_name,
  m.type, m.direction, m.quantity::text as quantity, m.unit, m.occurred_on::text as occurred_on,
  app_private.instant_text(m.recorded_at) as recorded_at, m.posted_by, m.source_kind, m.reason,
  m.reversal_of_movement_id, m.negative_confirmed, m.reserved_confirmed, m.note,
  -- In the order things were recorded, which is the order the history is shown
  -- in: a back-dated entry changes the stock when it is entered.
  trim_scale(sum(case m.direction when 'IN' then m.quantity else -m.quantity end)
    over (partition by m.organization_id, m.product_id order by m.sequence))::text as balance_after,
  (select r.id from app_data.inventory_movements r where r.reversal_of_movement_id = m.id) as reversed_by_movement_id,
  m.outbound_shipment_line_id, m.warehouse_receipt_line_id,
  coalesce(rs.id, os.id) as document_id,
  coalesce(wr.code, os.code) as document_code,
  coalesce(s.display_name, c.display_name, os.recipient_note) as party_name
from app_data.inventory_movements m
join app_data.products p on p.id = m.product_id
left join app_data.warehouse_receipt_lines wl on wl.id = m.warehouse_receipt_line_id
left join app_data.warehouse_receipts wr on wr.id = wl.receipt_id
left join app_data.inbound_shipments rs on rs.id = wr.inbound_shipment_id
left join app_data.suppliers s on s.id = rs.supplier_id
left join app_data.outbound_shipment_lines ol on ol.id = m.outbound_shipment_line_id
left join app_data.outbound_shipments os on os.id = ol.outbound_shipment_id
left join app_data.customers c on c.id = os.customer_id;

create view api.purchase_orders with (security_invoker = on) as
select
  o.id, o.organization_id, o.code, o.supplier_id, s.display_name as supplier_name, o.currency, o.status,
  o.order_date::text as order_date, o.expected_date::text as expected_date, o.incoterm, o.payment_terms, o.reference, o.note, o.analysis_ref,
  app_private.instant_text(o.ordered_at) as ordered_at, app_private.instant_text(o.closed_at) as closed_at,
  app_private.instant_text(o.cancelled_at) as cancelled_at,
  o.created_by, o.updated_by, o.version, app_private.instant_text(o.created_at) as created_at, app_private.instant_text(o.updated_at) as updated_at,
  l.line_count, l.lines, trim_scale(l.total)::text as total,
  case when l.shipped = 0 then 'NONE' when l.fully_covered then 'FULL' else 'PARTIAL' end as shipment_progress,
  case when l.received = 0 then 'NONE' when l.fully_received then 'FULL' else 'PARTIAL' end as receipt_progress
from app_data.purchase_orders o
join app_data.suppliers s on s.id = o.supplier_id
cross join lateral (
  select
    count(*)::integer as line_count,
    coalesce(sum(x.ordered_quantity * x.unit_price_amount), 0) as total,
    coalesce(sum(x.shipped), 0) as shipped, coalesce(sum(x.received), 0) as received,
    coalesce(bool_and(x.covered >= x.ordered), false) as fully_covered,
    coalesce(bool_and(x.received >= x.ordered), false) as fully_received,
    coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id', x.id, 'productId', x.product_id, 'sku', x.sku, 'stockUnit', x.stock_unit, 'description', x.description,
      'orderedQuantity', x.ordered_quantity::text, 'orderedUnit', x.ordered_unit, 'unitsPerOrderedUnit', x.units_per_ordered_unit::text,
      'unitPrice', x.unit_price_amount::text, 'note', x.note, 'sourceQuoteItemId', x.source_quote_item_id, 'sourceRequirementId', x.source_requirement_id,
      'orderedStockQuantity', trim_scale(x.ordered)::text, 'shippedStockQuantity', trim_scale(x.shipped)::text,
      'receivedStockQuantity', trim_scale(x.received)::text,
      'leftToShipStockQuantity', trim_scale(greatest(0, x.ordered - x.covered))::text)) order by x.position), '[]'::jsonb) as lines
  from (
    select pl.*, p.sku, p.stock_unit, pl.ordered_quantity * coalesce(pl.units_per_ordered_unit, 1) as ordered,
      coalesce((select sum(sl.shipped_quantity * coalesce(sl.units_per_shipped_unit, 1))
        from app_data.inbound_shipment_lines sl join app_data.inbound_shipments sh on sh.id = sl.inbound_shipment_id
        where sl.purchase_order_line_id = pl.id and sh.status <> 'CANCELLED'), 0) as shipped,
      -- What no further shipment is needed for. A finished shipment brought
      -- what it brought; the rest of it still has to be sent.
      coalesce((select sum(case sh.status when 'CLOSED' then rc.quantity
          else greatest(rc.quantity, sl.shipped_quantity * coalesce(sl.units_per_shipped_unit, 1)) end)
        from app_data.inbound_shipment_lines sl join app_data.inbound_shipments sh on sh.id = sl.inbound_shipment_id
        cross join lateral (select coalesce(sum(case m.direction when 'IN' then m.quantity else -m.quantity end), 0) as quantity
          from app_data.warehouse_receipt_lines wl
          join app_data.inventory_movements m on m.warehouse_receipt_line_id = wl.id and m.type = 'PURCHASE_RECEIPT'
          where wl.inbound_shipment_line_id = sl.id) rc
        where sl.purchase_order_line_id = pl.id and sh.status <> 'CANCELLED'), 0) as covered,
      coalesce((select sum(case m.direction when 'IN' then m.quantity else -m.quantity end)
        from app_data.inbound_shipment_lines sl
        join app_data.warehouse_receipt_lines wl on wl.inbound_shipment_line_id = sl.id
        join app_data.inventory_movements m on m.warehouse_receipt_line_id = wl.id and m.type = 'PURCHASE_RECEIPT'
        where sl.purchase_order_line_id = pl.id), 0) as received
    from app_data.purchase_order_lines pl join app_data.products p on p.id = pl.product_id
    where pl.purchase_order_id = o.id
  ) x
) l;

create view api.inbound_shipments with (security_invoker = on) as
select
  h.id, h.organization_id, h.code, h.supplier_id, s.display_name as supplier_name, h.status, h.reference, h.carrier, h.tracking_ref, h.transport_mode,
  h.departure_date::text as departure_date, h.eta::text as eta, h.customs_cleared_on::text as customs_cleared_on,
  h.actual_arrival_date::text as actual_arrival_date, h.note,
  h.created_by, h.updated_by, h.version, app_private.instant_text(h.created_at) as created_at, app_private.instant_text(h.updated_at) as updated_at,
  o.id as purchase_order_id, o.code as purchase_order_code,
  l.line_count, l.lines,
  case when l.received = 0 then 'NONE' when l.fully_received then 'FULL' else 'PARTIAL' end as receipt_progress,
  (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', r.id, 'code', r.code, 'receiptDate', r.receipt_date::text,
      'reversesReceiptId', r.reverses_receipt_id, 'reversedByReceiptId', (select v.id from app_data.warehouse_receipts v where v.reverses_receipt_id = r.id),
      'note', r.note,
      'lines', (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', wl.id, 'inboundShipmentLineId', wl.inbound_shipment_line_id,
          'receivedQuantity', wl.received_quantity::text, 'receivedUnit', wl.received_unit, 'unitsPerReceivedUnit', wl.units_per_received_unit::text,
          'discrepancyReason', wl.discrepancy_reason, 'note', wl.note)) order by wl.position), '[]'::jsonb)
        from app_data.warehouse_receipt_lines wl where wl.receipt_id = r.id))) order by r.posted_at, r.code), '[]'::jsonb)
     from app_data.warehouse_receipts r where r.inbound_shipment_id = h.id) as receipts
from app_data.inbound_shipments h
join app_data.suppliers s on s.id = h.supplier_id
left join lateral (
  select po.id, po.code from app_data.inbound_shipment_lines sl
  join app_data.purchase_order_lines pl on pl.id = sl.purchase_order_line_id
  join app_data.purchase_orders po on po.id = pl.purchase_order_id
  where sl.inbound_shipment_id = h.id order by sl.position limit 1
) o on true
cross join lateral (
  select count(*)::integer as line_count, coalesce(sum(x.received), 0) as received, coalesce(bool_and(x.received >= x.shipped), false) as fully_received,
    coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id', x.id, 'purchaseOrderLineId', x.purchase_order_line_id, 'productId', x.product_id, 'sku', x.sku, 'productName', x.name, 'stockUnit', x.stock_unit,
      'shippedQuantity', x.shipped_quantity::text, 'shippedUnit', x.shipped_unit, 'unitsPerShippedUnit', x.units_per_shipped_unit::text, 'note', x.note,
      'shippedStockQuantity', trim_scale(x.shipped)::text, 'receivedStockQuantity', trim_scale(x.received)::text)) order by x.position), '[]'::jsonb) as lines
  from (
    select sl.*, p.sku, p.name, p.stock_unit, sl.shipped_quantity * coalesce(sl.units_per_shipped_unit, 1) as shipped,
      coalesce((select sum(case m.direction when 'IN' then m.quantity else -m.quantity end)
        from app_data.warehouse_receipt_lines wl
        join app_data.inventory_movements m on m.warehouse_receipt_line_id = wl.id and m.type = 'PURCHASE_RECEIPT'
        where wl.inbound_shipment_line_id = sl.id), 0) as received
    from app_data.inbound_shipment_lines sl join app_data.products p on p.id = sl.product_id
    where sl.inbound_shipment_id = h.id
  ) x
) l;

create view api.inventory_reservations with (security_invoker = on) as
select
  r.id, r.organization_id, r.product_id, p.sku, p.name as product_name, p.stock_unit, r.customer_id, c.display_name as customer_name,
  r.quantity::text as quantity, r.status, r.reference, r.expected_dispatch_date::text as expected_dispatch_date, r.note,
  r.created_by, r.updated_by, r.version, app_private.instant_text(r.created_at) as created_at, app_private.instant_text(r.updated_at) as updated_at,
  trim_scale(d.dispatched)::text as dispatched_quantity,
  trim_scale(case r.status when 'ACTIVE' then greatest(0, r.quantity - d.dispatched) else 0 end)::text as remaining_quantity,
  case when d.dispatched = 0 then 'OPEN' when d.dispatched >= r.quantity then 'FULFILLED' else 'PARTIALLY_FULFILLED' end as fulfilment_state
from app_data.inventory_reservations r
join app_data.products p on p.id = r.product_id
join app_data.customers c on c.id = r.customer_id
cross join lateral (
  select coalesce(sum(case m.direction when 'OUT' then m.quantity else -m.quantity end), 0) as dispatched
  from app_data.outbound_shipment_lines ol
  join app_data.inventory_movements m on m.outbound_shipment_line_id = ol.id and m.type = 'CUSTOMER_DISPATCH'
  where ol.reservation_id = r.id
) d;

create view api.outbound_shipments with (security_invoker = on) as
select
  h.id, h.organization_id, h.code, h.customer_id, c.display_name as customer_name, h.recipient_note, h.status,
  h.planned_dispatch_date::text as planned_dispatch_date, h.dispatched_on::text as dispatched_on, h.delivered_date::text as delivered_date,
  app_private.instant_text(h.dispatched_at) as dispatched_at, app_private.instant_text(h.dispatch_reversed_at) as dispatch_reversed_at,
  h.reference, h.carrier, h.note,
  h.created_by, h.updated_by, h.version, app_private.instant_text(h.created_at) as created_at, app_private.instant_text(h.updated_at) as updated_at,
  (select count(*)::integer from app_data.outbound_shipment_lines l where l.outbound_shipment_id = h.id) as line_count,
  (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id', l.id, 'productId', l.product_id, 'sku', p.sku, 'productName', p.name, 'stockUnit', p.stock_unit,
      'quantity', l.quantity::text, 'reservationId', l.reservation_id, 'note', l.note,
      'returnedQuantity', (select trim_scale(coalesce(sum(case m.direction when 'IN' then m.quantity else -m.quantity end), 0))::text
        from app_data.inventory_movements m where m.outbound_shipment_line_id = l.id and m.type = 'CUSTOMER_RETURN'))) order by l.position), '[]'::jsonb)
     from app_data.outbound_shipment_lines l join app_data.products p on p.id = l.product_id where l.outbound_shipment_id = h.id) as lines
from app_data.outbound_shipments h
left join app_data.customers c on c.id = h.customer_id;

-- The stock position. `id` is the product: one row each, moved or not.
--
-- The incoming columns are a breakdown of `on_order` (§9): they say where
-- inside that total the goods are, and `not_shipped` is the remainder. The
-- sum is taken per order line, so a surplus on one never hides what is
-- missing on another; and goods already on their way count as coming even
-- when their order was closed or they are more than it asked for.
create view api.stock with (security_invoker = on) as
with
ledger as (
  select m.product_id, sum(case m.direction when 'IN' then m.quantity else -m.quantity end) as physical,
    count(*)::integer as movements, max(m.occurred_on) as last_on
  from app_data.inventory_movements m group by m.product_id
),
received as (
  select wl.inbound_shipment_line_id as line_id, sum(case m.direction when 'IN' then m.quantity else -m.quantity end) as quantity
  from app_data.inventory_movements m join app_data.warehouse_receipt_lines wl on wl.id = m.warehouse_receipt_line_id
  where m.type = 'PURCHASE_RECEIPT' group by wl.inbound_shipment_line_id
),
dispatched as (
  select ol.reservation_id, sum(case m.direction when 'OUT' then m.quantity else -m.quantity end) as quantity
  from app_data.inventory_movements m join app_data.outbound_shipment_lines ol on ol.id = m.outbound_shipment_line_id
  where m.type = 'CUSTOMER_DISPATCH' and ol.reservation_id is not null group by ol.reservation_id
),
reserved as (
  select r.product_id, sum(greatest(0, r.quantity - coalesce(d.quantity, 0))) as quantity
  from app_data.inventory_reservations r left join dispatched d on d.reservation_id = r.id
  where r.status = 'ACTIVE' group by r.product_id
),
-- Shipments somebody has counted goods in from.
counted as (
  select sl.inbound_shipment_id as shipment_id from received rc join app_data.inbound_shipment_lines sl on sl.id = rc.line_id
  group by sl.inbound_shipment_id having sum(rc.quantity) > 0
),
order_line as (
  select pl.product_id,
    case o.status when 'ORDERED' then greatest(0, pl.ordered_quantity * coalesce(pl.units_per_ordered_unit, 1) - coalesce(sum(rc.quantity), 0)) else 0 end as outstanding,
    coalesce(sum(left_over.quantity) filter (where h.status = 'IN_TRANSIT'), 0) as in_transit,
    coalesce(sum(left_over.quantity) filter (where h.status = 'IN_CUSTOMS'), 0) as in_customs,
    coalesce(sum(left_over.quantity) filter (where h.status = 'ARRIVED'), 0) as arrived
  from app_data.purchase_order_lines pl
  join app_data.purchase_orders o on o.id = pl.purchase_order_id and o.status in ('ORDERED','CLOSED')
  left join app_data.inbound_shipment_lines sl on sl.purchase_order_line_id = pl.id
  -- Closing an order writes off what a counted shipment came short of.
  left join app_data.inbound_shipments h on h.id = sl.inbound_shipment_id
    and (o.status = 'ORDERED' or not exists (select 1 from counted c where c.shipment_id = sl.inbound_shipment_id))
  left join received rc on rc.line_id = sl.id
  left join lateral (select greatest(0, sl.shipped_quantity * coalesce(sl.units_per_shipped_unit, 1) - coalesce(rc.quantity, 0)) as quantity) left_over on true
  group by pl.id, pl.product_id, o.status
),
incoming as (
  select product_id, sum(greatest(outstanding, in_transit + in_customs + arrived)) as on_order,
    sum(greatest(0, outstanding - in_transit - in_customs - arrived)) as not_shipped,
    sum(in_transit) as in_transit, sum(in_customs) as in_customs, sum(arrived) as arrived
  from order_line group by product_id
)
select
  p.id, p.organization_id, p.sku, p.name, p.stock_unit, p.active, app_private.instant_text(p.updated_at) as updated_at,
  trim_scale(coalesce(l.physical, 0))::text as physical,
  trim_scale(coalesce(r.quantity, 0))::text as reserved,
  trim_scale(coalesce(l.physical, 0) - coalesce(r.quantity, 0))::text as available,
  trim_scale(coalesce(i.on_order, 0))::text as on_order,
  trim_scale(coalesce(i.in_transit, 0))::text as in_transit,
  trim_scale(coalesce(i.in_customs, 0))::text as in_customs,
  trim_scale(coalesce(i.arrived, 0))::text as arrived,
  trim_scale(coalesce(i.not_shipped, 0))::text as not_shipped,
  coalesce(l.movements, 0) as movement_count, l.last_on::text as last_movement_on
from app_data.products p
left join ledger l on l.product_id = p.id
left join reserved r on r.product_id = p.id
left join incoming i on i.product_id = p.id;

do $$
declare v_view text;
begin
  foreach v_view in array array['inventory_movements','purchase_orders','inbound_shipments','inventory_reservations','outbound_shipments','stock'] loop
    execute format('revoke all on api.%I from public, anon, authenticated, service_role', v_view);
    execute format('grant select on api.%I to authenticated', v_view);
  end loop;
end $$;
