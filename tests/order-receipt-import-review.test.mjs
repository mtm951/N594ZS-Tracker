import assert from 'node:assert/strict';
import '../app-81-order-receipt-accounting.js';
const {materializeReceiptPurchase,reviewIncomingPurchase}=globalThis.orderReceiptAccounting;
const o={id:42,vendor:'McMaster-Carr',orderNumber:'TEST-PO',item:'Hose',partNo:'54605K33',qty:5,receivedQty:0,unitPrice:2.52,shipping:0,tax:0};
const r=materializeReceiptPurchase(o,5,'2026-12-12');
const ps=[r.purchase],is=[r.invoice],before=structuredClone({ps,is});
for(const incoming of [{vendor:' mcmaster-carr ',order:'test-po'},{vendor:'McMaster-Carr',pn:'54605k33'},{vendor:'McMaster-Carr',description:'Hose'}]){
 const review=reviewIncomingPurchase(incoming,ps,is);
 assert.equal(review.status,'review');assert.deepEqual(review.purchaseIds,[r.purchase.id]);assert.deepEqual(review.invoiceIds,[r.invoice.id]);
}
assert.equal(reviewIncomingPurchase({vendor:'Other',order:'TEST-PO'},ps,is).status,'clear');
assert.equal(reviewIncomingPurchase({vendor:'McMaster-Carr',order:'NEW-PO',pn:'UNRELATED'},ps,is).status,'clear');
assert.equal(reviewIncomingPurchase({vendor:'McMaster-Carr',order:'TEST-PO'},[],is).status,'review');
assert.deepEqual({ps,is},before);
console.log('read-only incoming purchase reconciliation preflight passed');
