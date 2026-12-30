-- ===========================================================================
-- Phases 16–19 — Operational documents and the inventory ledger: tables
--
-- Canonical design: docs/DATA_MODEL.md §6–§11. The invariant numbers (I1…I19)
-- cited below are that document's.
--
-- Three migrations, in dependency order: tables (this one), read projections,
-- and the functions that write. No client role may write any of these tables;
-- the functions are the only path, and the ledger is append-only for everyone.
--
-- Two deliberate differences from the design document, both recorded there:
--   * a movement's `occurred_on` is a calendar date, because a date is what
--     the person entering it knows. `recorded_at` and `sequence` are the
--     server's, and order what happened on one day.
--   * a movement names its source line by foreign key instead of by a
--     (kind, id) pair no constraint could check.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Purchasing (§6)
-- ---------------------------------------------------------------------------
create table app_data.purchase_orders (
  id               uuid primary key,
  organization_id  uuid not null references app_data.organizations (id) on delete restrict,
  -- Allocated when the order is placed, so an abandoned draft burns no number.
  code             text,
  supplier_id      uuid not null,
  currency         text not null,
  status           text not null default 'DRAFT',
  order_date       date,
  expected_date    date,
  incoterm         text,
  payment_terms    text,
  reference        text,
  note             text,
  -- Evidence of a past decision (§5): never recomputed, never an input.
  analysis_ref     jsonb,
  ordered_at       timestamptz,
  closed_at        timestamptz,
  cancelled_at     timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  created_by       uuid references auth.users (id) on delete set null,
  updated_by       uuid references auth.users (id) on delete set null,
  version          integer not null default 1,
  unique (id, organization_id),
  unique (id, organization_id, currency),
  unique (organization_id, code),
  constraint purchase_orders_supplier_fk foreign key (supplier_id, organization_id)
    references app_data.suppliers (id, organization_id) on delete restrict,
  constraint purchase_orders_currency_valid check (currency ~ '^[A-Z]{3}$'),
  constraint purchase_orders_status_known check (status in ('DRAFT','ORDERED','CLOSED','CANCELLED')),
  constraint purchase_orders_placed_has_code check (status not in ('ORDERED','CLOSED') or (code is not null and ordered_at is not null and order_date is not null))
);
create index purchase_orders_supplier_idx on app_data.purchase_orders (supplier_id, organization_id);
create index purchase_orders_org_idx on app_data.purchase_orders (organization_id, status);

create table app_data.purchase_order_lines (
  id                      uuid primary key,
  organization_id         uuid not null,
  purchase_order_id       uuid not null,
  position                integer not null,
  product_id              uuid not null,
  description             text not null,
  ordered_quantity        numeric not null,
  ordered_unit            text not null,
  units_per_ordered_unit  numeric,
  unit_price_amount       numeric not null,
  unit_price_currency     text not null,
  -- Traceability only; the quote may since have been edited or replaced.
  source_quote_item_id    uuid,
  source_requirement_id   uuid,
  note                    text,
  unique (id, organization_id),
  unique (id, product_id, organization_id),
  constraint purchase_order_lines_order_fk foreign key (purchase_order_id, organization_id, unit_price_currency)
    references app_data.purchase_orders (id, organization_id, currency) on delete restrict,
  constraint purchase_order_lines_product_fk foreign key (product_id, organization_id)
    references app_data.products (id, organization_id) on delete restrict,
  constraint purchase_order_lines_quantity_positive check (ordered_quantity > 0),
  constraint purchase_order_lines_factor_positive check (units_per_ordered_unit > 0),
  constraint purchase_order_lines_price_valid check (unit_price_amount >= 0)
);
create index purchase_order_lines_order_idx on app_data.purchase_order_lines (purchase_order_id, organization_id);
create index purchase_order_lines_product_idx on app_data.purchase_order_lines (product_id, organization_id);

-- ---------------------------------------------------------------------------
-- Inbound logistics (§7)
-- ---------------------------------------------------------------------------
create table app_data.inbound_shipments (
  id                   uuid primary key,
  organization_id      uuid not null references app_data.organizations (id) on delete restrict,
  code                 text not null,
  supplier_id          uuid not null,
  status               text not null default 'PLANNED',
  reference            text,
  carrier              text,
  tracking_ref         text,
  transport_mode       text,
  departure_date       date,
  eta                  date,
  customs_cleared_on   date,
  actual_arrival_date  date,
  note                 text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  created_by           uuid references auth.users (id) on delete set null,
  updated_by           uuid references auth.users (id) on delete set null,
  version              integer not null default 1,
  unique (id, organization_id),
  unique (organization_id, code),
  constraint inbound_shipments_supplier_fk foreign key (supplier_id, organization_id)
    references app_data.suppliers (id, organization_id) on delete restrict,
  constraint inbound_shipments_status_known check (status in ('PLANNED','IN_TRANSIT','IN_CUSTOMS','ARRIVED','CLOSED','CANCELLED')),
  constraint inbound_shipments_mode_known check (transport_mode in ('SEA','AIR','ROAD','COURIER','OTHER'))
);
create index inbound_shipments_supplier_idx on app_data.inbound_shipments (supplier_id, organization_id);
create index inbound_shipments_org_idx on app_data.inbound_shipments (organization_id, status);

create table app_data.inbound_shipment_lines (
  id                      uuid primary key,
  organization_id         uuid not null,
  inbound_shipment_id     uuid not null,
  position                integer not null,
  purchase_order_line_id  uuid not null,
  product_id              uuid not null,
  shipped_quantity        numeric not null,
  shipped_unit            text not null,
  units_per_shipped_unit  numeric,
  note                    text,
  unique (id, organization_id),
  unique (id, inbound_shipment_id, product_id, organization_id),
  unique (inbound_shipment_id, purchase_order_line_id),
  constraint inbound_shipment_lines_shipment_fk foreign key (inbound_shipment_id, organization_id)
    references app_data.inbound_shipments (id, organization_id) on delete restrict,
  -- The product is the order line's product, by key rather than by care.
  constraint inbound_shipment_lines_order_line_fk foreign key (purchase_order_line_id, product_id, organization_id)
    references app_data.purchase_order_lines (id, product_id, organization_id) on delete restrict,
  constraint inbound_shipment_lines_quantity_positive check (shipped_quantity > 0),
  constraint inbound_shipment_lines_factor_positive check (units_per_shipped_unit > 0)
);
create index inbound_shipment_lines_order_line_idx on app_data.inbound_shipment_lines (purchase_order_line_id, organization_id);
create index inbound_shipment_lines_product_idx on app_data.inbound_shipment_lines (product_id, organization_id);

-- ---------------------------------------------------------------------------
-- Warehouse receipts (§8) — posted whole, immutable (I13)
-- ---------------------------------------------------------------------------
create table app_data.warehouse_receipts (
  id                   uuid primary key,
  organization_id      uuid not null references app_data.organizations (id) on delete restrict,
  code                 text not null,
  inbound_shipment_id  uuid not null,
  receipt_date         date not null,
  posted_at            timestamptz not null default now(),
  posted_by            uuid references auth.users (id) on delete restrict,
  reverses_receipt_id  uuid unique,
  note                 text,
  unique (id, organization_id),
  unique (id, inbound_shipment_id, organization_id),
  unique (organization_id, code),
  constraint warehouse_receipts_shipment_fk foreign key (inbound_shipment_id, organization_id)
    references app_data.inbound_shipments (id, organization_id) on delete restrict,
  constraint warehouse_receipts_reverses_fk foreign key (reverses_receipt_id, inbound_shipment_id, organization_id)
    references app_data.warehouse_receipts (id, inbound_shipment_id, organization_id) on delete restrict,
  constraint warehouse_receipts_not_self check (reverses_receipt_id <> id)
);
create index warehouse_receipts_shipment_idx on app_data.warehouse_receipts (inbound_shipment_id, organization_id);

create table app_data.warehouse_receipt_lines (
  id                        uuid primary key,
  organization_id           uuid not null,
  receipt_id                uuid not null,
  inbound_shipment_id       uuid not null,
  position                  integer not null,
  inbound_shipment_line_id  uuid not null,
  product_id                uuid not null,
  received_quantity         numeric not null,
  received_unit             text not null,
  units_per_received_unit   numeric,
  discrepancy_reason        text,
  note                      text,
  unique (id, organization_id),
  unique (id, product_id, organization_id),
  unique (receipt_id, inbound_shipment_line_id),
  constraint warehouse_receipt_lines_receipt_fk foreign key (receipt_id, inbound_shipment_id, organization_id)
    references app_data.warehouse_receipts (id, inbound_shipment_id, organization_id) on delete restrict,
  -- I16: the line received is a line of the shipment the receipt is for.
  constraint warehouse_receipt_lines_shipment_line_fk foreign key (inbound_shipment_line_id, inbound_shipment_id, product_id, organization_id)
    references app_data.inbound_shipment_lines (id, inbound_shipment_id, product_id, organization_id) on delete restrict,
  constraint warehouse_receipt_lines_reason_known check (discrepancy_reason in ('SHORTAGE','DAMAGE','OVER_DELIVERY','OTHER')),
  constraint warehouse_receipt_lines_factor_positive check (units_per_received_unit > 0),
  -- "None of it arrived" is worth recording, and only with its reason.
  constraint warehouse_receipt_lines_quantity_valid check (received_quantity > 0 or (received_quantity = 0 and discrepancy_reason is not null))
);
create index warehouse_receipt_lines_shipment_line_idx on app_data.warehouse_receipt_lines (inbound_shipment_line_id, organization_id);

-- ---------------------------------------------------------------------------
-- Reservations and outbound shipments (§10)
-- ---------------------------------------------------------------------------
create table app_data.inventory_reservations (
  id                      uuid primary key,
  organization_id         uuid not null references app_data.organizations (id) on delete restrict,
  product_id              uuid not null,
  customer_id             uuid not null,
  quantity                numeric not null,
  status                  text not null default 'ACTIVE',
  reference               text,
  expected_dispatch_date  date,
  note                    text,
  closed_at               timestamptz,
  cancelled_at            timestamptz,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  created_by              uuid references auth.users (id) on delete set null,
  updated_by              uuid references auth.users (id) on delete set null,
  version                 integer not null default 1,
  unique (id, organization_id),
  unique (id, product_id, organization_id),
  constraint inventory_reservations_product_fk foreign key (product_id, organization_id)
    references app_data.products (id, organization_id) on delete restrict,
  constraint inventory_reservations_customer_fk foreign key (customer_id, organization_id)
    references app_data.customers (id, organization_id) on delete restrict,
  constraint inventory_reservations_quantity_positive check (quantity > 0),
  constraint inventory_reservations_status_known check (status in ('ACTIVE','CLOSED','CANCELLED'))
);
create index inventory_reservations_product_idx on app_data.inventory_reservations (product_id, organization_id, status);
create index inventory_reservations_customer_idx on app_data.inventory_reservations (customer_id, organization_id);

create table app_data.outbound_shipments (
  id                     uuid primary key,
  organization_id        uuid not null references app_data.organizations (id) on delete restrict,
  code                   text not null,
  customer_id            uuid,
  recipient_note         text,
  status                 text not null default 'DRAFT',
  planned_dispatch_date  date,
  dispatched_on          date,
  dispatched_at          timestamptz,
  delivered_date         date,
  -- Set when a dispatch recorded in error was undone in the ledger. The
  -- shipment keeps its status, because it was recorded.
  dispatch_reversed_at   timestamptz,
  reference              text,
  carrier                text,
  note                   text,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  created_by             uuid references auth.users (id) on delete set null,
  updated_by             uuid references auth.users (id) on delete set null,
  version                integer not null default 1,
  unique (id, organization_id),
  unique (organization_id, code),
  constraint outbound_shipments_customer_fk foreign key (customer_id, organization_id)
    references app_data.customers (id, organization_id) on delete restrict,
  constraint outbound_shipments_status_known check (status in ('DRAFT','DISPATCHED','DELIVERED','CANCELLED')),
  constraint outbound_shipments_has_recipient check (customer_id is not null or recipient_note is not null),
  constraint outbound_shipments_dispatch_dated check ((status in ('DISPATCHED','DELIVERED')) = (dispatched_at is not null and dispatched_on is not null))
);
create index outbound_shipments_customer_idx on app_data.outbound_shipments (customer_id, organization_id);
create index outbound_shipments_org_idx on app_data.outbound_shipments (organization_id, status);

create table app_data.outbound_shipment_lines (
  id                    uuid primary key,
  organization_id       uuid not null,
  outbound_shipment_id  uuid not null,
  position              integer not null,
  product_id            uuid not null,
  quantity              numeric not null,
  reservation_id        uuid,
  note                  text,
  unique (id, organization_id),
  unique (id, product_id, organization_id),
  constraint outbound_shipment_lines_shipment_fk foreign key (outbound_shipment_id, organization_id)
    references app_data.outbound_shipments (id, organization_id) on delete restrict,
  constraint outbound_shipment_lines_product_fk foreign key (product_id, organization_id)
    references app_data.products (id, organization_id) on delete restrict,
  constraint outbound_shipment_lines_reservation_fk foreign key (reservation_id, product_id, organization_id)
    references app_data.inventory_reservations (id, product_id, organization_id) on delete restrict,
  constraint outbound_shipment_lines_quantity_positive check (quantity > 0)
);
create index outbound_shipment_lines_shipment_idx on app_data.outbound_shipment_lines (outbound_shipment_id, organization_id);
create index outbound_shipment_lines_product_idx on app_data.outbound_shipment_lines (product_id, organization_id);
create index outbound_shipment_lines_reservation_idx on app_data.outbound_shipment_lines (reservation_id, organization_id);

-- ---------------------------------------------------------------------------
-- The ledger (§9)
-- ---------------------------------------------------------------------------
create table app_data.inventory_movements (
  id                         uuid primary key,
  -- Total order of posting. Two lines of one receipt share every timestamp.
  sequence                   bigint generated always as identity unique,
  organization_id            uuid not null references app_data.organizations (id) on delete restrict,
  product_id                 uuid not null,
  type                       text not null,
  direction                  text not null,
  quantity                   numeric not null,
  unit                       text not null,
  occurred_on                date not null,
  recorded_at                timestamptz not null default now(),
  posted_by                  uuid references auth.users (id) on delete restrict,
  source_kind                text not null,
  warehouse_receipt_line_id  uuid,
  outbound_shipment_line_id  uuid,
  reason                     text,
  reversal_of_movement_id    uuid,
  -- True when somebody was told this would take stock below zero and went on.
  negative_confirmed         boolean not null default false,
  -- The same for goods that were promised to a customer.
  reserved_confirmed         boolean not null default false,
  note                       text,
  unique (id, product_id, type, organization_id),
  -- I10: at most one reversal, of the same product and the same type.
  unique (reversal_of_movement_id),
  constraint inventory_movements_product_fk foreign key (product_id, organization_id)
    references app_data.products (id, organization_id) on delete restrict,
  constraint inventory_movements_receipt_line_fk foreign key (warehouse_receipt_line_id, product_id, organization_id)
    references app_data.warehouse_receipt_lines (id, product_id, organization_id) on delete restrict,
  constraint inventory_movements_outbound_line_fk foreign key (outbound_shipment_line_id, product_id, organization_id)
    references app_data.outbound_shipment_lines (id, product_id, organization_id) on delete restrict,
  constraint inventory_movements_reversal_fk foreign key (reversal_of_movement_id, product_id, type, organization_id)
    references app_data.inventory_movements (id, product_id, type, organization_id) on delete restrict,
  constraint inventory_movements_quantity_positive check (quantity > 0),
  constraint inventory_movements_type_known check (type in ('OPENING_BALANCE','PURCHASE_RECEIPT','CUSTOMER_DISPATCH','CUSTOMER_RETURN','SUPPLIER_RETURN','POSITIVE_ADJUSTMENT','NEGATIVE_ADJUSTMENT')),
  constraint inventory_movements_direction_known check (direction in ('IN','OUT')),
  -- A type has one direction; its reversal has the other.
  constraint inventory_movements_direction_matches check (
    (direction = 'IN') = ((type in ('OPENING_BALANCE','PURCHASE_RECEIPT','CUSTOMER_RETURN','POSITIVE_ADJUSTMENT')) = (reversal_of_movement_id is null))
  ),
  constraint inventory_movements_source_matches check (
    case type
      when 'PURCHASE_RECEIPT' then source_kind = 'WAREHOUSE_RECEIPT' and warehouse_receipt_line_id is not null
      when 'CUSTOMER_DISPATCH' then source_kind = 'OUTBOUND_SHIPMENT' and outbound_shipment_line_id is not null
      when 'OPENING_BALANCE' then source_kind = 'OPENING'
      else source_kind = 'MANUAL'
    end
  ),
  constraint inventory_movements_reason_matches check (
    case when type in ('POSITIVE_ADJUSTMENT','NEGATIVE_ADJUSTMENT')
      then reason is not null and reason in ('STOCK_COUNT','DAMAGE','LOSS','CORRECTION','OTHER')
      else reason is null end
  )
);
create index inventory_movements_product_idx on app_data.inventory_movements (product_id, organization_id, occurred_on, sequence);
create index inventory_movements_receipt_line_idx on app_data.inventory_movements (warehouse_receipt_line_id) where warehouse_receipt_line_id is not null;
create index inventory_movements_outbound_line_idx on app_data.inventory_movements (outbound_shipment_line_id) where outbound_shipment_line_id is not null;
create index inventory_movements_org_idx on app_data.inventory_movements (organization_id, sequence);

select app_private.install_business_table('purchase_orders', 'TENANT_READONLY', 'Purchase order header. Written by its RPCs only; commercial fields freeze when it is placed (I17).');
select app_private.install_business_table('purchase_order_lines', 'TENANT_SERVER_WRITTEN', 'Child of purchase_orders.');
select app_private.install_business_table('inbound_shipments', 'TENANT_READONLY', 'Goods on their way. Never affects stock (I6).');
select app_private.install_business_table('inbound_shipment_lines', 'TENANT_SERVER_WRITTEN', 'Child of inbound_shipments.');
select app_private.install_business_table('warehouse_receipts', 'TENANT_APPEND_ONLY', 'Posted receipt; corrected only by a reversing receipt (I13).');
select app_private.install_business_table('warehouse_receipt_lines', 'TENANT_APPEND_ONLY', 'Child of warehouse_receipts.');
select app_private.install_business_table('inventory_reservations', 'TENANT_READONLY', 'A promise of stock to a customer. Never affects physical stock.');
select app_private.install_business_table('outbound_shipments', 'TENANT_READONLY', 'Goods to a customer. Dispatching posts to the ledger.');
select app_private.install_business_table('outbound_shipment_lines', 'TENANT_SERVER_WRITTEN', 'Child of outbound_shipments.');
select app_private.install_business_table('inventory_movements', 'TENANT_APPEND_ONLY', 'The only source of physical stock (I1). Never updated or deleted (I9).');

-- I11, the product's half: every quantity below is in the product's stock
-- unit, so the unit cannot change once anything counts in it. DEFINER because
-- the answer must not depend on what the writer may read.
create function app_private.assert_stock_unit_unused()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- A document line written at this moment holds a key-share lock on the
  -- product, which an ordinary update does not wait for. This does.
  perform 1 from app_data.products where id = new.id for update;
  if exists (select 1 from app_data.inventory_movements where product_id = new.id)
     or exists (select 1 from app_data.purchase_order_lines where product_id = new.id)
     or exists (select 1 from app_data.inventory_reservations where product_id = new.id)
     or exists (select 1 from app_data.outbound_shipment_lines where product_id = new.id) then
    raise exception 'the stock unit is in use' using errcode = 'P0001', detail = 'STOCK_UNIT_LOCKED';
  end if;
  return new;
end $$;
revoke execute on function app_private.assert_stock_unit_unused() from public, anon, authenticated, service_role;
create trigger products_stock_unit_locked before update on app_data.products
  for each row when (old.stock_unit is distinct from new.stock_unit)
  execute function app_private.assert_stock_unit_unused();
