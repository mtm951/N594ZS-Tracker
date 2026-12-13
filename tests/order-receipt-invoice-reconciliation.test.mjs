import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import '../app-81-order-receipt-accounting.js';
const {materializeReceiptPurchase,planInvoiceReconciliation:plan}=globalThis.orderReceiptAccounting;
const base={vendor:'McMaster-Carr',orderNumber:'TEST-PO',qty:1,receivedQty:0,shipping:0,tax:0};
const orders=[{...base,id:1,item:'Tubing',partNo:'5792K35',unitPrice:12.45,shipping:15.58,tax:4.92,partId:90},{...base,id:2,item:'Shims',partNo:'97022A535',unitPrice:9.54},{...base,id:3,item:'Hose',partNo:'54605K33',qty:5,unitPrice:2.52},{...base,id:4,item:'Ties',partNo:'7483K33',unitPrice:11.36}];
const ps=[],is=[];
for(const o of orders){const r=materializeReceiptPurchase(o,o.qty,'2026-12-12',ps,is);ps.push(r.purchase);is.push(r.invoice)}
const actual={vendor:base.vendor,order:'TEST-PO',invoice:'VENDOR-123',invoiceDate:'2026-12-12',subtotal:45.95,shipping:14,tax:4.80,total:64.75,lines:ps.map((p,i)=>({purchaseId:p.id,pn:p.pn,qty:p.qty,unitPrice:p.unitPrice,subtotal:is[i].subtotal,shipping:i?0:14,tax:i?0:4.80}))};
const before=structuredClone({ps,is});
const result=plan(actual,ps,is);
assert.equal(result.oldTotalCents,6645);assert.equal(result.newTotalCents,6475);assert.equal(result.deltaCents,-170);
assert.deepEqual({ps,is},before);
for(const c of result.changes){
 for(const key of ['id','sourceKey','sourceOrderId','qty','inventoryPartId','inventoryApplied','inventoryAppliedQty','remainingQty','disposition','invoice'])assert.equal(c.purchase[key],c.purchaseBefore[key]);
 assert.equal(c.invoice.id,c.invoiceBefore.id);assert.equal(c.invoice.actualInvoiceNumber,'VENDOR-123');assert.equal(c.invoice.totalIsQuotedEstimate,false);
}
const p2=result.changes.map(c=>c.purchase),i2=result.changes.map(c=>c.invoice);
const source=fs.readFileSync(new URL('../app-25-multivendor.js',import.meta.url),'utf8');
const start=source.indexOf('function purchaseFilterActive('),end=source.indexOf('\n}',source.indexOf('uncapturedInvoices:',start))+2;
const ctx=vm.createContext({purchaseLineTotal:p=>p.qty*p.unitPrice,purchaseDateISO:s=>s});vm.runInContext(source.slice(start,end),ctx);
assert.equal(ctx.purchaseFilteredFinancialSummary(p2,i2,p2,{}).spend,64.75);
assert.equal(ctx.purchaseFilteredFinancialSummary(p2,i2,p2,{}).lines,4);
assert.throws(()=>plan(actual,p2,i2),/already recorded/);
assert.throws(()=>plan({...actual,total:65},ps,is),/reconcile/);
assert.throws(()=>plan({...actual,lines:actual.lines.slice(0,3)},ps,is),/all receipt/);
assert.throws(()=>plan({...actual,lines:[{...actual.lines[0],qty:2},...actual.lines.slice(1)]},ps,is),/quantity mismatch/);
assert.throws(()=>plan({...actual,lines:[actual.lines[0],actual.lines[0],...actual.lines.slice(2)]},ps,is),/duplicate/);
assert.throws(()=>plan({...actual,lines:[{...actual.lines[0],pn:'WRONG'},...actual.lines.slice(1)]},ps,is),/part number/);
assert.throws(()=>plan(actual,ps,[...is,{id:'real',vendor:base.vendor,invoice:'VENDOR-123'}]),/already recorded/);
console.log('invoice reconciliation proposal preserves stock and corrects financial report');
