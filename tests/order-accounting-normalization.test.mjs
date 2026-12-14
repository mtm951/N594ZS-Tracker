import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import '../app-81-order-receipt-accounting.js';
const {materializeReceiptPurchase,planPendingReceipt,planPendingInvoiceCompletion}=globalThis.orderReceiptAccounting;
const read=f=>fs.readFileSync(new URL('../'+f,import.meta.url),'utf8');
// Execute the actual normalization wrappers, not hand-copied defaults.
const db={aircraft:{},parts:[],equipment:[],purchases:[],invoices:[]};
const ctx={db,arr:x=>Array.isArray(x)?x:[],clone:structuredClone,normalizeDB:()=>{},wbDefaults:()=>({stations:{},configurations:[],scenarios:[]}),purchaseSystem:()=> 'General'};
vm.createContext(ctx);
for(const [file,anchor] of [['app-23-wb-purchases.js','const normalizeDBWbPurchasesBase='],['app-24-invoice-pdfs.js','const normalizeDBInvoiceBase='],['app-29-equipment.js','const normalizeDBEquipmentBase=']]){
 const source=read(file),start=source.indexOf(anchor),end=source.indexOf('\nnormalizeDB();',start);
 assert.ok(start>=0&&end>start,file);
 vm.runInContext(source.slice(start,end),ctx);
}
const o={id:31,item:'Hose',vendor:'Test',orderNumber:'PO',qty:2,receivedQty:0,unitPrice:2,shipping:1,tax:0,partId:21};
const known=materializeReceiptPurchase(o,2,'2026-12-14');
const pending=planPendingReceipt({...o,id:32,orderNumber:'PO2',shipping:''},2,'2026-12-14');
const actual={vendor:'Test',order:'PO2',invoice:'FINAL',invoiceDate:'2026-12-14',subtotal:4,shipping:1,tax:0,total:5,lines:[{sourceKey:pending.sourceKey,description:'Hose',qty:2,unitPrice:2,subtotal:4,shipping:1,tax:0}]};
const completed=planPendingInvoiceCompletion(actual,[{...o,id:32,receivedQty:2,accountingPending:[pending]}]).changes[0];
for(const r of [known,completed]){
 db.purchases=[JSON.parse(JSON.stringify(r.purchase))];db.invoices=[JSON.parse(JSON.stringify(r.invoice))];
 const before=JSON.stringify([db.purchases,db.invoices]);
 ctx.normalizeDB();assert.equal(JSON.stringify([db.purchases,db.invoices]),before,'financial records changed during normalizing');
 ctx.normalizeDB();assert.equal(JSON.stringify([db.purchases,db.invoices]),before);
}
console.log('generated records survive JSON serialization and actual financial normalization wrappers');

// Exercise the production cloud record conversion, with an actual JSON
// transport boundary and normalized records on both sides.
const syncSource=read('app-17-record-sync.js');
for(const [start,end] of [['function buildCloudRecordMap(){','// PostgREST'],['function assembleCloudDB(rows){','async function upsertAllCloudRecords']]){
 const i=syncSource.indexOf(start),j=syncSource.indexOf(end,i);
 assert.ok(i>=0&&j>i,start);vm.runInContext(syncSource.slice(i,j),ctx);
}
ctx.RECORD_ARRAYS={order:'orders',part:'parts',purchase:'purchases',invoice:'invoices',equipment:'equipment',project:'projects',log:'logs'};
ctx.cloudRecordKey=(type,id)=>type+':'+String(id);
ctx.blankCloudDB=()=>({aircraft:{},settings:{},orders:[],parts:[],purchases:[],invoices:[],equipment:[],projects:[],logs:[]});
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const stable=x=>JSON.stringify(canonical(x));
const old={id:19,vendor:'Legacy vendor',description:'Historical item',qty:1,unitPrice:7,invoice:'OLD'};
db.orders=[{...o,receivedQty:2,status:'Received'},{...o,id:32,orderNumber:'PO2',receivedQty:2,status:'Received',accountingPending:[pending]}];
db.parts=[{id:21,stockQty:4,status:'On Hand'}];
db.purchases=[known.purchase,old];db.invoices=[known.invoice];db.settings={};db.projects=[];db.logs=[];
ctx.normalizeDB();
const baseline=ctx.buildCloudRecordMap();
const wire=JSON.parse(JSON.stringify([...baseline.values()].map(r=>({...r,deleted_at:null,record_version:1}))));
wire.push({record_type:'purchase',record_id:'deleted-test',deleted_at:'2026-12-14',data:{id:'deleted-test'}});
const reloaded=ctx.assembleCloudDB(wire);
Object.keys(db).forEach(k=>delete db[k]);Object.assign(db,reloaded);
ctx.normalizeDB();
const after=ctx.buildCloudRecordMap();
for(const [k,r] of baseline)assert.equal(stable(after.get(k)?.data),stable(r.data),'record drift on reload: '+k);
assert.equal(after.size,baseline.size);
assert.equal(db.parts[0].stockQty,4);
assert.equal(db.orders[1].accountingPending[0].sourceKey,pending.sourceKey);
assert.equal(db.purchases.find(p=>p.id===known.purchase.id).inventoryAppliedQty,2);
assert.equal(db.invoices[0].total,5);
assert.equal(db.purchases.find(p=>p.id===19).unitPrice,7);
console.log('cloud record round-trip preserves known and pending receipts, legacy expense and stock');
