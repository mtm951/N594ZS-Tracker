-- Actual PostgreSQL receipt/reconciliation tests, disposable CI only.
begin;
do $test$
declare
  ws uuid := gen_random_uuid();
  actor uuid := '11111111-1111-4111-8111-111111111111';
  op uuid := gen_random_uuid();
  req jsonb;
  res jsonb;
  before_finance jsonb;
  denied boolean := false;
begin
  insert into public.workspaces values(ws,'Receipt fixture','receipt-'||ws);
  insert into public.workspace_members values(ws,actor,'owner');
  perform set_config('request.jwt.claim.sub',actor::text,true);
  insert into public.tracker_records(workspace_id,record_type,record_id,data) values
    (ws,'part','21','{"id":21,"stockQty":10}'),
    (ws,'order','31','{"id":31,"receivedQty":0}'),
    (ws,'order','32','{"id":32,"receivedQty":0}');
  req := '[
    {"record_type":"part","record_id":"21","expected_version":1,"data":{"id":21,"stockQty":12}},
    {"record_type":"order","record_id":"31","expected_version":1,"data":{"id":31,"receivedQty":2}},
    {"record_type":"purchase","record_id":"order-receipt:31:2","expected_version":0,"data":{"id":"order-receipt:31:2","qty":2,"inventoryAppliedQty":2}},
    {"record_type":"invoice","record_id":"receipt:order-receipt:31:2","expected_version":0,"data":{"id":"receipt:order-receipt:31:2","total":4.7,"totalIsQuotedEstimate":true}},
    {"record_type":"order","record_id":"32","expected_version":1,"data":{"id":32,"receivedQty":1,"accountingPending":[{"sourceKey":"order-receipt:32:1","status":"pending"}]}}
  ]'::jsonb;
  res := public.sync_tracker_records_atomic(ws,op,req);
  if jsonb_array_length(res->'applied')<>5 then raise exception 'Receipt did not apply all five records'; end if;
  res := public.sync_tracker_records_atomic(ws,op,req);
  if res->>'replayed'<>'true' then raise exception 'Receipt replay failed'; end if;
  res := public.sync_tracker_records_atomic(ws,gen_random_uuid(),req);
  if jsonb_array_length(res->'applied')<>0 or jsonb_array_length(res->'conflicts')<>5 then raise exception 'Stale receipt not rejected'; end if;
  if (select data->>'stockQty' from public.tracker_records where workspace_id=ws and record_type='part' and record_id='21')<>'12' then raise exception 'Wrong stock after replay'; end if;
  select data into before_finance from public.tracker_records where workspace_id=ws and record_type='part' and record_id='21';
  req := '[
    {"record_type":"purchase","record_id":"order-receipt:31:2","expected_version":1,"data":{"id":"order-receipt:31:2","qty":2,"inventoryAppliedQty":2,"actualInvoiceNumber":"FINAL"}},
    {"record_type":"invoice","record_id":"receipt:order-receipt:31:2","expected_version":1,"data":{"id":"receipt:order-receipt:31:2","total":4.5,"actualInvoiceNumber":"FINAL"}},
    {"record_type":"purchase","record_id":"order-receipt:32:1","expected_version":0,"data":{"id":"order-receipt:32:1","qty":1,"actualInvoiceNumber":"FINAL"}},
    {"record_type":"invoice","record_id":"receipt:order-receipt:32:1","expected_version":0,"data":{"id":"receipt:order-receipt:32:1","total":3.5,"actualInvoiceNumber":"FINAL"}},
    {"record_type":"order","record_id":"32","expected_version":2,"data":{"id":32,"receivedQty":1,"accountingPending":[{"sourceKey":"order-receipt:32:1","status":"completed"}]}}
  ]'::jsonb;
  -- Force a late conflict after earlier changes, verify nothing escapes.
  res := public.sync_tracker_records_atomic(ws,gen_random_uuid(),jsonb_set(req,'{4,expected_version}','1'));
  if jsonb_array_length(res->'applied')<>0 or jsonb_array_length(res->'conflicts')<>1 then raise exception 'Mixed rollback not reported'; end if;
  if exists(select 1 from public.tracker_records where workspace_id=ws and record_id='order-receipt:32:1') then raise exception 'Pending purchase escaped rollback'; end if;
  if (select data->>'total' from public.tracker_records where workspace_id=ws and record_id='receipt:order-receipt:31:2')<>'4.7' then raise exception 'Prior invoice escaped rollback'; end if;
  op := gen_random_uuid();
  res := public.sync_tracker_records_atomic(ws,op,req);
  if jsonb_array_length(res->'applied')<>5 then raise exception 'Mixed completion failed'; end if;
  res := public.sync_tracker_records_atomic(ws,op,req);
  if res->>'replayed'<>'true' then raise exception 'Mixed replay failed'; end if;
  if (select sum((data->>'total')::numeric) from public.tracker_records where workspace_id=ws and record_type='invoice')<>8 then raise exception 'Final expense mismatch'; end if;
  if (select data from public.tracker_records where workspace_id=ws and record_type='part' and record_id='21')<>before_finance then raise exception 'Inventory changed during financial completion'; end if;
  if (select count(*) from public.tracker_atomic_operations where workspace_id=ws)<>2 then raise exception 'Unexpected operation ledger count'; end if;
  perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000000',true);
  begin
    perform public.sync_tracker_records_atomic(ws,gen_random_uuid(),req);
  exception when others then denied := SQLERRM like '%Edit access required%'; end;
  if not denied then raise exception 'Unauthorized write succeeded'; end if;
  raise notice 'Actual PostgreSQL receipt, stale versions, mixed rollback, replay and permission tests passed';
end;
$test$;
rollback;
