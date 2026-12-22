// Development preview entry point.
// Uses the same receipt mutation as the existing order UI.
(function(){
'use strict';
function prepare(rows,date){
  if(!Array.isArray(rows)||!rows.length)throw new Error('No receipt quantities selected.');
  const purchases=structuredClone(db.purchases||[]),invoices=structuredClone(db.invoices||[]),receipts=[],seen=new Set();
  for(const row of rows){
    const o=orderById(row.orderId);
    if(!o||isClosedOrder(o)||seen.has(String(o.id)))throw new Error('Unavailable or duplicate order line.');
    seen.add(String(o.id));
    validateOrderReceiptPart(o);
    const qty=Number(row.qty);
    if(!Number.isFinite(qty)||qty<=0||qty>orderRemainingQty(o))throw new Error('Invalid receipt quantity.');
    if(['unitPrice','shipping','tax'].some(k=>o[k]==null||String(o[k]).trim()==='')||
       (o.accountingPending||[]).some(r=>r.status==='pending')){
      const pending=window.orderReceiptAccounting.planPendingReceipt(o,qty,date);
      receipts.push({orderId:o.id,qty,pending});continue;
    }
    const result=window.orderReceiptAccounting.materializeReceiptPurchase(o,qty,date,purchases,invoices);
    if(result.status!=='ready')throw new Error(o.item+': '+result.reason);
    receipts.push({orderId:o.id,qty,purchase:result.purchase,invoice:result.invoice});
    purchases.push(result.purchase);invoices.push(result.invoice);
  }
  return {receipts};
}
function receive(rows,date){
  // Fail closed while developing: never fall back to ordinary cloud sync.
  if(!window.atomicReceiptOutbox?.shouldHandle('order-accounting'))throw new Error('Protected receipt accounting requires a connected workspace.');
  const meta=prepare(rows,date);
  return window.atomicReceiptOutbox.stage(tx=>{
    let total=0;
    for(const r of meta.receipts){
      const actual=applyOrderReceipt(tx,r.orderId,r.qty,date);
      if(actual!==r.qty)throw new Error('Receipt quantity changed during preparation.');
      if(r.pending)tx.update('order',r.orderId,o=>{o.accountingPending=[...(o.accountingPending||[]),r.pending]});
      else{
        tx.write('purchase',r.purchase.id,r.purchase);
        tx.write('invoice',r.invoice.id,r.invoice);
      }
      total+=actual;
    }
    return total;
  },'Receipt saved; known costs recorded and unknown costs flagged.','order-accounting',meta);
}
function reconcile(actual){
  if(!window.atomicReceiptOutbox?.shouldHandle('invoice-reconciliation'))throw new Error('Protected invoice reconciliation requires a connected workspace.');
  const confirmed=structuredClone(actual);
  window.orderReceiptAccounting.validateFullInvoiceOrder(confirmed,db.orders,db.purchases);
  const plan=window.orderReceiptAccounting.planInvoiceReconciliation(confirmed,db.purchases,db.invoices);
  return window.atomicReceiptOutbox.stage(tx=>{
    for(const c of plan.changes){
      tx.write('purchase',c.purchase.id,c.purchase);
      tx.write('invoice',c.invoice.id,c.invoice);
    }
    return {oldTotalCents:plan.oldTotalCents,newTotalCents:plan.newTotalCents,deltaCents:plan.deltaCents};
  },'Confirmed invoice reconciled. Inventory unchanged.','invoice-reconciliation',{actual:confirmed});
}
function receivePending(rows,date){
  if(!window.atomicReceiptOutbox?.shouldHandle('order-accounting'))throw new Error('Protected receipt accounting requires a connected workspace.');
  if(!Array.isArray(rows)||!rows.length)throw new Error('Select receipt lines.');
  const seen=new Set(),receipts=rows.map(row=>{
    const o=orderById(row.orderId);
    if(!o||isClosedOrder(o)||seen.has(String(o.id)))throw new Error('Unavailable or duplicate order line.');
    seen.add(String(o.id));validateOrderReceiptPart(o);
    const pending=window.orderReceiptAccounting.planPendingReceipt(o,row.qty,date);
    return {orderId:o.id,qty:pending.qty,pending};
  });
  return window.atomicReceiptOutbox.stage(tx=>{
    let total=0;
    for(const r of receipts){
      const actual=applyOrderReceipt(tx,r.orderId,r.qty,date);
      if(actual!==r.qty)throw new Error('Receipt quantity changed.');
      tx.update('order',r.orderId,o=>{o.accountingPending=[...(o.accountingPending||[]),r.pending]});
      total+=actual;
    }
    return total;
  },'Receipt saved; accounting pending.','order-accounting',{receipts});
}
function completePending(actual){
  if(!window.atomicReceiptOutbox?.shouldHandle('pending-accounting-completion'))throw new Error('Protected accounting completion requires a connected workspace.');
  const confirmed=structuredClone(actual);
  window.orderReceiptAccounting.validateFullInvoiceOrder(confirmed,db.orders,db.purchases);
  const plan=window.orderReceiptAccounting.planPendingInvoiceCompletion(confirmed,db.orders,db.purchases,db.invoices);
  return window.atomicReceiptOutbox.stage(tx=>{
    for(const c of plan.changes){
      tx.update('order',c.orderId,o=>{o.accountingPending=o.accountingPending.map(r=>r.sourceKey===c.sourceKey?c.completed:r)});
      tx.write('purchase',c.purchase.id,c.purchase);
      tx.write('invoice',c.invoice.id,c.invoice);
    }
    return {totalCents:plan.totalCents,completed:plan.changes.length};
  },'Pending accounting completed. Inventory unchanged.','pending-accounting-completion',{actual:confirmed});
}
function completeMixed(actual){
  if(!window.atomicReceiptOutbox?.shouldHandle('mixed-accounting-completion'))throw new Error('Protected mixed accounting requires a connected workspace.');
  const confirmed=structuredClone(actual);
  window.orderReceiptAccounting.validateFullInvoiceOrder(confirmed,db.orders,db.purchases);
  const plan=window.orderReceiptAccounting.planMixedInvoiceCompletion(confirmed,db.orders,db.purchases,db.invoices);
  return window.atomicReceiptOutbox.stage(tx=>{
    for(const c of plan.updates){
      tx.write('purchase',c.purchase.id,c.purchase);
      tx.write('invoice',c.invoice.id,c.invoice);
    }
    for(const c of plan.changes){
      tx.update('order',c.orderId,o=>{o.accountingPending=o.accountingPending.map(r=>r.sourceKey===c.sourceKey?c.completed:r)});
      tx.write('purchase',c.purchase.id,c.purchase);
      tx.write('invoice',c.invoice.id,c.invoice);
    }
    return {totalCents:plan.totalCents,deltaCents:plan.deltaCents,completed:plan.changes.length};
  },'Mixed invoice confirmed. Inventory unchanged.','mixed-accounting-completion',{actual:confirmed});
}
window.experimentalOrderAccounting=Object.freeze({prepare,receive,reconcile,receivePending,completePending,completeMixed});
})();
