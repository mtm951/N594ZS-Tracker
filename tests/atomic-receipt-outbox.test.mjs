import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {materializeReceiptPurchase} from '../dev/order-receipt-planner.mjs';

const storeCode=fs.readFileSync(new URL('../app-17a-data-store.js',import.meta.url),'utf8');
const outboxCode=fs.readFileSync(new URL('../app-66-atomic-receipt-outbox.js',import.meta.url),'utf8');
const OUTBOX='n594zs_atomic_receipt_outbox_v1';
const OPT='n594zs_atomic_receipts_opt_in_v1';
const PENDING='n594zs_pending_cloud_v4';
const SNAP='n594zs_record_snapshot_v4';
const VERS='n594zs_record_versions_v1';
const RESOLVED='n594zs_atomic_receipt_resolutions_v1';

function storage(seed={},denyKey=null){
  const m=new Map(Object.entries(seed));
  return {
    getItem:k=>m.has(k)?m.get(k):null,
    setItem(k,v){if(k===denyKey)throw new Error('Storage quota exhausted');m.set(k,String(v))},
    removeItem:k=>m.delete(k),
    dump:()=>Object.fromEntries(m)
  };
}
function canonical(value){
  if(Array.isArray(value))return value.map(canonical);
  if(value&&typeof value==='object'){
    const out={};for(const k of Object.keys(value).sort())out[k]=canonical(value[k]);
    return out;
  }
  return value;
}
function stable(x){return JSON.stringify(canonical(x))}
function makeHarness({online=true,enabled=true,cloudConnected=true,seed=null,failKey=null,onRpc=null,onCloudRead=null,confirmResult=true,receiptSaveError=null}={}){
  const before=seed?.db||{
    parts:[{id:21,name:'TEST WASHER',stockQty:0,status:'Order',unit:'ea'}],
    orders:[{id:31,item:'TEST WASHER',partId:21,qty:4,receivedQty:0,inventoryApplied:false,status:'Ordered',updates:[]}],
    projects:[],settings:{showCosts:true},logs:[],docs:[],checklists:[]
  };
  const db=structuredClone(before),base={
    'part:21':stable(seed?.baseline?.parts?.[0]||db.parts[0]),
    'order:31':stable(seed?.baseline?.orders?.[0]||db.orders[0])
  };
  const versions={'part:21':seed?.baseline?.partVersion||2,'order:31':seed?.baseline?.orderVersion||3};
  for(const [type,rows] of [['purchase',db.purchases],['invoice',db.invoices]])for(const row of rows||[]){
    base[type+':'+row.id]=stable(row);versions[type+':'+row.id]=1;
  }
  const initial=seed?.storage||{[OPT]:enabled?'1':'0',[SNAP]:JSON.stringify(base),[VERS]:JSON.stringify(versions)};
  const localStorage=storage(initial,failKey);
  const rpcCalls=[],cloudReads=[],saved=[],statuses=[],alerts=[],safetyExports=[];
  let lastModal='';
  let oldSaveCount=0,oldLoadCount=0,signOutCount=0;
  const ctx={
    console:{...console,warn:()=>{}},JSON,Date,Map,Set,Array,Object,String,Number,Boolean,Math,Promise,Error,
    structuredClone,
    window:null,db,RECORD_ARRAYS:{part:'parts',order:'orders',purchase:'purchases',invoice:'invoices'},
    CLOUD_CLIENT_ID:'client-1',
    CLOUD_PENDING_KEY:PENDING,
    cloudRecordSnapshot:new Map(Object.entries(base)),
    cloudRecordVersions:new Map(Object.entries(versions)),
    cloudSession:cloudConnected?{user:{id:'user-1'}}:null,cloudWorkspaceId:cloudConnected?'workspace-1':null,
    cloudDirty:false,
    supa:{rpc:async(name,args)=>{
      assert.equal(name,'sync_tracker_records_atomic');
      rpcCalls.push(structuredClone(args));
      if(onRpc)return onRpc(name,args,rpcCalls.length);
      return {data:{
        applied:args.changes.map((r,i)=>({record_type:r.record_type,record_id:r.record_id,record_version:r.expected_version+1})),
        conflicts:[],replayed:false
      },error:null};
    },from:table=>{
      assert.equal(table,'tracker_records');
      return {select:()=>({eq:(_field,_value)=>({in:async(_field,ids)=>{
        cloudReads.push(ids);
        const journal=JSON.parse(localStorage.getItem(OUTBOX));
        if(onCloudRead)return onCloudRead(journal,ids);
        return {data:journal.changes.map(r=>({
          record_type:r.record_type,record_id:r.record_id,data:structuredClone(r.data),
          deleted_at:null,record_version:r.expected_version+1
        })),error:null};
      }})})};
    }},
    crypto:{randomUUID:()=> '11111111-1111-4111-8111-111111111111'},
    cloudRecordKey:(type,id)=>type+':'+String(id),cloudStableJSON:stable,
    localStorage,sessionStorage:storage(),navigator:{onLine:online},
    clone:structuredClone,arr:x=>Array.isArray(x)?x:[],
    canCloudEdit:()=>true,
    cloudStatusLabel:x=>statuses.push(x),
    toast:()=>{},
    persistBrowserData:async value=>{localStorage.setItem('cache',JSON.stringify(value))},
    DB_KEY:'cache',
    saveDB:message=>{
      assert.ok(localStorage.getItem(OUTBOX),'saveDB ran before durable journal');
      saved.push({message,db:structuredClone(ctx.db)});
      if(receiptSaveError)throw new Error(receiptSaveError);
    },
    renderAll:()=>{},
    alert:x=>alerts.push(String(x)),
    confirm:()=>confirmResult,
    modalHeader:()=>'',openModal:html=>{lastModal=html},esc:String,
    APP_VERSION:'5.19.21',today:()=> '2026-09-23',
    downloadJSON:(data,filename)=>safetyExports.push({data:structuredClone(data),filename}),
    document:{querySelector:()=>null},
    saveCloudState:async()=>{
      oldSaveCount++;
      localStorage.removeItem(PENDING);
      return {applied:[]};
    },
    loadCloudState:async()=>{oldLoadCount++},
    forceCloudReload:async()=>{oldLoadCount++},
    openCloudAccount:()=>{},
    cloudSignOut:async()=>{signOutCount++},
  };
  ctx.window=ctx;
  vm.createContext(ctx);
  vm.runInContext(storeCode,ctx,{filename:'app-17a-data-store.js'});
  vm.runInContext(outboxCode,ctx,{filename:'app-66-atomic-receipt-outbox.js'});
  return {ctx,db,localStorage,rpcCalls,cloudReads,saved,statuses,alerts,safetyExports,lastModal:()=>lastModal,
    oldSaveCount:()=>oldSaveCount,oldLoadCount:()=>oldLoadCount,signOutCount:()=>signOutCount};
}
function receiptWork(tx){
  tx.update('part',21,p=>{p.stockQty+=2;p.status='On Hand';
    p.receiptHistory=[{id:71,orderUpdateId:71,orderId:31,date:'2026-09-23',qty:2}]});
  tx.update('order',31,o=>{o.receivedQty+=2;o.updates.push({id:71,date:'2026-09-23',text:'Received 2 ea (partial receipt).'})});
}

// A legitimate Order may have no linked inventory Part. In production this
// is still journaled atomically as an Order-only receipt; it simply cannot
// credit inventory that does not exist.
{
  const source={
    parts:[{id:21,name:'TEST PART',stockQty:0,status:'On Hand',unit:'ea'}],
    orders:[{id:31,item:'TEST ITEM',partId:null,qty:4,receivedQty:0,inventoryApplied:false,status:'Ordered',updates:[]}],
    projects:[],settings:{showCosts:true},logs:[],docs:[],checklists:[]
  };
  const h=makeHarness({enabled:false,seed:{db:source}});
  const orderOnly=tx=>tx.update('order',31,o=>{
    o.receivedQty=2;o.updates.push({id:71,date:'2026-09-23',text:'Received 2 ea (partial receipt).'});
  });
  assert.equal(h.ctx.atomicReceiptOutbox.shouldHandle(),true,'legacy opt-out disabled production receipts');
  h.ctx.atomicReceiptOutbox.stage(orderOnly,'Unlinked production receipt');
  const journal=JSON.parse(h.localStorage.getItem(OUTBOX));
  assert.equal(journal.changes.length,1);
  assert.equal(journal.changes[0].record_type,'order');
  assert.equal(h.saved.length,1);
  assert.equal(h.db.parts[0].stockQty,0,'order-only receipt credited unrelated stock');
  await h.ctx.saveCloudState();
  assert.equal(h.rpcCalls.length,1,'order-only receipt bypassed atomic RPC');
  assert.equal(h.localStorage.getItem(OUTBOX),null);
  assert.equal(h.db.orders[0].receivedQty,2);
}

// A part must not merely exist somewhere in inventory: the Order's linked
// Part must be one of the records actually updated by this receipt.
{
  const h=makeHarness();
  const before=structuredClone(h.db);
  const orderOnly=tx=>tx.update('order',31,o=>{o.receivedQty=2});
  assert.throws(()=>h.ctx.atomicReceiptOutbox.stage(orderOnly,'Missing stock update'),
    /linked to inventory Part 21 but that Part was not updated/);
  assert.deepEqual(h.db,before);
  assert.equal(h.saved.length,0);
}

// Every pending transaction must expose the read-only supervised review,
 // even before the journal is formally marked blocked. This prevents a safe
 // cloud mismatch check from trapping the owner behind only Retry/Compare.
 {
   const h=makeHarness();
   h.ctx.atomicReceiptOutbox.stage(receiptWork,'Pending review fixture');
   h.ctx.atomicReceiptOutbox.openSettings();
   assert.match(h.lastModal(),/Retry Pending Transaction/);
   assert.match(h.lastModal(),/Compare Local \/ Cloud Safely/);
   assert.match(h.lastModal(),/Open Supervised Conflict Review/);
 }
 
{
  const h=makeHarness();
  assert.equal(h.ctx.atomicReceiptOutbox.enabled(),true);
  h.ctx.atomicReceiptOutbox.stage(receiptWork,'Two washers received');
  const pending=JSON.parse(h.localStorage.getItem(OUTBOX));
  assert.equal(pending.changes.length,2);
  assert.equal(pending.before.length,2);
  assert.equal(h.saved.length,1);
  assert.equal(h.saved[0].db.parts[0].stockQty,2);
  assert.equal(h.saved[0].db.orders[0].receivedQty,2);
  assert.equal(h.localStorage.getItem(PENDING),'1');
  assert.equal(pending.operationId,'11111111-1111-4111-8111-111111111111');
  assert.deepEqual(pending.changes.map(x=>x.expected_version).sort(),[2,3]);
  assert.equal(pending.changes.find(x=>x.record_type==='part').data.receiptHistory[0].qty,2);
  const outcome=await h.ctx.saveCloudState();
  assert.equal(outcome.applied.length,0,'normal guarded sync should have no leftover fixture changes');
  assert.equal(h.rpcCalls.length,1,'atomic RPC did not receive a single linked request');
  assert.equal(h.localStorage.getItem(OUTBOX),null,'acknowledged journal not cleared');
  assert.equal(h.oldSaveCount(),1,'general sync should follow atomic acknowledgement');
  const versions=JSON.parse(h.localStorage.getItem(VERS));
  assert.equal(versions['part:21'],3);assert.equal(versions['order:31'],4);
  const snapshot=JSON.parse(h.localStorage.getItem(SNAP));
  assert.equal(JSON.parse(snapshot['part:21']).stockQty,2);
  assert.equal(JSON.parse(snapshot['order:31']).receivedQty,2);
}
{
  // An offline receipt is locally journaled; attempts to receive another
  // shipment while that operation remains pending are safely rejected.
  const h=makeHarness({online:false});
  h.ctx.atomicReceiptOutbox.stage(receiptWork,'Offline receipt');
  const first=h.localStorage.getItem(OUTBOX);
  const result=await h.ctx.saveCloudState();
  assert.equal(result.pending,true);
  assert.equal(h.rpcCalls.length,0);
  assert.equal(h.localStorage.getItem(OUTBOX),first);
  assert.throws(()=>h.ctx.atomicReceiptOutbox.stage(receiptWork,'Duplicate'),/earlier receipt is still pending/);
  assert.equal(h.db.parts[0].stockQty,2);
}
{
  // After a crash between journal and asynchronous cache write, replay
  // reconstructs the SAME records, IDs, data and server operation ID.
  const h1=makeHarness({online:false});
  const original=structuredClone(h1.db);
  h1.ctx.atomicReceiptOutbox.stage(receiptWork,'Crash fixture');
  const storageAfterCrash=h1.localStorage.dump();
  const h2=makeHarness({seed:{db:original,storage:storageAfterCrash}});
  assert.equal(h2.db.parts[0].stockQty,0);
  await h2.ctx.loadCloudState(true);
  assert.equal(h2.oldLoadCount(),1,'pending journal prevented normal cloud loading after successful replay');
  assert.equal(h2.db.parts[0].stockQty,2);
  assert.equal(h2.db.orders[0].receivedQty,2);
  assert.equal(h2.rpcCalls.length,1);
  const outcome={success:h2.localStorage.getItem(OUTBOX)===null};
  assert.equal(outcome.success,true);
  assert.equal(h2.rpcCalls[0].operation_id,JSON.parse(storageAfterCrash[OUTBOX]).operationId);
  assert.equal(h2.localStorage.getItem(OUTBOX),null);
}
{
  // A transport failure leaves the exact payload ready for a same-ID retry.
  let calls=0;
  const h=makeHarness({onRpc:async(_name,args)=>{
    calls++;
    if(calls===1)return {data:null,error:new Error('Simulated timeout')};
    return {data:{applied:args.changes.map(r=>({
      record_type:r.record_type,record_id:r.record_id,record_version:r.expected_version+1
    })),conflicts:[],replayed:true},error:null};
  }});
  h.ctx.atomicReceiptOutbox.stage(receiptWork,'Retry fixture');
  const payload=h.localStorage.getItem(OUTBOX);
  const failed=await h.ctx.saveCloudState();
  assert.equal(failed.pending,true);
  assert.equal(h.oldSaveCount(),0);
  assert.equal(h.localStorage.getItem(OUTBOX),payload);
  const result=await h.ctx.saveCloudState();
  assert.equal(result.applied.length,0);
  assert.equal(calls,2);
  assert.deepEqual(h.rpcCalls[0],h.rpcCalls[1]);
  assert.equal(h.localStorage.getItem(OUTBOX),null);
}
{
  const h=makeHarness({onRpc:async()=>({data:{applied:[],conflicts:[
    {record_type:'part',record_id:'21',expected_version:2,actual_version:3}
  ]},error:null})});
  h.ctx.atomicReceiptOutbox.stage(receiptWork,'Conflict fixture');
  const result=await h.ctx.saveCloudState();
  assert.equal(result.pending,true);
  assert.equal(h.oldSaveCount(),0);
  assert.equal(JSON.parse(h.localStorage.getItem(OUTBOX)).blocked,true);
  assert.equal(h.localStorage.getItem(PENDING),'1');
  assert.equal(h.ctx.cloudRecordVersions.get('part:21'),2);
  await assert.rejects(h.ctx.loadCloudState(true),/awaiting atomic cloud sync/);
  assert.equal(h.oldLoadCount(),0,'cloud reloaded over a pending conflicting receipt');
  assert.equal(h.rpcCalls.length,1,'a blocked conflict was retried automatically');
  await h.ctx.forceCloudReload();
  assert.equal(h.oldLoadCount(),0);
}
{
  // No server operation can be queued if local journal persistence failed.
  const h=makeHarness({failKey:OUTBOX});
  const old=structuredClone(h.db);
  assert.throws(()=>h.ctx.atomicReceiptOutbox.stage(receiptWork,'Storage full'),/Storage quota exhausted/);
  assert.deepEqual(h.db,old);
  assert.equal(h.saved.length,0);
  assert.equal(h.localStorage.getItem(OUTBOX),null);
}
{
  // Existing unrelated unsynced changes must not silently hitchhike on a
  // receipt's server request and evade normal conflict detection.
  const h=makeHarness();
  h.localStorage.setItem(PENDING,'1');
  const old=structuredClone(h.db);
  assert.throws(()=>h.ctx.atomicReceiptOutbox.stage(receiptWork,'Prior pending'),/Other changes are waiting/);
  assert.deepEqual(h.db,old);
}
{
  // Journal identity is bound to both workspace and authenticated user.
  const h=makeHarness({online:false});
  h.ctx.atomicReceiptOutbox.stage(receiptWork,'Identity fixture');
  h.ctx.cloudSession={user:{id:'different-user'}};
  const result=await h.ctx.saveCloudState();
  assert.equal(result.pending,true);
  assert.equal(h.rpcCalls.length,0);
  await assert.rejects(h.ctx.loadCloudState(true),/different workspace or account/);
}
{
  // v5.19.41: receipts are production-default in an authenticated workspace.
  // The old per-device opt-in key must no longer disable them.
  const h=makeHarness({enabled:false});
  assert.equal(h.ctx.atomicReceiptOutbox.enabled(),true);
  assert.equal(h.ctx.atomicReceiptOutbox.shouldHandle(),true);
  assert.equal(h.ctx.atomicReceiptOutbox.hasPending(),false);
}
{
  // A genuinely local/unconnected tracker still falls back to the scoped
  // local transaction path rather than trying to call a cloud RPC.
  const h=makeHarness({enabled:false,cloudConnected:false});
  assert.equal(h.ctx.atomicReceiptOutbox.enabled(),false);
  assert.equal(h.ctx.atomicReceiptOutbox.shouldHandle(),false);
}
{
  // Two triggers (the save timer and a reconnect) must not send the same
  // operation twice or race the legacy sync while waiting on the server.
  let release;
  const h=makeHarness({onRpc:async(_name,args)=>new Promise(resolve=>{
    release=()=>resolve({data:{
      applied:args.changes.map(r=>({
        record_type:r.record_type,record_id:r.record_id,record_version:r.expected_version+1
      })),
      conflicts:[],replayed:false
    },error:null});
  })});
  h.ctx.atomicReceiptOutbox.stage(receiptWork,'Concurrent save fixture');
  const a=h.ctx.saveCloudState();
  const b=h.ctx.saveCloudState();
  await new Promise(resolve=>setImmediate(resolve)); // recovery runs before RPC
  assert.equal(h.rpcCalls.length,1);
  release();
  await Promise.all([a,b]);
  assert.equal(h.rpcCalls.length,1);
  assert.equal(h.oldSaveCount(),1);
  assert.equal(h.localStorage.getItem(OUTBOX),null);
}

{
  // An obsolete local "off" flag from older releases cannot bypass the
  // production receipt path or overtake an offline pending operation.
  const h=makeHarness({online:false});
  h.ctx.atomicReceiptOutbox.stage(receiptWork,'Pending before legacy opt-out');
  h.localStorage.setItem(OPT,'0');
  assert.equal(h.ctx.atomicReceiptOutbox.enabled(),true);
  assert.equal(h.ctx.atomicReceiptOutbox.shouldHandle(),true,
    'legacy receipt preference bypassed production protection');
  assert.throws(()=>h.ctx.atomicReceiptOutbox.stage(receiptWork,'Second receipt'),/earlier receipt is still pending/);
}

{
  // Two tabs on the same device share the journal but not their in-memory DB.
  // A stale second tab must restore the staged receipt BEFORE it acknowledges
  // the cloud RPC; otherwise its normal sync could undo the received stock.
  const sender=makeHarness({online:false});
  const stale=structuredClone(sender.db);
  sender.ctx.atomicReceiptOutbox.stage(receiptWork,'Cross-tab fixture');
  const second=makeHarness({seed:{db:stale,storage:sender.localStorage.dump()}});
  await second.ctx.saveCloudState();
  assert.equal(second.db.parts[0].stockQty,2);
  assert.equal(second.db.orders[0].receivedQty,2);
  assert.equal(second.rpcCalls.length,1);
  assert.equal(second.oldSaveCount(),1);
  assert.equal(second.localStorage.getItem(OUTBOX),null);
}

{
  // Switching accounts is necessary to return to the owner of an abandoned
  // browser journal. The owner cannot sign out with a receipt pending, but a
  // different account can leave without erasing the journal.
  const h=makeHarness({online:false});
  h.ctx.atomicReceiptOutbox.stage(receiptWork,'Identity switch fixture');
  const journal=h.localStorage.getItem(OUTBOX);
  await h.ctx.cloudSignOut();
  assert.equal(h.signOutCount(),0);
  assert.match(h.alerts[0],/Sync it before signing out/);
  h.ctx.cloudSession={user:{id:'different-user'}};
  await h.ctx.cloudSignOut();
  assert.equal(h.signOutCount(),1);
  assert.equal(h.localStorage.getItem(OUTBOX),journal);
}


// Blocked receipts can be read-only compared against the cloud. Only an
// EXACT data match, after explicit user confirmation, may acknowledge a
// stale journal without writing a second receipt to Supabase.
{
  const h=makeHarness();
  h.ctx.atomicReceiptOutbox.stage(receiptWork,'Matching journal');
  const journal=JSON.parse(h.localStorage.getItem(OUTBOX));
  h.localStorage.setItem(OUTBOX,JSON.stringify({...journal,blocked:true}));
  h.ctx.atomicReceiptOutbox.openSettings();
  assert.match(h.lastModal(),/Open Supervised Conflict Review/);
  assert.doesNotMatch(h.lastModal(),/Retry Pending Receipt/);
  const result=await h.ctx.atomicReceiptOutbox.reviewConflict();
  assert.equal(result.matched,true);
  assert.equal(result.resolved,true);
  assert.equal(h.cloudReads.length,1);
  assert.equal(h.rpcCalls.length,0,'read-only cloud match tried to resend a receipt');
  assert.equal(h.localStorage.getItem(OUTBOX),null);
  assert.equal(h.oldSaveCount(),1,'remaining ordinary changes were not checked');
  const archive=JSON.parse(h.localStorage.getItem(RESOLVED));
  assert.equal(archive.length,1);
  assert.equal(archive[0].operationId,journal.operationId);
  assert.equal(archive[0].journal.blocked,true);
  assert.equal(JSON.parse(h.localStorage.getItem(VERS))['part:21'],3);
  assert.equal(JSON.parse(h.localStorage.getItem(VERS))['order:31'],4);
}
{
  // The very incident behind the blocked UI: a legacy order-only receipt
  // with NO linked Part. Reconciliation clears only its journal after an
  // exact cloud match; it never credits inventory or calls the atomic RPC.
  const order={id:31,item:'Numb',partId:null,qty:4,receivedQty:2,
    status:'Ordered',updates:[{id:71,date:'2026-09-23',
      text:'Received 2 ea (partial receipt).'}]};
  const prior={...structuredClone(order),receivedQty:0,updates:[]};
  const operation={
    format:'N594ZS_ATOMIC_RECEIPT_V1',operationId:'legacy-order-only',
    workspaceId:'workspace-1',userId:'user-1',createdAt:'2026-09-23T16:22:50Z',
    blocked:true,changes:[{record_type:'order',record_id:'31',data:order,
      deleted_at:null,expected_version:3,updated_client:'client-1'}],
    before:[{key:'order:31',data:prior}]
  };
  const h=makeHarness({enabled:false,seed:{
    db:{parts:[{id:21,name:'UNLINKED TEST PART',stockQty:0,unit:'ea'}],
      orders:[order],projects:[],settings:{},logs:[],docs:[],checklists:[]},
    storage:{[OPT]:'0',[OUTBOX]:JSON.stringify(operation),[PENDING]:'1'}
  }});
  h.ctx.atomicReceiptOutbox.openSettings();
  assert.match(h.lastModal(),/Inventory protection is automatic/);
  assert.match(h.lastModal(),/Order receipts: Protected/);
  assert.match(h.lastModal(),/Inventory adjustments: Protected/);
  assert.match(h.lastModal(),/Part use \/ consumption: Protected/);
  assert.match(h.lastModal(),/Purchase stock receipts: Protected/);
  assert.doesNotMatch(h.lastModal(),/Enable Receipt Testing|Turn Off for New Receipts|Enable Atomic Adjustment Testing|Enable Atomic Reserve/);
  assert.match(h.lastModal(),/no linked Part update/);
  assert.match(h.lastModal(),/Open Supervised Conflict Review/);
  const result=await h.ctx.atomicReceiptOutbox.reviewConflict();
  assert.equal(result.resolved,true);
  assert.equal(h.ctx.atomicReceiptOutbox.enabled(),true);
  assert.equal(h.db.parts[0].stockQty,0,'legacy order-only recovery credited inventory');
  assert.equal(h.db.orders[0].receivedQty,2,'legacy order-only recovery lost receipt quantity');
  assert.equal(h.rpcCalls.length,0);
  assert.equal(h.localStorage.getItem(OUTBOX),null);
}
{
  // Matching just the received QUANTITY is not enough. Another device
  // could have changed the Part or an unrelated Order field.
  const h=makeHarness({onCloudRead:journal=>({
    data:journal.changes.map(r=>({
      record_type:r.record_type,record_id:r.record_id,deleted_at:null,
      record_version:r.expected_version+1,
      data:r.record_type==='part'?{...r.data,stockQty:99}:r.data
    })),error:null
  })});
  h.ctx.atomicReceiptOutbox.stage(receiptWork,'Divergent cloud');
  const journal=JSON.parse(h.localStorage.getItem(OUTBOX));
  h.localStorage.setItem(OUTBOX,JSON.stringify({...journal,blocked:true}));
  const result=await h.ctx.atomicReceiptOutbox.reviewConflict();
  assert.equal(result.matched,false);
  assert.equal(result.differing.length,1);
  assert.equal(h.rpcCalls.length,0);
  assert.ok(h.localStorage.getItem(OUTBOX),'divergent cloud cleared the pending receipt');
  assert.equal(h.localStorage.getItem(RESOLVED),null);
  assert.equal(h.oldSaveCount(),0);
  assert.match(h.alerts.at(-1),/Nothing was changed or discarded/);
}
{
  const h=makeHarness({confirmResult:false});
  h.ctx.atomicReceiptOutbox.stage(receiptWork,'Consent required');
  const e=JSON.parse(h.localStorage.getItem(OUTBOX));
  h.localStorage.setItem(OUTBOX,JSON.stringify({...e,blocked:true}));
  const result=await h.ctx.atomicReceiptOutbox.reviewConflict();
  assert.equal(result.matched,true);
  assert.equal(result.resolved,false);
  assert.ok(h.localStorage.getItem(OUTBOX),'journal cleared without explicit confirmation');
  assert.equal(h.oldSaveCount(),0);
}
{
  // Storage failure must retain the ONLY live journal rather than claiming
  // a matched receipt has been safely acknowledged.
  const h=makeHarness({failKey:RESOLVED});
  h.ctx.atomicReceiptOutbox.stage(receiptWork,'Archive fails');
  const e=JSON.parse(h.localStorage.getItem(OUTBOX));
  h.localStorage.setItem(OUTBOX,JSON.stringify({...e,blocked:true}));
  const result=await h.ctx.atomicReceiptOutbox.reviewConflict();
  assert.equal(result.matched,false);
  assert.match(result.error,/Storage quota exhausted/);
  assert.ok(h.localStorage.getItem(OUTBOX));
  assert.equal(h.oldSaveCount(),0);
}
{
  const h=makeHarness({online:false});
  h.ctx.atomicReceiptOutbox.stage(receiptWork,'No network');
  const e=JSON.parse(h.localStorage.getItem(OUTBOX));
  h.localStorage.setItem(OUTBOX,JSON.stringify({...e,blocked:true}));
  await h.ctx.atomicReceiptOutbox.reviewConflict();
  assert.equal(h.cloudReads.length,0);
  assert.ok(h.localStorage.getItem(OUTBOX));
}


// The regular Core Backup (db only) cannot preserve a pending browser-only
// journal. Download a separate immutable diagnostic/safety copy BEFORE any
// conflict resolution, even when the device is offline and atomic mode is off.
{
  const h=makeHarness({online:false});
  h.ctx.atomicReceiptOutbox.stage(receiptWork,'Archive fixture');
  const raw=h.localStorage.getItem(OUTBOX);
  const e=JSON.parse(raw);
  h.localStorage.setItem(OUTBOX,JSON.stringify({...e,blocked:true}));
  h.localStorage.setItem(OPT,'0');
  h.ctx.atomicReceiptOutbox.openSettings();
  assert.match(h.lastModal(),/Download Pending Receipt Safety Copy/);
  const exported=h.ctx.atomicReceiptOutbox.exportPendingJournal();
  assert.equal(h.safetyExports.length,1);
  assert.match(h.safetyExports[0].filename,/N594ZS_Atomic_Receipt_Safety_/);
  assert.equal(exported.status,'blocked');
  assert.equal(exported.journal.operationId,e.operationId);
  assert.equal(exported.journal.changes.length,2);
  assert.equal(exported.journal.before.length,2);
  assert.equal(exported.localRecords.find(x=>x.record_type==='part').data.stockQty,2);
  assert.equal(exported.cloudVersions['part:21'],2);
  assert.equal(exported.cloudVersions['order:31'],3);
  assert.equal(exported.cloudPending,true);
  assert.equal(h.localStorage.getItem(OUTBOX),JSON.stringify({...e,blocked:true}));
  assert.equal(h.rpcCalls.length,0,'safety export submitted a receipt');
  assert.equal(h.oldSaveCount(),0,'safety export triggered legacy sync');
  assert.equal(h.oldLoadCount(),0,'safety export reloaded shared data');
}
{
  // Even malformed browser storage must be exportable for supervised review,
  // rather than hiding the safety button due to journal validation failure.
  const bad='{broken-pending-json';
  const h=makeHarness({seed:{storage:{[OUTBOX]:bad,[PENDING]:'1',[OPT]:'0'}}});
  h.ctx.atomicReceiptOutbox.openSettings();
  assert.match(h.lastModal(),/Download Pending Receipt Safety Copy/);
  const exported=h.ctx.atomicReceiptOutbox.exportPendingJournal();
  assert.equal(exported.status,'unreadable');
  assert.equal(exported.rawJournal,bad);
  assert.ok(exported.validationError);
  assert.equal(h.localStorage.getItem(OUTBOX),bad);
  assert.equal(h.safetyExports.length,1);
  assert.equal(h.rpcCalls.length,0);
}
{
  const h=makeHarness();
  assert.equal(h.ctx.atomicReceiptOutbox.exportPendingJournal(),false);
  assert.equal(h.safetyExports.length,0);
  assert.match(h.alerts.at(-1),/No pending atomic receipt/);
}


// A deleted older, UNLINKED test Order cannot be replayed. The originating
// device has already removed that Order; only an explicitly approved local
// archive of the protected journal can unblock ordinary guarded sync.
function deletedTestFixture(){
  const previous={id:31,item:'Numb',qty:4,partId:null,receivedQty:0,
    status:'Ordered',updates:[]};
  const staged={...structuredClone(previous),receivedQty:2,
    receivedDate:'2026-09-23',updates:[{id:71,date:'2026-09-23',
      text:'Received 2 ea (partial receipt).'}]};
  const journal={
    format:'N594ZS_ATOMIC_RECEIPT_V1',
    operationId:'older-unlinked-test',
    workspaceId:'workspace-1',userId:'user-1',
    createdAt:'2026-09-23T16:22:50Z',blocked:true,
    changes:[{record_type:'order',record_id:'31',data:staged,
      deleted_at:null,expected_version:2,updated_client:'client-1'}],
    before:[{key:'order:31',data:previous}]
  };
  const deleted={
    record_type:'order',record_id:'31',
    data:{...structuredClone(staged),updates:[{id:72,date:'2026-09-23',
      text:'Received 2 ea (partial receipt).'}]},
    deleted_at:'2026-09-23T20:06:53Z',record_version:4
  };
  const seed={
    db:{parts:[{id:21,name:'Unrelated real aircraft part',stockQty:8}],
      orders:[],projects:[],settings:{},logs:[],docs:[],checklists:[]},
    baseline:{parts:[{id:21,name:'Unrelated real aircraft part',stockQty:8}],
      orders:[previous],partVersion:3,orderVersion:2},
    storage:{[OPT]:'0',[OUTBOX]:JSON.stringify(journal),[PENDING]:'1',
      [SNAP]:JSON.stringify({'part:21':stable({id:21,name:'Unrelated real aircraft part',stockQty:8}),
        'order:31':stable(previous)}),[VERS]:JSON.stringify({'part:21':3,'order:31':2})}
  };
  return {previous,staged,journal,deleted,seed};
}
{
  const f=deletedTestFixture();
  const h=makeHarness({enabled:false,seed:f.seed,onCloudRead:()=>({
    data:[structuredClone(f.deleted)],error:null
  })});
  h.ctx.atomicReceiptOutbox.exportPendingJournal();
  const result=await h.ctx.atomicReceiptOutbox.reviewConflict();
  assert.equal(result.deleted,true);
  assert.equal(result.resolved,true);
  assert.equal(h.cloudReads.length,2,'deleted Order needs a second read after confirmation');
  assert.equal(h.rpcCalls.length,0,'deleted receipt was sent to atomic RPC');
  assert.equal(h.oldLoadCount(),0,'recovery overwrote the entire local cache');
  assert.equal(h.oldSaveCount(),1,'remaining guarded sync was not resumed');
  assert.equal(h.db.parts[0].stockQty,8,'archive changed real physical inventory');
  assert.equal(h.db.orders.length,0,'deleted Order was resurrected');
  assert.equal(h.localStorage.getItem(OUTBOX),null,'archived journal remained blocked');
  const archive=JSON.parse(h.localStorage.getItem(RESOLVED));
  assert.equal(archive.length,1);
  assert.equal(archive[0].reason,'deleted-unlinked-test-order');
  assert.equal(archive[0].journal.operationId,f.journal.operationId);
  assert.equal(archive[0].cloudTombstone.record_version,4);
  assert.equal(JSON.parse(h.localStorage.getItem(VERS))['order:31'],4);
  assert.equal(JSON.parse(h.localStorage.getItem(SNAP))['order:31'],undefined);
  assert.equal(h.safetyExports.length,1,'original journal safety export is missing');
}
{
  const f=deletedTestFixture();
  const h=makeHarness({enabled:false,seed:f.seed,confirmResult:false,
    onCloudRead:()=>({data:[structuredClone(f.deleted)],error:null})});
  const result=await h.ctx.atomicReceiptOutbox.reviewConflict();
  assert.equal(result.resolved,false);
  assert.equal(h.cloudReads.length,1);
  assert.ok(h.localStorage.getItem(OUTBOX),'journal cleared without consent');
  assert.equal(h.localStorage.getItem(RESOLVED),null);
  assert.equal(h.oldSaveCount(),0);
  assert.equal(h.rpcCalls.length,0);
}
{
  // A browser that still contains this Order could have unsaved local
  // edits. Even if the server deleted it, DO NOT offer one-click archival.
  const f=deletedTestFixture();
  f.seed.db.orders=[structuredClone(f.staged)];
  const h=makeHarness({seed:f.seed,
    onCloudRead:()=>({data:[structuredClone(f.deleted)],error:null})});
  const result=await h.ctx.atomicReceiptOutbox.reviewConflict();
  assert.equal(result.resolved,false);
  assert.equal(result.deleted,true);
  assert.ok(h.localStorage.getItem(OUTBOX));
  assert.equal(h.oldSaveCount(),0);
  assert.match(h.alerts.at(-1),/still exists locally/);
}
{
  // Never archive if the journal affects a linked Part, or the cloud row
  // doesn't represent the very same quantity and item as the old test.
  const f=deletedTestFixture();
  f.journal.changes[0].data.partId=21;
  f.seed.storage[OUTBOX]=JSON.stringify(f.journal);
  const h=makeHarness({seed:f.seed,
    onCloudRead:()=>({data:[structuredClone(f.deleted)],error:null})});
  const result=await h.ctx.atomicReceiptOutbox.reviewConflict();
  assert.equal(result.resolved,undefined);
  assert.ok(h.localStorage.getItem(OUTBOX));
  assert.equal(h.localStorage.getItem(RESOLVED),null);
  assert.equal(h.oldSaveCount(),0);
}
{
  const f=deletedTestFixture();
  const h=makeHarness({seed:f.seed,failKey:RESOLVED,
    onCloudRead:()=>({data:[structuredClone(f.deleted)],error:null})});
  const result=await h.ctx.atomicReceiptOutbox.reviewConflict();
  assert.equal(result.matched,false);
  assert.match(result.error,/Storage quota exhausted/);
  assert.ok(h.localStorage.getItem(OUTBOX),'archive failure lost original journal');
  assert.equal(h.oldSaveCount(),0);
}
{
  const f=deletedTestFixture();
  let reads=0;
  const h=makeHarness({seed:f.seed,onCloudRead:()=>{
    reads++;
    return {data:[{...structuredClone(f.deleted),record_version:reads===1?4:5}],error:null};
  }});
  const result=await h.ctx.atomicReceiptOutbox.reviewConflict();
  assert.equal(result.matched,false);
  assert.match(result.error,/changed during recovery/);
  assert.ok(h.localStorage.getItem(OUTBOX),'race condition lost journal');
  assert.equal(h.oldSaveCount(),0);
}


const ADJUST_OPT='n594zs_atomic_adjustments_opt_in_v1';

// Manual adjustments now use the SAME production replay-safe journal as
// receipts. Legacy per-device preference keys cannot turn protection off.
{
  const h=makeHarness({enabled:false});
  h.localStorage.setItem(ADJUST_OPT,'0');
  assert.equal(h.ctx.atomicReceiptOutbox.shouldHandle('adjustment'),true);
  assert.equal(h.ctx.atomicReceiptOutbox.adjustmentsEnabled(),true);
  assert.equal(h.ctx.atomicReceiptOutbox.shouldHandle('consumption'),true);
  assert.equal(h.ctx.atomicReceiptOutbox.consumptionEnabled(),true);
  assert.equal(h.ctx.atomicReceiptOutbox.shouldHandle('purchase'),true);
  assert.equal(h.ctx.atomicReceiptOutbox.purchaseReceiptsEnabled(),true);
  assert.equal(h.ctx.atomicReceiptOutbox.enabled(),true,'production receipts were not active');
  const adjust=tx=>tx.update('part',21,p=>{
    p.inventoryAdjustments=[{id:501,date:'2026-09-24',delta:-1,reason:'Count correction',notes:'Fixture'}];
  });
  h.ctx.atomicReceiptOutbox.stageAdjustment(adjust,'Inventory count corrected');
  const journal=JSON.parse(h.localStorage.getItem(OUTBOX));
  assert.equal(journal.operationKind,'adjustment');
  assert.equal(journal.changes.length,1);
  assert.equal(journal.changes[0].record_type,'part');
  assert.equal(journal.changes[0].data.inventoryAdjustments[0].delta,-1);
  assert.equal(h.localStorage.getItem(PENDING),'1');
  const first=await h.ctx.saveCloudState();
  assert.equal(first.applied.length,0);
  assert.equal(h.rpcCalls.length,1);
  assert.equal(h.rpcCalls[0].changes.length,1);
  assert.equal(h.localStorage.getItem(OUTBOX),null);
  assert.equal(h.ctx.cloudRecordVersions.get('part:21'),3);
  h.ctx.atomicReceiptOutbox.stageAdjustment(tx=>tx.update('part',21,p=>{
    p.inventoryAdjustments.push({id:502,date:'2026-09-24',delta:1,reason:'Reversal',reverses:501});
  }),'Adjustment reversed');
  await h.ctx.saveCloudState();
  assert.equal(h.rpcCalls.length,2);
  assert.equal(h.db.parts[0].inventoryAdjustments.length,2);
  assert.equal(h.ctx.cloudRecordVersions.get('part:21'),4);
  assert.equal(h.db.parts[0].stockQty,0,'manual adjustment mutated stock baseline');
}

// Strict scope: an adjustment may append exactly ONE Part history entry
// and must not silently modify part metadata or unrelated workspace data.
for(const work of [
  tx=>tx.update('part',21,p=>{p.stockQty=99}),
  tx=>tx.update('part',21,p=>{p.inventoryAdjustments=[{id:601,delta:1},{id:602,delta:2}]}),
  tx=>{tx.update('part',21,p=>{p.inventoryAdjustments=[{id:601,delta:1}]});tx.update('order',31,o=>{o.receivedQty=2})},
  tx=>{tx.update('part',21,p=>{p.inventoryAdjustments=[{id:601,delta:1}]});throw new Error('unrelated workspace edit')},
  tx=>tx.update('part',21,p=>{p.inventoryAdjustments=[{id:601,delta:0}]}),
]){
  const h=makeHarness({enabled:false});
  h.localStorage.setItem(ADJUST_OPT,'1');
  const before=structuredClone(h.db);
  // A normal code path uses only tx.updates; reject mixed/wrong effects.
  const candidate=work.toString().includes('unrelated workspace edit')?
    tx=>{tx.update('part',21,p=>{p.inventoryAdjustments=[{id:601,delta:1}]});h.db.settings.showCosts=false}:work;
  assert.throws(()=>h.ctx.atomicReceiptOutbox.stageAdjustment(candidate,'Invalid adjustment'),
    /Atomic adjustment/);
  assert.deepEqual(h.db,before);
  assert.equal(h.saved.length,0);
  assert.equal(h.localStorage.getItem(OUTBOX),null);
}

// An adjustment with pending sync refuses a second receipt or adjustment.
// A storage failure never leaves a local physical count change.
{
  const h=makeHarness({enabled:false});
  h.localStorage.setItem(ADJUST_OPT,'1');
  const work=tx=>tx.update('part',21,p=>{p.inventoryAdjustments=[{id:701,delta:2}]});
  h.ctx.atomicReceiptOutbox.stageAdjustment(work,'Found two');
  assert.throws(()=>h.ctx.atomicReceiptOutbox.stageAdjustment(work,'Duplicate'),/still pending/);
  assert.throws(()=>h.ctx.atomicReceiptOutbox.stage(receiptWork,'Receipt blocked'),/still pending/);
  assert.equal(h.db.parts[0].inventoryAdjustments.length,1);
}
{
  const h=makeHarness({enabled:false,failKey:OUTBOX});
  h.localStorage.setItem(ADJUST_OPT,'1');
  const before=structuredClone(h.db);
  assert.throws(()=>h.ctx.atomicReceiptOutbox.stageAdjustment(
    tx=>tx.update('part',21,p=>{p.inventoryAdjustments=[{id:801,delta:1}]}),'Storage failure'
  ),/Storage quota exhausted/);
  assert.deepEqual(h.db,before);
  assert.equal(h.saved.length,0);
  assert.equal(h.rpcCalls.length,0);
}

// The production saveDB normalizer fills default adjustment properties.
// The staged journal must already be canonical or recoverLocal will refuse
// to replay what looks like an unexpected intervening local edit.
{
  const h=makeHarness({enabled:false});
  h.localStorage.setItem(ADJUST_OPT,'1');
  const rawSave=h.ctx.saveDB;
  h.ctx.saveDB=message=>{
    h.db.parts[0].inventoryAdjustments=h.db.parts[0].inventoryAdjustments.map(row=>({
      ...row,id:row.id||1001,date:row.date||'2026-09-24',
      delta:Number(row.delta)||0,reason:row.reason||'Adjustment',
      notes:row.notes||'',reverses:row.reverses||null
    }));
    return rawSave(message);
  };
  h.ctx.atomicReceiptOutbox.stageAdjustment(
    tx=>tx.update('part',21,p=>{p.inventoryAdjustments=[{
      id:1001,date:'2026-09-24',delta:2,reason:'Found / recovered',notes:'Fixture',reverses:null
    }]}),'Canonical found part'
  );
  assert.deepEqual(h.saved[0].db.parts[0],h.db.parts[0]);
  const result=await h.ctx.saveCloudState();
  assert.equal(result.applied.length,0);
  assert.equal(h.rpcCalls.length,1,'post-save normalization blocked the atomic journal');
  assert.equal(h.localStorage.getItem(OUTBOX),null);
}

// Offline journal survives a reload and replays exactly once after reconnect.
// A version conflict leaves it intact for explicit cloud comparison.
{
  const h=makeHarness({enabled:false,online:false});
  h.localStorage.setItem(ADJUST_OPT,'1');
  h.ctx.atomicReceiptOutbox.stageAdjustment(
    tx=>tx.update('part',21,p=>{p.inventoryAdjustments=[{id:901,delta:-1}]}),'Offline correction'
  );
  const offline=await h.ctx.saveCloudState();
  assert.equal(offline.pending,true);
  assert.equal(h.rpcCalls.length,0);
  const seed={db:{parts:[{id:21,name:'TEST WASHER',stockQty:0,status:'Order',unit:'ea'}],
     orders:[{id:31,item:'TEST WASHER',partId:21,qty:4,receivedQty:0,inventoryApplied:false,status:'Ordered',updates:[]}],
     projects:[],settings:{showCosts:true},logs:[],docs:[],checklists:[]},
     storage:h.localStorage.dump()};
  const recovered=makeHarness({enabled:false,seed});
  await recovered.ctx.atomicReceiptOutbox.recoverLocal();
  assert.equal(recovered.db.parts[0].inventoryAdjustments.length,1);
  await recovered.ctx.saveCloudState();
  assert.equal(recovered.rpcCalls.length,1);
  assert.equal(recovered.db.parts[0].inventoryAdjustments.length,1);
  assert.equal(recovered.localStorage.getItem(OUTBOX),null);
}
{
  const h=makeHarness({enabled:false,onRpc:()=>({data:{
    applied:[],conflicts:[{record_type:'part',record_id:'21',cloud_version:7}],replayed:false
  },error:null})});
  h.localStorage.setItem(ADJUST_OPT,'1');
  h.ctx.atomicReceiptOutbox.stageAdjustment(
    tx=>tx.update('part',21,p=>{p.inventoryAdjustments=[{id:902,delta:-1}]}),'Conflicting correction'
  );
  const blocked=await h.ctx.saveCloudState();
  assert.equal(blocked.pending,true);
  assert.equal(JSON.parse(h.localStorage.getItem(OUTBOX)).blocked,true);
  assert.equal(h.rpcCalls.length,1);
  const reviewed=await h.ctx.atomicReceiptOutbox.reviewConflict();
  assert.equal(reviewed.resolved,true,'exact cloud-match review failed');
  assert.equal(h.rpcCalls.length,1,'review accidentally re-applied adjustment');
  assert.equal(h.localStorage.getItem(OUTBOX),null);
}

console.log('production atomic receipt journal, replay and crash recovery tests passed');

 // Explicit experimental accounting operation; no live backend involved.
{
  const source={parts:[{id:21,name:'TEST WASHER',stockQty:0,status:'Order'}],
    orders:[{id:31,item:'TEST WASHER',vendor:'Test',partId:21,qty:4,receivedQty:0,unitPrice:2,shipping:1,tax:.4,status:'Ordered',updates:[]}],
    purchases:[],invoices:[],projects:[],settings:{},logs:[],docs:[],checklists:[]};
  const h=makeHarness({seed:{db:source},online:false});
  const r=materializeReceiptPurchase(source.orders[0],2,'2026-09-23');
  const meta={receipts:[{orderId:31,qty:2,purchase:r.purchase,invoice:r.invoice}]};
  const work=tx=>{receiptWork(tx);tx.write('purchase',r.purchase.id,r.purchase);tx.write('invoice',r.invoice.id,r.invoice)};
  h.ctx.atomicReceiptOutbox.stage(work,'Accounting fixture','order-accounting',meta);
  const journal=JSON.parse(h.localStorage.getItem(OUTBOX));
  assert.equal(journal.changes.length,4);
  assert.equal(journal.changes.filter(x=>x.expected_version===0).length,2);
  assert.equal(h.db.parts[0].stockQty,2);
  assert.equal(h.db.invoices[0].total,4.7);
  // Simulate a crash before browser-cache persistence: recover from journal.
  const restarted=makeHarness({seed:{db:source,storage:h.localStorage.dump()}});
  await restarted.ctx.atomicReceiptOutbox.recoverLocal();
  assert.equal(restarted.db.purchases.length,1);
  assert.equal(restarted.db.invoices.length,1);
  assert.equal(restarted.db.parts[0].stockQty,2);
  await restarted.ctx.atomicReceiptOutbox.recoverLocal();
  assert.equal(restarted.db.purchases.length,1);
  await restarted.ctx.saveCloudState();
  assert.equal(restarted.rpcCalls.length,1);
  assert.equal(restarted.localStorage.getItem(OUTBOX),null);
  const bad=makeHarness({seed:{db:source}});
  assert.throws(()=>bad.ctx.atomicReceiptOutbox.stage(tx=>{work(tx);tx.update('invoice',r.invoice.id,i=>{i.total=99})},'bad','order-accounting',meta),/financial records mismatch/);
  assert.deepEqual(bad.db,source);
  assert.equal(bad.localStorage.getItem(OUTBOX),null);
}

{
  const o={id:31,item:'TEST WASHER',vendor:'Test',orderNumber:'TEST-PO',partId:21,qty:4,receivedQty:0,unitPrice:2,shipping:1,tax:.4,status:'Ordered',updates:[]};
  const r=materializeReceiptPurchase(o,4,'2026-09-23');
  const source={parts:[{id:21,stockQty:4,status:'On Hand'}],orders:[{...o,receivedQty:4,status:'Received'}],purchases:[r.purchase],invoices:[r.invoice],projects:[],logs:[],settings:{},docs:[],checklists:[]};
  const actual={vendor:'Test',order:'TEST-PO',invoice:'FINAL-1',invoiceDate:'2026-09-24',subtotal:8,shipping:.8,tax:.4,total:9.2,lines:[{purchaseId:r.purchase.id,description:o.item,qty:4,unitPrice:2,subtotal:8,shipping:.8,tax:.4}]};
  const plannerCode=fs.readFileSync(new URL('../app-81-order-receipt-accounting.js',import.meta.url),'utf8');
  const h=makeHarness({seed:{db:source},online:false});
  vm.runInContext(plannerCode,h.ctx);
  const plan=h.ctx.orderReceiptAccounting.planInvoiceReconciliation(actual,h.db.purchases,h.db.invoices);
  const work=tx=>{for(const c of plan.changes){tx.write('purchase',c.purchase.id,c.purchase);tx.write('invoice',c.invoice.id,c.invoice)}};
  h.ctx.atomicReceiptOutbox.stage(work,'Reconcile fixture','invoice-reconciliation',{actual});
  const journal=JSON.parse(h.localStorage.getItem(OUTBOX));
  assert.equal(journal.changes.length,2);
  assert.ok(journal.changes.every(c=>c.expected_version===1));
  assert.equal(h.db.invoices[0].total,9.2);
  assert.deepEqual(h.db.parts,source.parts);assert.deepEqual(h.db.orders,source.orders);
  const restarted=makeHarness({seed:{db:source,storage:h.localStorage.dump()}});
  await restarted.ctx.atomicReceiptOutbox.recoverLocal();
  assert.equal(restarted.db.invoices[0].total,9.2);
  assert.deepEqual(restarted.db.parts,source.parts);
  await restarted.ctx.saveCloudState();
  assert.equal(restarted.rpcCalls.length,1);
  assert.equal(restarted.localStorage.getItem(OUTBOX),null);
  const bad=makeHarness({seed:{db:source}});
  vm.runInContext(plannerCode,bad.ctx);
  assert.throws(()=>bad.ctx.atomicReceiptOutbox.stage(tx=>{work(tx);tx.update('part',21,p=>{p.stockQty++})},'bad','invoice-reconciliation',{actual}),/outside the validated proposal/);
  assert.deepEqual(bad.db,source);assert.equal(bad.localStorage.getItem(OUTBOX),null);
}

// Two independent browser journals against one version-checked server model.
// This intentionally models the inspected SQL transaction contract, not a
// live database integration test. Each device has its own operation ID.
function sharedReceiptServer(source){
  const records=new Map(),operations=new Map();
  for(const [type,array,version] of [['part','parts',2],['order','orders',3],['purchase','purchases',1],['invoice','invoices',1]])
    for(const r of source[array]||[])records.set(type+':'+r.id,{record_type:type,record_id:String(r.id),record_version:version,data:structuredClone(r),deleted_at:null});
  const rpc=async(_name,args)=>{
    const prior=operations.get(args.operation_id);
    if(prior){
      assert.equal(stable(prior.changes),stable(args.changes),'operation ID reused with different payload');
      return {data:{...structuredClone(prior.result),replayed:true},error:null};
    }
    const conflicts=[];
    for(const c of args.changes){
      const row=records.get(c.record_type+':'+c.record_id);
      if((row?.record_version||0)!==c.expected_version)conflicts.push({...row,record_type:c.record_type,record_id:c.record_id,expected_version:c.expected_version,actual_version:row?.record_version||0});
    }
    if(conflicts.length)return {data:{applied:[],conflicts,replayed:false},error:null};
    const applied=[];
    for(const c of args.changes){
      const row={record_type:c.record_type,record_id:c.record_id,data:structuredClone(c.data),record_version:c.expected_version+1,deleted_at:null};
      records.set(c.record_type+':'+c.record_id,row);
      applied.push({record_type:row.record_type,record_id:row.record_id,record_version:row.record_version});
    }
    const result={applied,conflicts:[],replayed:false};
    operations.set(args.operation_id,{changes:structuredClone(args.changes),result:structuredClone(result)});
    return {data:result,error:null};
  };
  return {rpc,records,operations,read:(_journal,ids)=>({data:[...records.values()].filter(r=>ids.includes(r.record_id)).map(r=>structuredClone(r)),error:null})};
}
{
  const source={parts:[{id:21,name:'TEST WASHER',stockQty:10,status:'Order'}],
    orders:[{id:31,item:'TEST WASHER',vendor:'Test',orderNumber:'PO-RACE',partId:21,qty:4,receivedQty:0,unitPrice:2,shipping:1,tax:.4,status:'Ordered',updates:[]}],
    purchases:[],invoices:[],projects:[],settings:{},logs:[],docs:[],checklists:[]};
  const server=sharedReceiptServer(source);
  const a=makeHarness({seed:{db:source},onRpc:server.rpc,onCloudRead:server.read});
  const b=makeHarness({seed:{db:source},onRpc:server.rpc,onCloudRead:server.read});
  b.ctx.crypto.randomUUID=()=> '22222222-2222-4222-8222-222222222222';
  const r=materializeReceiptPurchase(source.orders[0],2,'2026-09-23');
  const meta={receipts:[{orderId:31,qty:2,purchase:r.purchase,invoice:r.invoice}]};
  const work=tx=>{receiptWork(tx);tx.write('purchase',r.purchase.id,r.purchase);tx.write('invoice',r.invoice.id,r.invoice)};
  a.ctx.atomicReceiptOutbox.stage(work,'Device A receipt','order-accounting',meta);
  b.ctx.atomicReceiptOutbox.stage(work,'Device B receipt','order-accounting',meta);
  const [first,second]=await Promise.all([a.ctx.saveCloudState(),b.ctx.saveCloudState()]);
  assert.equal(server.operations.size,1);
  assert.equal(server.records.get('part:21').data.stockQty,12);
  assert.equal(server.records.get('order:31').data.receivedQty,2);
  assert.equal([...server.records.values()].filter(x=>x.record_type==='purchase').length,1);
  assert.equal([...server.records.values()].filter(x=>x.record_type==='invoice').length,1);
  assert.equal(server.records.get('invoice:'+r.invoice.id).data.total,4.7);
  assert.equal(a.localStorage.getItem(OUTBOX),null);
  assert.equal(second.pending,true);
  assert.equal(JSON.parse(b.localStorage.getItem(OUTBOX)).blocked,true);
  assert.equal(b.oldSaveCount(),0);
  const reviewed=await b.ctx.atomicReceiptOutbox.reviewConflict();
  assert.equal(reviewed.resolved,true,'identical cloud receipt should be safely acknowledged');
  assert.equal(b.localStorage.getItem(OUTBOX),null);
  assert.equal(server.operations.size,1);
}
{
  const o={id:31,item:'TEST WASHER',vendor:'Test',orderNumber:'PO-FINAL',partId:21,qty:4,receivedQty:0,unitPrice:2,shipping:1,tax:.4,status:'Ordered',updates:[]};
  const r=materializeReceiptPurchase(o,4,'2026-09-23');
  const source={parts:[{id:21,stockQty:4,status:'On Hand'}],orders:[{...o,receivedQty:4,status:'Received'}],purchases:[r.purchase],invoices:[r.invoice],projects:[],logs:[],settings:{},docs:[],checklists:[]};
  const server=sharedReceiptServer(source),plannerCode=fs.readFileSync(new URL('../app-81-order-receipt-accounting.js',import.meta.url),'utf8');
  const devices=[makeHarness({seed:{db:source},onRpc:server.rpc,onCloudRead:server.read}),makeHarness({seed:{db:source},onRpc:server.rpc,onCloudRead:server.read})];
  devices[1].ctx.crypto.randomUUID=()=> '22222222-2222-4222-8222-222222222222';
  for(let i=0;i<devices.length;i++){
    const h=devices[i];vm.runInContext(plannerCode,h.ctx);
    const shipping=i?0.7:0.8;
    const actual={vendor:'Test',order:'PO-FINAL',invoice:'FINAL-1',invoiceDate:'2026-09-24',subtotal:8,shipping,tax:.4,total:i?9.1:9.2,lines:[{purchaseId:r.purchase.id,description:o.item,qty:4,unitPrice:2,subtotal:8,shipping,tax:.4}]};
    const plan=h.ctx.orderReceiptAccounting.planInvoiceReconciliation(actual,h.db.purchases,h.db.invoices);
    h.ctx.atomicReceiptOutbox.stage(tx=>{for(const c of plan.changes){tx.write('purchase',c.purchase.id,c.purchase);tx.write('invoice',c.invoice.id,c.invoice)}},'Device invoice correction','invoice-reconciliation',{actual});
  }
  await Promise.all(devices.map(h=>h.ctx.saveCloudState()));
  assert.equal(server.operations.size,1);
  assert.equal(server.records.get('invoice:'+r.invoice.id).data.total,9.2);
  assert.equal(server.records.get('part:21').data.stockQty,4);
  assert.equal(devices[0].localStorage.getItem(OUTBOX),null);
  assert.equal(JSON.parse(devices[1].localStorage.getItem(OUTBOX)).blocked,true);
  const review=await devices[1].ctx.atomicReceiptOutbox.reviewConflict();
  assert.notEqual(review.resolved,true,'different financial correction must not be silently acknowledged');
  assert.ok(devices[1].localStorage.getItem(OUTBOX));
  assert.equal(devices[1].oldSaveCount(),0);
  assert.equal(server.operations.size,1);
}
console.log('two-device shared-server receipt and invoice conflict simulations passed');

{
  const plannerCode=fs.readFileSync(new URL('../app-81-order-receipt-accounting.js',import.meta.url),'utf8');
  const adapterCode=fs.readFileSync(new URL('../dev/order-receipt-integration.js',import.meta.url),'utf8');
  const source={parts:[{id:21,stockQty:3,status:'On Hand'}],orders:[{id:31,item:'TEST HOSE',vendor:'Test',orderNumber:'PO-PENDING',partId:21,qty:4,receivedQty:0,unitPrice:2,shipping:'',tax:'',status:'Ordered',updates:[]}],purchases:[],invoices:[],projects:[],logs:[],settings:{},docs:[],checklists:[]};
  const h=makeHarness({seed:{db:source}});
  vm.runInContext(plannerCode,h.ctx);
  const r=h.ctx.orderReceiptAccounting.planPendingReceipt(source.orders[0],4,'2026-09-23');
  source.orders[0]={...source.orders[0],receivedQty:4,status:'Received',accountingPending:[structuredClone(r)]};
  const server=sharedReceiptServer(source);
  const device=makeHarness({seed:{db:source},onRpc:server.rpc,onCloudRead:server.read});
  vm.runInContext(plannerCode,device.ctx);vm.runInContext(adapterCode,device.ctx);
  const actual={vendor:'Test',order:'PO-PENDING',invoice:'FINAL-PENDING',invoiceDate:'2026-09-24',subtotal:8,shipping:1,tax:.4,total:9.4,lines:[{sourceKey:r.sourceKey,description:'TEST HOSE',qty:4,unitPrice:2,subtotal:8,shipping:1,tax:.4}]};
  const bad=makeHarness({seed:{db:source}});
  vm.runInContext(plannerCode,bad.ctx);
  const plan=bad.ctx.orderReceiptAccounting.planPendingInvoiceCompletion(actual,bad.db.orders,bad.db.purchases,bad.db.invoices);
  const work=tx=>{for(const c of plan.changes){tx.update('order',c.orderId,o=>{o.accountingPending=[c.completed]});tx.write('purchase',c.purchase.id,c.purchase);tx.write('invoice',c.invoice.id,c.invoice)}};
  assert.throws(()=>bad.ctx.atomicReceiptOutbox.stage(tx=>{work(tx);tx.update('part',21,p=>{p.stockQty++})},'bad','pending-accounting-completion',{actual}),/outside the validated proposal/);
  assert.deepEqual(bad.db,source);
  device.ctx.experimentalOrderAccounting.completePending(actual);
  const journal=JSON.parse(device.localStorage.getItem(OUTBOX));
  assert.equal(journal.changes.length,3);
  assert.equal(journal.changes.filter(c=>c.expected_version===0).length,2);
  assert.deepEqual(device.db.parts,source.parts);
  assert.equal(device.db.orders[0].receivedQty,4);
  assert.equal(device.db.orders[0].accountingPending[0].status,'completed');
  const restarted=makeHarness({seed:{db:source,storage:device.localStorage.dump()},onRpc:server.rpc,onCloudRead:server.read});
  await restarted.ctx.atomicReceiptOutbox.recoverLocal();
  assert.equal(restarted.db.purchases.length,1);
  assert.equal(restarted.db.invoices[0].total,9.4);
  assert.deepEqual(restarted.db.parts,source.parts);
  await restarted.ctx.saveCloudState();
  assert.equal(restarted.localStorage.getItem(OUTBOX),null);
  assert.equal(server.records.get('part:21').data.stockQty,3);
  assert.equal(server.operations.size,1);
}
console.log('pending accounting completion atomic scope and crash replay fixtures passed');

{
  const plannerCode=fs.readFileSync(new URL('../app-81-order-receipt-accounting.js',import.meta.url),'utf8');
  const adapterCode=fs.readFileSync(new URL('../dev/order-receipt-integration.js',import.meta.url),'utf8');
  const a={id:31,item:'TEST HOSE',vendor:'Test',orderNumber:'PO-MIX',partId:21,qty:4,receivedQty:0,unitPrice:2,shipping:1,tax:.4,status:'Ordered',updates:[]};
  const b={...a,id:32,item:'TEST CLAMP',partId:null,qty:2,unitPrice:3,shipping:'',tax:''};
  const priced=materializeReceiptPurchase(a,4,'2026-09-23');
  const source={parts:[{id:21,stockQty:3,status:'On Hand'}],orders:[{...a,receivedQty:4,status:'Received'},{...b,receivedQty:2,status:'Received'}],purchases:[priced.purchase],invoices:[priced.invoice],projects:[],logs:[],settings:{},docs:[],checklists:[]};
  const base=makeHarness({seed:{db:source}});vm.runInContext(plannerCode,base.ctx);
  const r=base.ctx.orderReceiptAccounting.planPendingReceipt(b,2,'2026-09-23');
  // Existing harness establishes the first order's cloud baseline only.
  source.orders[0]={...source.orders[1],accountingPending:[structuredClone(r)]};
  source.orders[1]={...a,receivedQty:4,status:'Received'};
  // Keep fixture order 31 as baseline-bearing pending row, and 32 as priced.
  // Remap both source IDs consistently before initializing journals.
  const pa={...a,id:32},pb={...b,id:31};
  const pp=materializeReceiptPurchase(pa,4,'2026-09-23');
  const pr=base.ctx.orderReceiptAccounting.planPendingReceipt(pb,2,'2026-09-23');
  source.orders=[{...pb,receivedQty:2,status:'Received',accountingPending:[structuredClone(pr)]},{...pa,receivedQty:4,status:'Received'}];
  source.purchases=[pp.purchase];source.invoices=[pp.invoice];
  const actual={vendor:'Test',order:'PO-MIX',invoice:'FINAL-MIX',invoiceDate:'2026-09-24',subtotal:14,shipping:2,tax:.8,total:16.8,lines:[{purchaseId:pp.purchase.id,description:'TEST HOSE',qty:4,unitPrice:2,subtotal:8,shipping:1,tax:.4},{sourceKey:pr.sourceKey,description:'TEST CLAMP',qty:2,unitPrice:3,subtotal:6,shipping:1,tax:.4}]};
  const server=sharedReceiptServer(source),h=makeHarness({seed:{db:source},onRpc:server.rpc,onCloudRead:server.read});
  vm.runInContext(plannerCode,h.ctx);vm.runInContext(adapterCode,h.ctx);
  const partial={...actual,lines:[actual.lines[0]],subtotal:8,shipping:1,tax:.4,total:9.4};
  assert.throws(()=>h.ctx.experimentalOrderAccounting.reconcile(partial),/pending receipts/);
  assert.deepEqual(h.db,source);
  h.ctx.experimentalOrderAccounting.completeMixed(actual);
  const journal=JSON.parse(h.localStorage.getItem(OUTBOX));
  assert.equal(journal.changes.length,5);
  assert.equal(journal.changes.filter(c=>c.expected_version===0).length,2);
  assert.deepEqual(h.db.parts,source.parts);
  assert.equal(h.db.orders[0].accountingPending[0].status,'completed');
  const restarted=makeHarness({seed:{db:source,storage:h.localStorage.dump()},onRpc:server.rpc,onCloudRead:server.read});
  await restarted.ctx.atomicReceiptOutbox.recoverLocal();
  await restarted.ctx.saveCloudState();
  assert.equal(restarted.localStorage.getItem(OUTBOX),null);
  assert.equal(server.records.get('part:21').data.stockQty,3);
  assert.equal([...server.records.values()].filter(x=>x.record_type==='invoice').reduce((n,x)=>n+Math.round(x.data.total*100),0),1680);
  assert.equal(server.operations.size,1);
}
console.log('mixed invoice journal and partial reconciliation guard passed');
