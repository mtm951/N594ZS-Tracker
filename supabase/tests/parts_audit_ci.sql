-- Disposable real PostgreSQL test of the existing production RPC used by
-- per-part audit reconciliation. No connection to any production database.
begin;
do $test$
declare
  ws uuid := gen_random_uuid();
  actor uuid := '11111111-1111-4111-8111-111111111111';
  op uuid := gen_random_uuid();
  req jsonb;
  res jsonb;
  baseline jsonb;
  untouched jsonb;
  denied boolean := false;
begin
  insert into public.workspaces values(ws,'Parts audit fixture','audit-'||ws);
  insert into public.workspace_members values(ws,actor,'owner');
  perform set_config('request.jwt.claim.sub',actor::text,true);
  insert into public.tracker_records(workspace_id,record_type,record_id,data) values
    (ws,'part','21','{"id":21,"stockQty":10,"unit":"ft","inventoryAdjustments":[{"id":123,"delta":1,"reason":"Prior correction"}]}'),
    (ws,'log','31','{"id":31,"consumedParts":[{"id":99,"partId":21,"qty":2,"unit":"ft"}]}'),
    (ws,'order','41','{"id":41,"partId":21,"receivedQty":10}'),
    (ws,'purchase','51','{"id":51,"qty":10}'),
    (ws,'settings','singleton','{"partsInventoryAudit":{"id":101,"revision":2,"answers":[{"partId":21,"expected":9,"count":6.5}]}}');
  select data into baseline from public.tracker_records where workspace_id=ws and record_type='part' and record_id='21';
  select jsonb_agg(jsonb_build_array(record_type,record_id,data,record_version) order by record_type,record_id) into untouched
    from public.tracker_records where workspace_id=ws and record_type<>'part';
  req := jsonb_build_array(jsonb_build_object('record_type','part','record_id','21','expected_version',1,'data',
    jsonb_set(baseline,'{inventoryAdjustments}',(baseline->'inventoryAdjustments')||'[{"id":"parts-audit:101:21","delta":-2.5,"reason":"Count correction","date":"2026-12-21","notes":"Physically counted 6.5 ft","reverses":null}]'::jsonb)));
  res := public.sync_tracker_records_atomic(ws,op,req);
  if jsonb_array_length(res->'applied')<>1 then raise exception 'Count correction did not apply'; end if;
  res := public.sync_tracker_records_atomic(ws,op,req);
  if res->>'replayed'<>'true' then raise exception 'Correction retry did not replay'; end if;
  res := public.sync_tracker_records_atomic(ws,gen_random_uuid(),req);
  if jsonb_array_length(res->'applied')<>0 or jsonb_array_length(res->'conflicts')<>1 then raise exception 'Stale correction was not rejected'; end if;
  if (select data->>'stockQty' from public.tracker_records where workspace_id=ws and record_type='part' and record_id='21')<>'10' then raise exception 'Opening stock mutated'; end if;
  if (select jsonb_array_length(data->'inventoryAdjustments') from public.tracker_records where workspace_id=ws and record_type='part' and record_id='21')<>2 then raise exception 'Correction repeated or lost'; end if;
  if (select (data->>'stockQty')::numeric+(select sum((x->>'delta')::numeric) from jsonb_array_elements(data->'inventoryAdjustments') x)-2 from public.tracker_records where workspace_id=ws and record_type='part' and record_id='21')<>6.5 then raise exception 'Wrong resulting physical quantity'; end if;
  if (select jsonb_agg(jsonb_build_array(record_type,record_id,data,record_version) order by record_type,record_id) from public.tracker_records where workspace_id=ws and record_type<>'part')<>untouched then raise exception 'Unrelated records changed'; end if;
  if (select count(*) from public.tracker_atomic_operations where workspace_id=ws)<>1 then raise exception 'Unexpected operation ledger entries'; end if;
  perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000000',true);
  begin
    perform public.sync_tracker_records_atomic(ws,gen_random_uuid(),req);
  exception when others then denied := SQLERRM like '%Edit access required%'; end;
  if not denied then raise exception 'Unauthorized adjustment succeeded'; end if;
  raise notice 'PASS: real PostgreSQL count correction, append-only existing ledger, replay, stale Part rejection, unrelated records and authorization';
end;
$test$;
rollback;
