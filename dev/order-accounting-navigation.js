// Explicit opt-in for development browser testing. No writes on installation.
// Do not enable from query strings; a production workspace must not be used
// for experimental transaction tests.
(function(){
'use strict';
const enabled=()=>window.__enableReceiptAccountingPreview===true;
function button(container,label,action){
  const b=document.createElement('button');b.type='button';b.className='secondary';b.textContent=label;b.dataset.receiptAccountingPreview='1';
  b.addEventListener('click',()=>{try{action()}catch(e){alert(e.message)}});container.appendChild(b);
}
function actions(){
  const modal=document.getElementById('modalBox');
  if(!modal||modal.querySelector('[data-receipt-accounting-preview]'))return null;
  return modal.querySelector('.modal-actions')||modal.querySelector('.action-row')||modal;
}
const ordersRender=window.renderOrders;
if(typeof ordersRender==='function')window.renderOrders=function(){
  const result=ordersRender.apply(this,arguments);
  if(!enabled())return result;
  const page=document.getElementById('page-orders');
  const toolbar=page?.querySelector('.toolbar');
  if(toolbar&&!toolbar.querySelector('[data-receipt-accounting-preview]')){
    const count=window.orderReceiptAccounting.pendingReceiptQueue(db.orders).length;
    button(toolbar,'Accounting pending ('+count+')',()=>window.experimentalPendingAccountingUI.showQueue());
  }
  return result;
};
const single=window.openReceiveOrderModal;
window.openReceiveOrderModal=function(id){
  const result=single.apply(this,arguments);
  if(!enabled())return result;
  const o=orderById(id),a=actions();
  if(a&&o&&!isClosedOrder(o)&&orderRemainingQty(o)>0)
    button(a,'Review receipt & purchases',()=>window.experimentalReceiptUI.open([o.id]));
  return result;
};
const group=window.openReceiveOrderGroupModal;
window.openReceiveOrderGroupModal=function(id){
  const result=group.apply(this,arguments);
  if(!enabled())return result;
  const first=orderById(id),a=actions();
  if(a&&first){
    const ids=orderGroupItems(orderGroupKey(first)).filter(o=>!isClosedOrder(o)&&orderRemainingQty(o)>0).map(o=>o.id);
    if(ids.length)button(a,'Review group receipt & purchases',()=>window.experimentalReceiptUI.open(ids));
  }
  return result;
};
const purchase=window.openPurchaseDetail;
window.openPurchaseDetail=function(id){
  const result=purchase.apply(this,arguments);
  if(!enabled())return result;
  const p=db.purchases.find(x=>String(x.id)===String(id)),a=actions();
  if(a&&p?.source==='Order receipt'){
    if(!p.actualInvoiceNumber)button(a,'Reconcile vendor invoice',()=>{
      const norm=x=>String(x??'').trim().toLowerCase();
      const pending=window.orderReceiptAccounting?.pendingReceiptQueue(db.orders||[]).find(r=>norm(r.vendor)===norm(p.vendor)&&norm(r.orderReference)===norm(p.order));
      if(pending)window.experimentalPendingAccountingUI.open(pending.sourceKey);
      else window.experimentalInvoiceUI.open(p.id);
    });
    else {const note=document.createElement('div');note.dataset.receiptAccountingPreview='1';note.className='task-note';note.textContent='Confirmed vendor invoice: '+p.actualInvoiceNumber;a.appendChild(note);}
  }
  return result;
};
})();
