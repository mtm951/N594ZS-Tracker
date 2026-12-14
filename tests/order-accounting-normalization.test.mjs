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
