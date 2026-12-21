import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const __dirname=path.dirname(fileURLToPath(import.meta.url));
const source=fs.readFileSync(path.join(__dirname,'../app-82-parts-audit.js'),'utf8');
function fixture({cloud=false}={}){
  const parts=[{id:1,name:'Hose',system:'Fuel',location:'Bin A',unit:'ft',stockQty:10,minQty:8,inventoryAdjustments:[]},{id:2,name:'Clamps',system:'Fuel',location:'Bin A',unit:'ea',stockQty:3,inventoryAdjustments:[]},{id:3,name:'Unknown',system:'Electrical',location:'Bin B',stockQty:null,inventoryAdjustments:[]},{id:4,name:'Retired',status:'Retired',stockQty:2,inventoryAdjustments:[]}];
  const db={parts,logs:[],settings:{},orders:[{id:10}],purchases:[{id:20}],projects:[{id:30}]};
  let html='',nodes={},alerts=[],confirmYes=true,uid=100,pending=false,dirty=false,readonly=false,stageCalls=0,reload=()=>{},stageFailure=false;
  const partAvailable=p=>p.stockQty==null?null:p.stockQty+p.inventoryAdjustments.reduce((n,x)=>n+x.delta,0)-db.logs.flatMap(l=>l.consumedParts).filter(x=>x.partId===p.id).reduce((n,x)=>n+x.qty,0);
  const tx={update(type,id,fn){const record=type==='settings'?db.settings:db.parts.find(p=>String(p.id)===String(id));const draft=structuredClone(record);fn(draft);if(type==='settings')db.settings=draft;else db.parts[db.parts.indexOf(record)]=draft; }};
  const context={db,window:{},partAvailable,partReservedQty:()=>2,today:()=> '2026-12-21',uid:()=>++uid,esc:s=>String(s).replace(/"/g,'&quot;'),document:{head:{appendChild(){}},createElement:()=>({}),getElementById:id=>nodes[id]},openModal:x=>{html=x;nodes={};for(const m of x.matchAll(/id="paCount(\d+)"[^>]*value="([^"]*)"/g)){nodes['paCount'+m[1]]={value:m[2],dataset:{}};nodes['paSkip'+m[1]]={checked:false,dataset:{}}}for(const m of x.matchAll(/id="paSkip(\d+)" type="checkbox" ([^>]*)>/g)){nodes['paSkip'+m[1]]={checked:m[2].startsWith('checked'),dataset:{}}}},modalHeader:(h,s)=>h+' '+s,closeModal(){},alert:m=>alerts.push(m),confirm:()=>confirmYes,trackerStore:{...tx,batch(fn){fn(tx)}},cloudSession:cloud?{}:null,cloudWorkspaceId:cloud?'w':null,canCloudEdit:()=>!readonly,navigator:{onLine:true},localStorage:{getItem:()=>dirty?'1':null}};
  context.window.atomicReceiptOutbox={hasPending:()=>pending,shouldHandle:()=>cloud,stageAdjustment(fn){stageCalls++;if(stageFailure)throw Error('stage failed');fn(tx);pending=true},settleUI:async()=>{pending=false;return {success:true}}};context.window.loadCloudState=async()=>reload();
  vm.runInNewContext(source,context);
  const api=context.window.PartsAudit;
  function start(system='',location=''){api.open();nodes.paSystem={value:system};nodes.paLocation={value:location};nodes.paRetired={checked:false};api.start();}
  function edit(index,count){nodes['paCount'+index].value=String(count);nodes['paCount'+index].dataset.edited='1'}
  function skip(index){nodes['paSkip'+index].checked=true;nodes['paSkip'+index].dataset.edited='1'}
  function live(){return db.settings.partsInventoryAudit}
  function apply(id){return api.apply(id,live().id,live().revision)}
  return{db,api,start,edit,skip,live,apply,html:()=>html,alerts,stages:()=>stageCalls,decline:()=>confirmYes=false,dirty:()=>dirty=true,pending:()=>pending=true,readonly:()=>readonly=true,reload:fn=>reload=fn,stageFailure:()=>stageFailure=true,partAvailable};
}
(async()=>{
  let t=fixture();t.start('Fuel','Bin A');assert.deepEqual(Array.from(t.live().partIds),[2,1]);t.edit(0,0);t.edit(1,6.5);t.api.savePage('review');assert.equal(t.db.parts[0].stockQty,10);assert.equal(t.db.parts[0].inventoryAdjustments.length,0);assert.match(t.html(),/Below reorder level/);assert.match(t.html(),/Approve correction/);const unrelated=structuredClone([t.db.orders,t.db.purchases,t.db.projects,t.db.logs]);
  await t.apply(1);assert.equal(t.partAvailable(t.db.parts[0]),6.5);assert.equal(t.db.parts[0].stockQty,10);assert.equal(t.db.parts[0].inventoryAdjustments[0].delta,-3.5);await t.apply(1);assert.equal(t.db.parts[0].inventoryAdjustments.length,1);assert.deepEqual([t.db.orders,t.db.purchases,t.db.projects,t.db.logs],unrelated);t.api.cancel();assert.equal(t.live(),null);assert.equal(t.db.settings.partsInventoryAuditHistory[0].status,'Canceled');assert.equal(t.db.settings.partsInventoryAuditHistory[0].outcomes.find(x=>x.partId===1).kind,'applied');assert.equal(t.partAvailable(t.db.parts[0]),6.5);t.start('Electrical');t.edit(0,7);t.api.savePage('review');assert.match(t.html(),/No reliable baseline/);await t.apply(3);assert.equal(t.db.parts[2].inventoryAdjustments.length,0);t.api.finish();assert.equal(t.db.settings.partsInventoryAuditHistory[1].status,'Completed with unresolved items');
  t=fixture();t.start('Fuel');t.edit(0,2);t.skip(1);t.api.savePage('review');assert.equal(t.live().answers.length,2);t.db.logs.push({id:5,consumedParts:[{id:11,partId:2,qty:1}]});await t.apply(2);assert.equal(t.db.parts[1].inventoryAdjustments.length,0);assert.equal(t.api.state(t.live(),2).kind,'stale');
  t=fixture();t.start('Fuel');t.edit(0,-1);assert.equal(t.api.savePage('review'),false);assert.equal(t.live().answers.length,0);t.edit(0,2);t.db.parts[1].stockQty=5;assert.equal(t.api.savePage('review'),false);assert.equal(t.live().answers.length,0);
  t=fixture({cloud:true});t.start('Fuel');t.edit(0,2);t.api.savePage('review');await t.apply(2);assert.equal(t.stages(),1);assert.equal(t.db.parts[1].inventoryAdjustments.length,1);await t.apply(2);assert.equal(t.stages(),1);
  for(const mode of ['dirty','pending','readonly','decline','stageFailure']){t=fixture({cloud:true});t.start('Fuel');t.edit(0,2);t.api.savePage('review');t[mode]();await t.apply(2);assert.equal(t.db.parts[1].inventoryAdjustments.length,0,mode)}
  t=fixture({cloud:true});t.start('Fuel');t.edit(0,2);t.api.savePage('review');t.reload(()=>{t.db.parts[1].stockQty=4});await t.apply(2);assert.equal(t.stages(),0);
  t=fixture({cloud:true});t.start('Fuel');t.edit(0,2);t.api.savePage('review');t.reload(()=>{t.live().revision++});await t.apply(2);assert.equal(t.stages(),0);
  t=fixture();t.start('Fuel');t.edit(0,3);t.api.savePage('review');assert.equal(t.api.state(t.live(),2).kind,'match');t.api.finish();assert.equal(t.db.settings.partsInventoryAuditHistory[0].status,'Completed with unresolved items');
  t=fixture();t.start('Fuel');t.edit(0,2);t.api.savePage('close');t.api.open();assert.match(t.html(),/value="2"/);t.api.cancel();assert.equal(t.db.parts[1].inventoryAdjustments.length,0);
  assert.throws(()=>t.api.parseCount(''));assert.throws(()=>t.api.parseCount('-1'));assert.throws(()=>t.api.parseCount('1e4'));assert.equal(t.api.parseCount('0'),0);assert.equal(t.api.parseCount('1.125'),1.125);
  console.log('PASS: scoped counts, zero/fractional counts, preview only, append-only correction, retry deduplication, cancellation, unknown baseline, stale counts, cloud preflight, sync/permission guards, and preserved unrelated records.');
})().catch(e=>{console.error(e);process.exitCode=1});

