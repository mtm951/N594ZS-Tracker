import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const storeCode=fs.readFileSync(new URL('../app-17a-data-store.js',import.meta.url),'utf8');
const outboxCode=fs.readFileSync(new URL('../app-66-atomic-receipt-outbox.js',import.meta.url),'utf8');
const blockersCode=fs.readFileSync(new URL('../app-67-linked-order-blockers.js',import.meta.url),'utf8');
const OUTBOX='n594zs_atomic_receipt_outbox_v1';
const PENDING='n594zs_pending_cloud_v4';
const SNAP='n594zs_record_snapshot_v4';
const VERS='n594zs_record_versions_v1';

const clean=x=>JSON.parse(JSON.stringify(x));
function stable(x){
  if(Array.isArray(x))return x.map(stable);
  if(x&&typeof x==='object'){
    const out={};for(const k of Object.keys(x).sort())out[k]=stable(x[k]);return out;
  }
  return x;
}
const str=x=>JSON.stringify(stable(x));
function storage(seed={}){
  const map=new Map(Object.entries(seed));
  return {
    getItem:key=>map.has(key)?map.get(key):null,
    setItem:(key,val)=>map.set(key,String(val)),
    removeItem:key=>map.delete(key)
  };
}
function fixture(){
  return {
    parts:[{id:21,name:'Test panel light',stockQty:0,unit:'ea'}],
    orders:[{id:31,item:'Test panel light',projectId:41,partId:21,qty:4,
      receivedQty:0,status:'Ordered',unit:'ea',updates:[]}],
    projects:[{id:41,title:'Install test light',status:'Held Up',percent:40,
      blockers:'',updates:[],partsUsed:[],orderBlockerHeld:true,
      orderBlockers:[{id:71,orderId:31,description:'Waiting on panel light',
        requiredQty:2,status:'waiting',holdsProject:true}]}],
    logs:[],purchases:[],settings:{},aircraft:{}
  };
}
function harness(db=fixture(),{atomic=false,online=true,server=null}={}){
  let uid=900,modal='',saves=0;
  const events=[],rpc=[],alerts=[];
  const base={},versions={};
  for(const [type,array] of [['part','parts'],['order','orders'],['project','projects']]){
    for(const row of db[array]){
      const key=type+':'+row.id;base[key]=str(row);versions[key]=2;
    }
  }
  const localStorage=storage(atomic?{[SNAP]:JSON.stringify(base),[VERS]:JSON.stringify(versions)}:{});
  const ctx={
    console,JSON,Date,Map,Set,Array,Object,String,Number,Boolean,Math,Promise,
    structuredClone,window:null,db,RECORD_ARRAYS:{part:'parts',order:'orders',project:'projects',log:'logs',purchase:'purchases',invoice:'invoices'},
    localStorage,sessionStorage:storage(),navigator:{onLine:online},
    document:{getElementById:()=>null,querySelector:()=>null},
    uid:()=>++uid,today:()=> '2026-09-24',
    arr:x=>Array.isArray(x)?x:[],num:x=>Number(x)||0,esc:String,
    partById:id=>db.parts.find(x=>String(x.id)===String(id)),
    projectById:id=>db.projects.find(x=>String(x.id)===String(id)),
    projectName:id=>db.projects.find(x=>String(x.id)===String(id))?.title||'Unlinked',
    orderById:id=>db.orders.find(x=>String(x.id)===String(id)),
    orderReceivedQty:o=>Number(o.receivedQty)||0,
    saveDB:()=>{saves++;if(atomic)assert.ok(localStorage.getItem(OUTBOX),'Journal must predate saveDB');},
    openProjectDetail:()=>{},projectCloseoutAudit:()=>({issues:[],warnings:[],review:[],ready:true}),
    openModal:x=>{modal=x},modalHeader:()=>'',toast:(...x)=>events.push(x),alert:x=>alerts.push(x),
    confirm:()=>true,cloudRecordKey:(type,id)=>type+':'+id,cloudStableJSON:str,
    CLOUD_CLIENT_ID:'client-test',cloudRecordSnapshot:new Map(Object.entries(base)),
    cloudRecordVersions:new Map(Object.entries(versions)),
    cloudSession:{user:{id:'user-test'}},cloudWorkspaceId:'workspace-test',
    cloudDirty:false,canCloudEdit:()=>true,cloudStatusLabel:()=>{},
    crypto:{randomUUID:()=> '11111111-1111-4111-8111-111111111111'},
    persistBrowserData:async()=>{},renderAll:()=>{},DB_KEY:'test-db',
    saveCloudState:async()=>{localStorage.removeItem(PENDING);return {applied:[]}},
    loadCloudState:async()=>{},forceCloudReload:async()=>{},cloudSignOut:async()=>{},openCloudAccount:()=>{}
  };
  ctx.supa={rpc:async(name,args)=>{
    assert.equal(name,'sync_tracker_records_atomic');
    rpc.push(clean(args));
    if(server)return server(name,args,rpc.length);
    return {data:{applied:args.changes.map(r=>({record_type:r.record_type,
      record_id:r.record_id,record_version:r.expected_version+1})),
      conflicts:[],replayed:false},error:null};
  }};
  ctx.applyOrderReceipt=function(tx,orderId,amount,date){
    const order=tx.read('order',orderId);
    if(!(amount>0)||amount>order.qty-order.receivedQty)throw new Error('Bad receipt');
    const updateId=ctx.uid();
    tx.update('part',order.partId,p=>{
      p.stockQty+=amount;
      p.receiptHistory=[...(p.receiptHistory||[]),{id:updateId,orderId,qty:amount}];
    });
    tx.update('order',orderId,o=>{
      o.receivedQty+=amount;
      o.status=o.receivedQty===o.qty?'Received':'Ordered';
      o.updates.push({id:updateId,date:date||ctx.today(),text:'Received '+amount});
    });
    return amount;
  };
  ctx.window=ctx;
  vm.createContext(ctx);
  vm.runInContext(storeCode,ctx,{filename:'app-17a-data-store.js'});
  if(atomic)vm.runInContext(outboxCode,ctx,{filename:'app-66-atomic-receipt-outbox.js'});
  vm.runInContext(blockersCode,ctx,{filename:'app-67-linked-order-blockers.js'});
  return {ctx,db,localStorage,rpc,alerts,events,saves:()=>saves,modal:()=>modal};
}
function receipt(h,qty,orderId=31){
  return h.ctx.trackerStore.batch(tx=>h.ctx.applyOrderReceipt(tx,orderId,qty),'2026-09-24'),
    h.ctx.trackerStore.commit('Order received.');
}

// Partial receipt does not resolve a two-unit requirement; reaching the
// threshold resolves exactly once and does NOT wait for the whole order.
{
  const h=harness();
  receipt(h,1);
  assert.equal(h.db.projects[0].status,'Held Up');
  assert.equal(h.db.projects[0].orderBlockers[0].status,'waiting');
  receipt(h,1);
  assert.equal(h.db.projects[0].status,'In Progress');
  assert.equal(h.db.projects[0].blockers,'');
  assert.equal(h.db.projects[0].orderBlockers[0].status,'resolved');
  assert.equal(h.db.projects[0].orderBlockers[0].resolvedBy,'receipt');
  assert.equal(h.db.parts[0].stockQty,2);
  receipt(h,2);
  assert.equal(h.db.projects[0].updates.filter(u=>u.text.startsWith('Order blocker resolved:')).length,1,
    'subsequent receipt duplicated the resolution event');
}

// Multiple linked blockers must ALL be resolved before an order-held project
// automatically resumes work.
{
  const db=fixture();
  db.orders.push({id:32,item:'Second test terminal',partId:22,projectId:41,qty:1,receivedQty:0,status:'Ordered',updates:[]});
  db.parts.push({id:22,name:'Second test terminal',stockQty:0});
  db.projects[0].orderBlockers.push({id:72,orderId:32,description:'Awaiting terminal',
    requiredQty:1,status:'waiting',holdsProject:true});
  const h=harness(db);
  receipt(h,2);
  assert.equal(db.projects[0].status,'Held Up');
  receipt(h,1,32);
  assert.equal(db.projects[0].status,'In Progress');
  assert.equal(db.projects[0].orderBlockers.filter(b=>b.status==='resolved').length,2);
}

// A free-text blocker describing a separate problem is never guessed away.
{
  const db=fixture();
  db.projects[0].blockers='Waiting for a second unrelated part';
  const h=harness(db);
  receipt(h,2);
  assert.equal(db.projects[0].status,'Held Up');
  assert.equal(db.projects[0].blockers,'Waiting for a second unrelated part');
  assert.equal(db.projects[0].orderBlockers[0].status,'resolved');
}

// Existing received order: explicit one-click migration archives the old text
// and unblocks WITHOUT touching Order data or crediting stock a second time.
{
  const db=fixture(),p=db.projects[0],o=db.orders[0];
  p.blockers='Waiting for EarthX light on the Spruce order';
  p.orderBlockers=[];p.orderBlockerHeld=false;
  o.qty=1;o.receivedQty=1;o.status='Received';
  db.parts[0].stockQty=1;
  const h=harness(db),originalOrder=clean(o),originalPart=clean(db.parts[0]);
  h.ctx.resolveExistingLinkedOrderBlocker(41);
  // trackerStore.update replaces the project row with a committed draft.
  // Inspect the current row, not the stale pre-transaction reference.
  const committed=db.projects[0];
  assert.equal(committed.status,'In Progress');
  assert.equal(committed.blockers,'');
  assert.equal(committed.orderBlockers[0].status,'resolved');
  assert.equal(committed.orderBlockers[0].resolvedBy,'existing-receipt');
  assert.ok(committed.updates.some(u=>u.text.includes('Prior free-text blocker archived')));
  assert.deepEqual(o,originalOrder);
  assert.deepEqual(db.parts[0],originalPart);
  assert.equal(h.saves(),1,'linking an already received order should save once');
}

// A user must explicitly approve migrating legacy free text.
{
  const db=fixture();db.orders[0].qty=1;db.orders[0].receivedQty=1;
  db.projects[0].orderBlockers=[];db.projects[0].blockers='Legacy note';
  const h=harness(db);h.ctx.confirm=()=>false;
  const before=clean(db);
  h.ctx.resolveExistingLinkedOrderBlocker(41);
  assert.deepEqual(db,before);
  assert.equal(h.saves(),0);
}
// Linked but not explicitly set as an order blocker: receipt does not edit
// the project's unrelated blocker text, status or history.
{
  const db=fixture();db.projects[0].orderBlockers=[];db.projects[0].orderBlockerHeld=false;
  db.projects[0].blockers='Manual inspection required';
  const h=harness(db);
  receipt(h,2);
  assert.equal(db.projects[0].blockers,'Manual inspection required');
  assert.equal(db.projects[0].updates.length,0);
}
// Invalid required quantity and missing order must roll back safely.
{
  const h=harness(),before=clean(h.db);
  assert.throws(()=>h.ctx.linkOrderBlockerForProject(41,31,'Extra blocker',5,true,false),
    /exceeds the ordered quantity/);
  assert.deepEqual(h.db,before);
  assert.equal(h.saves(),0);
}
// Failure while the project resolution is staged cannot leave only inventory
// and Order modified: the real trackerStore rolls back the whole batch.
{
  const h=harness();let calls=0;
  h.ctx.uid=()=>{if(++calls===2)throw new Error('Simulated resolution failure');return calls};
  const before=clean(h.db);
  assert.throws(()=>receipt(h,2),/Simulated resolution failure/);
  assert.deepEqual(h.db,before);
  assert.equal(h.saves(),0);
}
// Production atomic receipt uses the durable outbox to journal ALL THREE:
// Order, Part and newly resolved Project in one version-checked RPC.
{
  const h=harness(fixture(),{atomic:true,online:false});
  h.ctx.atomicReceiptOutbox.stage(tx=>h.ctx.applyOrderReceipt(tx,31,2,'2026-09-24'),
    'Atomic linked-blocker receipt');
  const journal=JSON.parse(h.localStorage.getItem(OUTBOX));
  assert.deepEqual(journal.changes.map(r=>r.record_type).sort(),['order','part','project']);
  assert.equal(journal.changes.find(r=>r.record_type==='project').data.status,'In Progress');
  assert.equal(journal.changes.find(r=>r.record_type==='part').data.stockQty,2);
  const offline=await h.ctx.saveCloudState();
  assert.equal(offline.pending,true);
  assert.equal(h.rpc.length,0);
  h.ctx.navigator.onLine=true;
  await h.ctx.saveCloudState();
  assert.equal(h.rpc.length,1);
  assert.equal(h.rpc[0].changes.length,3);
  assert.equal(h.localStorage.getItem(OUTBOX),null);
  assert.equal(h.db.projects[0].orderBlockers[0].status,'resolved');
}

console.log('linked order blocker and atomic receipt regressions passed');

// v5.19.26: The SAME order may release more than one independently described
// blocker, including one on a different project. An order's original
// project attribution and stock only change through their old pathways.
{
  const db=fixture();
  db.projects[0].orderBlockers=[];
  db.projects.push({id:42,title:'Other project using the same light',status:'Held Up',
    blockers:'',updates:[],orderBlockers:[],orderBlockerHeld:false,partsUsed:[]});
  const h=harness(db);
  const id1=h.ctx.saveMultiOrderBlocker(41,null,'Panel wiring can begin','all',
    [{orderId:31,requiredQty:1}],true,false);
  const id2=h.ctx.saveMultiOrderBlocker(41,null,'Annunciator test can begin','all',
    [{orderId:31,requiredQty:2}],true,false);
  const id3=h.ctx.saveMultiOrderBlocker(42,null,'Separate dashboard testing','all',
    [{orderId:31,requiredQty:2}],true,false);
  assert.equal(new Set([id1,id2,id3]).size,3);
  assert.equal(db.orders[0].projectId,41,'cross-project dependency changed order ownership');
  receipt(h,1);
  assert.equal(db.projects[0].status,'Held Up');
  assert.equal(db.projects[0].orderBlockers.find(b=>b.id===id1).status,'resolved');
  assert.equal(db.projects[0].orderBlockers.find(b=>b.id===id2).status,'waiting');
  assert.equal(db.projects[1].status,'Held Up');
  receipt(h,1);
  assert.equal(db.projects[0].status,'In Progress');
  assert.equal(db.projects[1].status,'In Progress');
  assert.equal(db.projects[1].orderBlockers.find(b=>b.id===id3).status,'resolved');
  assert.equal(db.parts[0].stockQty,2,'three blockers credited stock more than once');
  assert.equal(db.orders[0].receivedQty,2);
  assert.equal(db.projects[0].updates.filter(u=>u.text.startsWith('Order blocker resolved:')).length,2);
}

// ALL requires every distinct order; ANY releases after one acceptable
// alternative. Receipt on another order after ANY was satisfied is inert.
{
  const db=fixture();
  db.orders.push({id:32,item:'Alternate connector',partId:22,projectId:41,qty:3,
    receivedQty:0,status:'Ordered',updates:[]});
  db.parts.push({id:22,name:'Alternate connector',stockQty:0});
  db.projects[0].orderBlockers=[];
  const h=harness(db);
  const group=h.ctx.saveMultiOrderBlocker(41,null,'Light AND connector','all',
    [{orderId:31,requiredQty:2},{orderId:32,requiredQty:1}],true,false);
  receipt(h,2,31);
  assert.equal(db.projects[0].status,'Held Up');
  assert.equal(db.projects[0].orderBlockers.find(b=>b.id===group).status,'waiting');
  receipt(h,1,32);
  assert.equal(db.projects[0].status,'In Progress');
  assert.deepEqual(clean(db.projects[0].orderBlockers.find(b=>b.id===group).satisfiedOrderIds),[31,32]);

  // Separate project; BOTH orders now carry previously recorded receipts.
  db.projects.push({id:42,title:'Alternative-based job',status:'Open',
    blockers:'',updates:[],orderBlockers:[],orderBlockerHeld:false,partsUsed:[]});
  const alternative=h.ctx.saveMultiOrderBlocker(42,null,'Either test lamp is usable','any',
    [{orderId:31,requiredQty:2},{orderId:32,requiredQty:2}],true,false);
  assert.equal(db.projects[1].orderBlockers.find(b=>b.id===alternative).status,'resolved');
  assert.equal(db.projects[1].status,'In Progress','already received alternative did not unblock');
  receipt(h,1,32);
  assert.equal(db.projects[1].updates.filter(x=>x.text.startsWith('Order blocker resolved:')).length,1);
}

// Waiting ANY group is satisfied by its first arriving alternative; its
// second unreceived option must not hold the project afterward.
{
  const db=fixture();
  db.orders.push({id:32,item:'Alternative light',partId:22,projectId:41,qty:2,
    receivedQty:0,status:'Ordered',updates:[]});
  db.parts.push({id:22,name:'Alternative light',stockQty:0});
  db.projects[0].orderBlockers=[];
  const h=harness(db);
  const id=h.ctx.saveMultiOrderBlocker(41,null,'Either lamp will work','any',
    [{orderId:31,requiredQty:2},{orderId:32,requiredQty:1}],true,false);
  receipt(h,1,32);
  assert.equal(db.projects[0].orderBlockers.find(x=>x.id===id).status,'resolved');
  assert.equal(db.projects[0].status,'In Progress');
  receipt(h,2,31);
  assert.equal(db.projects[0].updates.filter(x=>x.text.startsWith('Order blocker resolved:')).length,1);
}

// Editing a legacy single-order waiting blocker migrates its shape without
// erasing its event history. Editing a resolved blocker is rejected.
{
  const h=harness();
  h.ctx.saveMultiOrderBlocker(41,71,'Two options','any',
    [{orderId:31,requiredQty:1}],true,false);
  const b=h.db.projects[0].orderBlockers[0];
  assert.equal(b.mode,'any');
  assert.equal(b.dependencies.length,1);
  assert.equal(b.orderId,undefined);
  receipt(h,1);
  assert.equal(h.db.projects[0].orderBlockers[0].status,'resolved');
  assert.throws(()=>h.ctx.saveMultiOrderBlocker(41,71,'Reopen it','all',
    [{orderId:31,requiredQty:3}],true,false),/waiting blocker/);
}

// Duplicate orders INSIDE a single group are invalid. The same order may
// still appear in distinct blockers; cancelled/missing orders cannot be added.
{
  const h=harness(),before=clean(h.db);
  assert.throws(()=>h.ctx.saveMultiOrderBlocker(41,null,'Duplicate','all',
    [{orderId:31,requiredQty:1},{orderId:31,requiredQty:2}],true,false),/each order once/);
  assert.deepEqual(h.db,before);
  assert.throws(()=>h.ctx.saveMultiOrderBlocker(41,null,'Missing','all',
    [{orderId:999,requiredQty:1}],true,false),/missing or cancelled/);
  h.db.orders[0].status='Cancelled';
  assert.throws(()=>h.ctx.saveMultiOrderBlocker(41,null,'Cancelled','all',
    [{orderId:31,requiredQty:1}],true,false),/missing or cancelled/);
  assert.equal(h.saves(),0);
}

// Group receipts must see ALL uncommitted Order updates in the SAME batch;
// atomic receiving journals both Parts, both Orders and the Project together.
{
  const db=fixture();
  db.orders.push({id:32,item:'Connector pack',partId:22,projectId:41,
    qty:1,receivedQty:0,status:'Ordered',updates:[]});
  db.parts.push({id:22,name:'Connector pack',stockQty:0});
  db.projects[0].orderBlockers=[{id:77,description:'Both deliveries required',
    mode:'all',dependencies:[{orderId:31,requiredQty:1},{orderId:32,requiredQty:1}],
    holdsProject:true,status:'waiting'}];
  const h=harness(db,{atomic:true,online:false});
  h.ctx.atomicReceiptOutbox.stage(tx=>{
    h.ctx.applyOrderReceipt(tx,31,1,'2026-09-24');
    h.ctx.applyOrderReceipt(tx,32,1,'2026-09-24');
    return 2;
  },'Atomic group receipt');
  const journal=JSON.parse(h.localStorage.getItem(OUTBOX));
  assert.equal(journal.changes.filter(r=>r.record_type==='project').length,1);
  assert.equal(journal.changes.filter(r=>r.record_type==='order').length,2);
  assert.equal(journal.changes.filter(r=>r.record_type==='part').length,2);
  assert.equal(db.projects[0].status,'In Progress');
  assert.equal(db.projects[0].updates.filter(u=>u.text.startsWith('Order blocker resolved:')).length,1);
  h.ctx.navigator.onLine=true;
  await h.ctx.saveCloudState();
  assert.equal(h.rpc.length,1);
  assert.equal(h.rpc[0].changes.length,5);
  assert.equal(h.localStorage.getItem(OUTBOX),null);
}

// The simple form is about individual blockers and ACTUAL order items.
// Own orders are suggested first; searching shows live matching orders from
// any project, with the item name preceding its project context.
{
  const db=fixture();
  db.orders.push({id:32,item:'Shared connector',partId:22,projectId:99,
    qty:1,receivedQty:0,status:'Ordered',updates:[]});
  const h=harness(db);
  const element=(value='')=>({
    value,checked:false,dataset:{},style:{},innerHTML:'',hidden:false,
    attrs:{},setAttribute(k,v){this.attrs[k]=String(v)},
    removeAttribute(k){delete this.attrs[k]}
  });
  const nodes={
    lobDependencies:element(),lobSearch0:element(),lobSuggestions0:element(),
    lobSelected0:element(),lobQty0:element(),lobHint0:element(),
    lobDescription:element(),lobType:element('order'),
    lobHolds:element()
  };
  nodes.lobHolds.checked=true;
  h.ctx.document.getElementById=id=>nodes[id]||null;
  h.ctx.openLinkedOrderBlockerModal(41);
  assert.match(h.modal(),/Add a separate blocker for each issue or delivery/);
  assert.match(h.modal(),/Other issue — resolve manually/);
  assert.doesNotMatch(h.modal(),/ANY ONE required orders received/);
  assert.doesNotMatch(h.modal(),/Include orders from other projects/);
  assert.match(nodes.lobDependencies.innerHTML,/searchBlockerOrders\(0\)/);
  assert.match(nodes.lobDependencies.innerHTML,/Type an item name/);
  assert.equal(h.ctx.blockerOrderMatches(41,'panel')[0].id,31);
  assert.equal(h.ctx.blockerOrderMatches(41,'connector')[0].id,32);
  h.ctx.searchBlockerOrders(0);
  assert.match(nodes.lobSuggestions0.innerHTML,/Test panel light/);
  assert.doesNotMatch(nodes.lobSuggestions0.innerHTML,/Shared connector/);
  nodes.lobSearch0.value='connector';
  h.ctx.searchBlockerOrders(0);
  assert.match(nodes.lobSuggestions0.innerHTML,/Shared connector/);
  assert.match(nodes.lobSuggestions0.innerHTML,/From Unlinked/);
  assert.equal(nodes.lobSearch0.attrs['aria-expanded'],'true');
  // Typing is NOT selecting. A direct click on a suggestion is required.
  assert.equal(nodes.lobQty0.value,'');
  h.ctx.chooseBlockerOrder(0,32);
  assert.equal(nodes.lobSearch0.value,'Shared connector');
  assert.equal(nodes.lobQty0.value,'1');
  assert.match(nodes.lobSelected0.innerHTML,/Shared connector/);
  assert.equal(nodes.lobSuggestions0.hidden,true);
  assert.equal(nodes.lobDescription.value,'Waiting for Shared connector');
  h.ctx.saveLinkedOrderBlocker(41);
  const blockers=h.db.projects[0].orderBlockers;
  assert.equal(blockers.length,2,'new independent blocker replaced the old one');
  assert.equal(blockers[0].description,'Waiting on panel light');
  assert.equal(blockers[1].description,'Waiting for Shared connector');
  assert.equal(blockers[1].dependencies[0].orderId,32);
  assert.equal(h.db.parts[0].stockQty,0,'adding a blocker credited stock');
  assert.equal(h.db.orders.length,2,'adding a blocker duplicated an order');
  assert.equal(h.ctx.blockingProjectsForOrder(32)[0].projectId,41);
}

// Typing a label that resembles an Order does not count as an explicit
// selection. Changing a previously selected label invalidates that choice.
{
  const h=harness(),fake=(value='')=>({value,innerHTML:'',style:{},
    attrs:{},setAttribute(k,v){this.attrs[k]=v},removeAttribute(k){delete this.attrs[k]}});
  const nodes={lobDependencies:fake(),lobSearch0:fake(),lobSuggestions0:fake(),
    lobSelected0:fake(),lobQty0:fake(),lobHint0:fake(),
    lobDescription:fake('Waiting on actual LED'),lobType:fake('order'),
    lobHolds:{checked:true}};
  h.ctx.document.getElementById=id=>nodes[id]||null;
  h.ctx.openLinkedOrderBlockerModal(41);
  nodes.lobSearch0.value='Test panel light'; // No suggestion was chosen.
  nodes.lobQty0.value='1';
  assert.equal(h.ctx.saveLinkedOrderBlocker(41),null);
  assert.match(h.alerts.at(-1),/Choose a suggested order/);
  h.ctx.chooseBlockerOrder(0,31);
  nodes.lobSearch0.value='A different custom part';
  h.ctx.searchBlockerOrders(0);
  assert.equal(nodes.lobQty0.value,'');
  assert.equal(h.ctx.saveLinkedOrderBlocker(41),null);
  assert.equal(h.db.projects[0].orderBlockers.length,1);
}

// A project may contain several distinct blockers, including two with the
// same generic description, so long as they refer to different orders.
// One delivery resolves only the relevant blocker, then the other later.
{
  const db=fixture();db.projects[0].orderBlockers=[];
  db.orders.push({id:32,item:'TEST CONNECTOR',partId:22,projectId:41,
    qty:4,receivedQty:0,status:'Ordered',updates:[]});
  db.parts.push({id:22,name:'TEST CONNECTOR',stockQty:0});
  const h=harness(db);
  const a=h.ctx.saveMultiOrderBlocker(41,null,'Waiting for parts','all',
    [{orderId:31,requiredQty:2}],true,false);
  const b=h.ctx.saveMultiOrderBlocker(41,null,'Waiting for parts','all',
    [{orderId:32,requiredQty:1}],true,false);
  assert.notEqual(a,b);
  assert.equal(db.projects[0].orderBlockers.length,2);
  assert.throws(()=>h.ctx.saveMultiOrderBlocker(41,null,'Waiting for parts','all',
    [{orderId:31,requiredQty:2}],true,false),/exact blocker/);
  receipt(h,2,31);
  assert.equal(db.projects[0].orderBlockers.find(x=>x.id===a).status,'resolved');
  assert.equal(db.projects[0].orderBlockers.find(x=>x.id===b).status,'waiting');
  assert.equal(db.projects[0].status,'Held Up');
  receipt(h,1,32);
  assert.equal(db.projects[0].status,'In Progress');
}

// Manual blockers (unrelated to incoming physical goods) can coexist,
// require an explicit Mark resolved, and never credit inventory on creation
// or resolution. One remaining issue keeps the project blocked.
{
  const db=fixture();
  db.projects[0].orderBlockers=[];db.projects[0].orderBlockerHeld=false;
  const h=harness(db);
  const manual1=h.ctx.saveMultiOrderBlocker(41,null,'Waiting for mechanic','all',
    [],true,false,true);
  const manual2=h.ctx.saveMultiOrderBlocker(41,null,'Waiting for a clear day','all',
    [],true,false,true);
  assert.equal(db.projects[0].orderBlockers.length,2);
  assert.equal(db.projects[0].status,'Held Up');
  assert.equal(h.ctx.blockingProjectsForOrder(31).length,0);
  h.ctx.resolveManualProjectBlocker(41,manual1);
  assert.equal(db.projects[0].orderBlockers.find(x=>x.id===manual1).status,'resolved');
  assert.equal(db.projects[0].status,'Held Up');
  h.ctx.resolveManualProjectBlocker(41,manual2);
  assert.equal(db.projects[0].status,'In Progress');
  assert.equal(db.projects[0].updates.filter(x=>x.text.startsWith('Manual blocker resolved:')).length,2);
  assert.equal(db.parts[0].stockQty,0);
}

// An existing complex ALL/ANY group remains editable without being
// silently converted to the simplified one-order blocker.
{
  const db=fixture();
  db.orders.push({id:32,item:'Legacy connector',partId:22,projectId:41,
    qty:2,receivedQty:0,status:'Ordered',updates:[]});
  db.projects[0].orderBlockers=[{id:71,description:'Original combined blocker',
    status:'waiting',holdsProject:true,mode:'any',dependencies:[
      {orderId:31,requiredQty:1},{orderId:32,requiredQty:1}]}];
  const h=harness(db),holder={innerHTML:''};
  h.ctx.document.getElementById=id=>id==='lobDependencies'?holder:null;
  h.ctx.openLinkedOrderBlockerModal(41,71);
  assert.match(h.modal(),/This existing blocker already depends on several orders/);
  assert.match(h.modal(),/ANY ONE required order/);
  assert.match(holder.innerHTML,/Order 2/);
  assert.match(holder.innerHTML,/Legacy connector/);
}

// A single physical order shared with TWO projects must produce one Part
// stock credit and two project resolutions in one durable atomic journal.
{
  const db=fixture();
  db.orders[0].linkedProjectIds=[42];
  db.projects.push({id:42,title:'Second panel sharing the same ordered LED',
    status:'Held Up',percent:0,blockers:'',updates:[],orderBlockerHeld:true,
    orderBlockers:[{id:92,orderId:31,description:'Shared lamp requirement',
      requiredQty:2,status:'waiting',holdsProject:true}]});
  const h=harness(db,{atomic:true,online:false});
  h.ctx.atomicReceiptOutbox.stage(tx=>h.ctx.applyOrderReceipt(tx,31,2,'2026-09-24'),
    'Atomic shared order receipt');
  const journal=JSON.parse(h.localStorage.getItem(OUTBOX));
  const changed=journal.changes.map(x=>x.record_type);
  assert.deepEqual(changed.sort(),['order','part','project','project']);
  assert.equal(db.parts[0].stockQty,2);
  assert.equal(db.orders[0].receivedQty,2);
  assert.equal(db.projects[0].status,'In Progress');
  assert.equal(db.projects[1].status,'In Progress');
  assert.equal(db.projects[0].updates.filter(u=>u.text.startsWith('Order blocker resolved:')).length,1);
  assert.equal(db.projects[1].updates.filter(u=>u.text.startsWith('Order blocker resolved:')).length,1);
  const waiting=await h.ctx.saveCloudState();
  assert.equal(waiting.pending,true,'offline shared receipt lost its durable journal');
  assert.equal(h.rpc.length,0);
  h.ctx.navigator.onLine=true;
  await h.ctx.saveCloudState();
  assert.equal(h.rpc.length,1);
  assert.equal(h.rpc[0].changes.length,4);
  assert.equal(h.localStorage.getItem(OUTBOX),null);
}

console.log('v5.19.27 atomic shared Order / two Project regressions passed');

console.log('v5.19.26 many-to-many ALL/ANY dependency regressions passed');


 // Order accounting must preserve the original blocker resolution in the
 // same durable transaction, and must reject unrelated project mutations.
{
  const db=fixture();
  Object.assign(db.orders[0],{vendor:'Test',unitPrice:2,shipping:0,tax:0,orderNumber:'TEST'});
  db.invoices=[];
  db.projects.push({id:42,title:'Independent project',status:'Blocked',blockers:'Manual issue',updates:[],orderBlockerHeld:true,orderBlockers:[{id:72,orderId:31,requiredQty:2,status:'waiting',holdsProject:true,description:'Shared light'}]});
  const h=harness(db,{atomic:true,online:false});
  const planner=fs.readFileSync(new URL('../app-81-order-receipt-accounting.js',import.meta.url),'utf8');
  vm.runInContext(planner,h.ctx);
  const r=h.ctx.orderReceiptAccounting.materializeReceiptPurchase(db.orders[0],2,'2026-09-24');
  const meta={receipts:[{orderId:31,qty:2,purchase:r.purchase,invoice:r.invoice}]};
  const work=tx=>{h.ctx.applyOrderReceipt(tx,31,2,'2026-09-24');tx.write('purchase',r.purchase.id,r.purchase);tx.write('invoice',r.invoice.id,r.invoice)};
  const before=clean(db);
  assert.throws(()=>h.ctx.atomicReceiptOutbox.stage(tx=>{work(tx);tx.update('project',42,p=>{p.blockers=''})},'Invalid','order-accounting',meta),/project blocker change/);
  assert.deepEqual(clean(db),before);assert.equal(h.localStorage.getItem(OUTBOX),null);
  h.ctx.atomicReceiptOutbox.stage(work,'Accounting with blockers','order-accounting',meta);
  const journal=JSON.parse(h.localStorage.getItem(OUTBOX));
  assert.deepEqual(journal.changes.map(r=>r.record_type).sort(),['invoice','order','part','project','project','purchase']);
  assert.equal(db.projects[0].status,'In Progress');
  assert.equal(db.projects[1].status,'Blocked');
  assert.equal(db.projects[1].blockers,'Manual issue');
  assert.equal(db.projects[1].orderBlockers[0].status,'resolved');
  h.ctx.navigator.onLine=true;await h.ctx.saveCloudState();
  assert.equal(h.rpc.length,1);assert.equal(h.localStorage.getItem(OUTBOX),null);
}
