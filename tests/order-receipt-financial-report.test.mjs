import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {materializeReceiptPurchase as receipt} from '../dev/order-receipt-planner.mjs';
// Use the actual application's financial-report functions, not a mock formula.
const source=fs.readFileSync(new URL('../app-25-multivendor.js',import.meta.url),'utf8');
const start=source.indexOf('function purchaseFilterActive('),end=source.indexOf('\n}',source.indexOf('uncapturedInvoices:',start))+2;
assert.ok(start>=0&&end>start);
const ctx=vm.createContext({purchaseLineTotal:p=>p.qty*p.unitPrice,purchaseDateISO:s=>s});
vm.runInContext(source.slice(start,end),ctx);
const base={vendor:'McMaster-Carr',orderNumber:'TEST-PO',receivedQty:0,qty:1,unitPrice:12.45,shipping:15.58,tax:4.92};
const orders=[{...base,id:1,partNo:'5792K35',item:'Vent',partId:99},{...base,id:2,partNo:'97022A535',item:'Shims',unitPrice:9.54,shipping:0,tax:0},{...base,id:3,partNo:'54605K33',item:'Hose',qty:5,unitPrice:2.52,shipping:0,tax:0},{...base,id:4,partNo:'7483K33',item:'Ties',unitPrice:11.36,shipping:0,tax:0}];
const ps=[],is=[];
for(const o of orders){const r=receipt(o,o.qty,'2026-12-12',ps,is);assert.equal(r.status,'ready');ps.push(r.purchase);is.push(r.invoice);}
const report=ctx.purchaseFilteredFinancialSummary(ps,is,ps,{});
assert.equal(report.spend,66.45);assert.equal(report.itemSubtotal,45.95);assert.equal(report.lines,4);assert.equal(report.unbilledCount,0);
assert.equal(ps[0].inventoryApplied,true);assert.equal(ps[1].inventoryApplied,false);
assert.equal(receipt(orders[0],1,'2026-12-12',ps,is).status,'review');
const a={...base,id:5,qty:3,unitPrice:1.11,shipping:1,tax:.02};const pp=[],ii=[];
for(let i=0;i<3;i++){const r=receipt({...a,receivedQty:i},1,'2026-12-12',pp,ii);assert.equal(r.status,'ready');pp.push(r.purchase);ii.push(r.invoice);}
assert.equal(ctx.purchaseFilteredFinancialSummary(pp,ii,pp,{}).spend,4.35);
assert.equal(receipt(orders[0],1,'2026-12-12',[],[{vendor:base.vendor,order:base.orderNumber}]).status,'review');
assert.throws(()=>receipt(orders[0],1,'2026-02-30'),/date/);
console.log('receipt records reconcile with actual purchase report');
