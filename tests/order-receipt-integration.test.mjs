import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const files=['app-17a-data-store.js','app-08-orders.js','app-81-order-receipt-accounting.js','dev/order-receipt-integration.js'];
function harness(){
 const db={orders:[{id:1,item:'Hose',vendor:'McMaster-Carr',orderNumber:'TEST',qty:5,receivedQty:0,unitPrice:2.52,shipping:0,tax:0,partId:9,status:'Ordered',updates:[]},{id:2,item:'Tubing',vendor:'McMaster-Carr',orderNumber:'TEST',qty:1,receivedQty:0,unitPrice:12.45,shipping:15.58,tax:4.92,status:'Ordered',updates:[]}],parts:[{id:9,stockQty:0,status:'Order'}],purchases:[],invoices:[]};
 let id=100,saves=0;
 const ctx={db,structuredClone,console,document:{addEventListener:()=>{}},RECORD_ARRAYS:{order:'orders',part:'parts',purchase:'purchases',invoice:'invoices'},arr:x=>Array.isArray(x)?x:[],num:x=>Number(x)||0,uid:()=>++id,today:()=> '2026-12-12',orderById:id=>db.orders.find(o=>o.id===id),partById:id=>db.parts.find(p=>p.id===id),isClosedOrder:o=>['Received','Cancelled'].includes(o.status),saveDB:()=>saves++};
 ctx.window=ctx;vm.createContext(ctx);
 for(const f of files)vm.runInContext(fs.readFileSync(new URL('../'+f,import.meta.url),'utf8'),ctx,{filename:f});
 ctx.atomicReceiptOutbox={shouldHandle:()=>true,stage:(work,msg,kind,meta)=>{assert.equal(kind,'order-accounting');assert.ok(meta.receipts.length);return ctx.trackerStore.batch(work,{message:msg})}};
 return {ctx,db,saves:()=>saves};
}
const h=harness();
assert.equal(h.ctx.experimentalOrderAccounting.receive([{orderId:1,qty:2},{orderId:2,qty:1}],'2026-12-12'),3);
assert.equal(h.db.parts[0].stockQty,2);assert.equal(h.db.purchases.length,2);assert.equal(h.db.invoices.length,2);assert.equal(h.saves(),1);
assert.equal(h.ctx.experimentalOrderAccounting.receive([{orderId:1,qty:3}],'2026-12-12'),3);
assert.equal(h.db.parts[0].stockQty,5);assert.equal(h.db.orders[0].status,'Received');assert.equal(h.db.purchases.length,3);
assert.equal(Math.round(h.db.invoices.reduce((s,i)=>s+i.total,0)*100),4555);
const before=structuredClone(h.db);
assert.throws(()=>h.ctx.experimentalOrderAccounting.receive([{orderId:1,qty:1}],'2026-12-12'),/Unavailable/);
assert.deepEqual(h.db,before);
const bad=harness();bad.db.orders[1].tax='';
const snapshot=structuredClone(bad.db);
assert.throws(()=>bad.ctx.experimentalOrderAccounting.receive([{orderId:1,qty:2},{orderId:2,qty:1}],'2026-12-12'),/unknown/);
assert.deepEqual(bad.db,snapshot);assert.equal(bad.saves(),0);
console.log('experimental receipt entry point fixtures passed');
