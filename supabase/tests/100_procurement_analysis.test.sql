-- Phases 13–14: the project aggregate — exact round trip, one transaction,
-- tenant isolation and the write gate.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = extensions, pg_catalog, public;

select plan(26);

create function pg_temp.act_as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
end $$;

select pg_temp.act_as('aaaaaaaa-0000-4000-8000-000000000002');
select api.create_supplier('51000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'Tedarikçi 1', null, null);
select api.create_supplier('51000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'Tedarikçi 2', null, null);
select api.create_product('52000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'P-1', 'Ürün 1', null, 'PIECE', null, null, null, null, null);

select lives_ok($$ select api.create_project('50000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', ' Proje ', 'USD', '') $$, 'a MEMBER creates a project');
select is((select name || '|' || version || '|' || coalesce(note, 'null') from api.projects where id = '50000000-0000-4000-8000-000000000001'), 'Proje|1|null', 'name is trimmed, a blank note is absent');

create function pg_temp.save(p_version integer, p_overrides jsonb default '{}') returns integer language sql as $$
  select version from api.save_project(
    '50000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', p_version,
    'Proje', coalesce(p_overrides->>'base', 'USD'), null, null,
    coalesce(p_overrides->'requirements', '[{"id":"53000000-0000-4000-8000-000000000001","productName":"İğne","productId":"52000000-0000-4000-8000-000000000001","requiredQuantity":"12345678901234567890.0047","comparisonUnit":"PIECE"},{"id":"53000000-0000-4000-8000-000000000002","productName":"Eldiven","requiredQuantity":"10","comparisonUnit":"BOX"}]'),
    array['51000000-0000-4000-8000-000000000002','51000000-0000-4000-8000-000000000001']::uuid[],
    coalesce(p_overrides->'quotes', '[{"id":"54000000-0000-4000-8000-000000000001","supplierId":"51000000-0000-4000-8000-000000000001","currency":"EUR","quoteDate":"2026-12-01","items":[{"id":"55000000-0000-4000-8000-000000000001","requirementId":"53000000-0000-4000-8000-000000000001","unitPrice":"0.0047","quotedUnit":"BOX","unitsPerQuotedUnit":"50","moq":"100"}]}]'),
    coalesce(p_overrides->'costs', '[{"id":"56000000-0000-4000-8000-000000000001","supplierId":"51000000-0000-4000-8000-000000000001","kind":"COST","category":"FREIGHT","fixedAmount":"100.10","fixedCurrency":"EUR","includeInComparison":true,"alreadyIncludedInQuote":false,"allocationMethod":"BY_MERCHANDISE_VALUE"}]'),
    coalesce(p_overrides->'rates', '[{"fromCurrency":"EUR","rate":"1.0843"}]'));
$$;

select is(pg_temp.save(1), 2, 'the whole aggregate saves in one call and the version advances once');
select is((select requirements->0->>'requiredQuantity' from api.projects where id = '50000000-0000-4000-8000-000000000001'), '12345678901234567890.0047', 'a quantity survives exactly');
select is((select jsonb_typeof(quotes->0->'items'->0->'unitPrice') from api.projects where id = '50000000-0000-4000-8000-000000000001'), 'string', 'a price is a JSON string, never a number');
select is((select quotes->0->'items'->0->>'unitPrice' from api.projects where id = '50000000-0000-4000-8000-000000000001'), '0.0047', 'a price survives exactly');
select is((select additional_costs->0->>'fixedAmount' from api.projects where id = '50000000-0000-4000-8000-000000000001'), '100.10', 'a cost keeps the digits it was entered with');
select is((select supplier_ids::text from api.projects where id = '50000000-0000-4000-8000-000000000001'), '["51000000-0000-4000-8000-000000000002", "51000000-0000-4000-8000-000000000001"]', 'supplier order is the order given');
select is((select requirement_count || '/' || supplier_count || '/' || quote_count from api.projects where id = '50000000-0000-4000-8000-000000000001'), '2/2/1', 'the list counts are derived');

select throws_ok($$ select pg_temp.save(1) $$, 'P0001', null, 'a save naming an old version is refused');
select is((select version from api.projects where id = '50000000-0000-4000-8000-000000000001'), 2, '…and changes nothing');
select throws_ok($$ select pg_temp.save(2, '{"requirements":[{"id":"53000000-0000-4000-8000-000000000001","productName":"x","requiredQuantity":5,"comparisonUnit":"PIECE"}]}') $$, 'P0001', null, 'a JSON number is refused where a decimal string belongs');
select throws_ok($$ select pg_temp.save(2, '{"requirements":[{"id":"53000000-0000-4000-8000-000000000001","productName":"x","requiredQuantity":"0","comparisonUnit":"PIECE"}]}') $$, 'P0001', null, 'a zero requirement is refused');
select throws_ok($$ select pg_temp.save(2, '{"requirements":[]}') $$, '23503', null, 'a quote line cannot price a requirement that is gone');
select throws_ok($$ select pg_temp.save(2, '{"base":"EUR"}') $$, '23514', null, 'a rate from the base currency into itself is refused, so a base change cannot reinterpret old rates');
select throws_ok($$ select pg_temp.save(2, '{"costs":[{"id":"56000000-0000-4000-8000-000000000001","supplierId":"51000000-0000-4000-8000-000000000001","kind":"COST","category":"FREIGHT","fixedAmount":"1","fixedCurrency":"EUR","percentageRate":"5","percentageBase":"MERCHANDISE","includeInComparison":true,"alreadyIncludedInQuote":false,"allocationMethod":"BY_QUANTITY"}]}') $$, '23514', null, 'a cost has exactly one basis');
select throws_ok($$ select pg_temp.save(2, '{"costs":[{"id":"56000000-0000-4000-8000-000000000001","supplierId":"51000000-0000-4000-8000-000000000001","kind":"COST","category":"FREIGHT","fixedAmount":"1","fixedCurrency":"EUR","allocationMethod":"BY_QUANTITY"}]}') $$, 'P0001', null, 'a missing flag is refused, not defaulted');
select throws_ok($$ select pg_temp.save(2, '{"rates":[{"fromCurrency":"EUR","rate":"1","hidden":"x"}]}') $$, 'P0001', null, 'an unknown field is refused');
select is((select version || ':' || requirement_count || ':' || quote_count from api.projects where id = '50000000-0000-4000-8000-000000000001'), '2:2:1', 'every refused save left the aggregate exactly as it was');

select lives_ok($$ select api.set_project_active('50000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 2, false) $$, 'a project is archived, never deleted');

select pg_temp.act_as('bbbbbbbb-0000-4000-8000-000000000001');
select is((select count(*)::integer from api.projects), 0, 'another company sees no project');
select is((select count(*)::integer from app_data.quote_items), 0, '…and no child row');
select throws_ok($$ select pg_temp.save(3) $$, '42501', null, 'another company cannot save it');
select throws_ok($$ select api.save_project('50000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 3, 'x', 'USD', null, null, '[]', '{}', '[]', '[]', '[]') $$, 'P0001', null, '…nor by naming its own organisation');

select set_config('role', 'postgres', true);
update app_data.organizations set write_locked_at = now(), write_locked_by = 'aaaaaaaa-0000-4000-8000-000000000001', write_lock_reason = 'RESTORE' where id = '11111111-1111-4111-8111-111111111111';
select pg_temp.act_as('aaaaaaaa-0000-4000-8000-000000000001');
select throws_ok($$ select pg_temp.save(3) $$, '55006', null, 'the restore gate stops a save, even by the OWNER holding it');
select throws_ok($$ select api.create_project('50000000-0000-4000-8000-000000000009', '11111111-1111-4111-8111-111111111111', 'x', 'USD', null) $$, '55006', null, '…and a create');

select * from finish();
rollback;
