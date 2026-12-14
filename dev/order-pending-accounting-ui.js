// Explicit development preview. No write until a fresh, confirmed proposal.
(function(){
'use strict';
let pending=null;
const norm=x=>String(x??'').trim().toLowerCase();
const queue=()=>window.orderReceiptAccounting.pendingReceiptQueue(db.orders);
function showQueue(){
  pending=null;
  const rows=queue();
  openModal(modalHeader('Accounting pending','Physically received; financial records outstanding')+
    '<div class="notice">Unknown amounts are not included in recorded spending. Completing accounting does not credit inventory again.</div>'+
    (rows.length?rows.map((r,i)=>'<div class="detail-card"><h3>'+esc(r.description)+'</h3><div class="task-note">'+esc(r.vendor)+' · '+esc(r.orderReference||'No order reference')+' · '+esc(r.qty)+' '+esc(r.unit)+' · '+esc(r.date)+'</div><div class="task-note">Unknown: '+esc(r.unknownCosts.join(', '))+'</div><button class="secondary" id="pendingAccountingRow'+i+'">Review invoice</button></div>').join(''):'<p>No pending accounting receipts.</p>')+
    '<div class="modal-actions"><button class="secondary" onclick="closeModal()">Close</button></div>',true);
  rows.forEach((r,i)=>document.getElementById('pendingAccountingRow'+i)?.addEventListener('click',()=>{try{open(r.sourceKey)}catch(e){alert(e.message)}}));
}
function open(sourceKey){
  pending=null;
  const all=queue(),first=all.find(r=>r.sourceKey===sourceKey);
  if(!first||!norm(first.vendor)||!norm(first.orderReference))throw new Error('Receipt needs a verified vendor and order reference before completion.');
  const rows=all.filter(r=>norm(r.vendor)===norm(first.vendor)&&norm(r.orderReference)===norm(first.orderReference));
  pending={keys:rows.map(r=>r.sourceKey),vendor:first.vendor,order:first.orderReference,preview:null};
  const number='step="0.01" min="0"';
  openModal(modalHeader('Complete pending accounting',first.vendor+' · '+first.orderReference)+
    '<div class="notice">Enter the actual invoice and explicit allocations, including zero where confirmed. This does not change stock. Mixed pending and provisional invoices require review.</div>'+
    field('Vendor invoice number','pcaNumber','')+field('Invoice date','pcaDate',today(),'date')+
    rows.map((r,i)=>'<div class="detail-card"><h3>'+esc(r.description)+'</h3><div class="task-note">'+esc(r.qty)+' '+esc(r.unit)+' · '+esc(r.partNo||'No part number')+'</div>'+
      field('Unit price','pcaPrice'+i,'','number','step="any" min="0"')+field('Line subtotal','pcaSub'+i,'','number',number)+field('Allocated shipping','pcaShip'+i,'','number',number)+field('Allocated tax','pcaTax'+i,'','number',number)+'</div>').join('')+
    field('Invoice merchandise total','pcaSubtotal','','number',number)+field('Invoice shipping total','pcaShipping','','number',number)+field('Invoice tax total','pcaTaxTotal','','number',number)+field('Actual invoice total','pcaTotal','','number',number)+
    '<div id="pcaPreview"></div><div class="modal-actions"><button class="secondary" onclick="experimentalPendingAccountingUI.showQueue()">Back</button><button class="primary" onclick="experimentalPendingAccountingUI.preview()">Review totals</button><button class="success" id="pcaConfirm" disabled onclick="experimentalPendingAccountingUI.confirmInvoice()">Complete accounting</button></div>',true);
}
function compute(){
  if(!pending)throw new Error('Open a pending receipt first.');
  const all=queue(),actual={vendor:pending.vendor,order:pending.order,invoice:val('pcaNumber'),invoiceDate:val('pcaDate'),subtotal:val('pcaSubtotal'),shipping:val('pcaShipping'),tax:val('pcaTaxTotal'),total:val('pcaTotal'),lines:pending.keys.map((key,i)=>{
    const r=all.find(x=>x.sourceKey===key);if(!r)throw new Error('Pending receipt changed.');
    return {sourceKey:key,qty:r.qty,pn:r.partNo,description:r.description,unitPrice:val('pcaPrice'+i),subtotal:val('pcaSub'+i),shipping:val('pcaShip'+i),tax:val('pcaTax'+i)};
  })};
  return {actual,plan:window.orderReceiptAccounting.planPendingInvoiceCompletion(actual,db.orders,db.purchases,db.invoices)};
}
function preview(){
  const btn=document.getElementById('pcaConfirm'),box=document.getElementById('pcaPreview');if(!pending||!btn||!box)return;
  pending.preview=null;btn.disabled=true;
  try{const result=compute();pending.preview=JSON.stringify(result);box.textContent='Confirmed expense: '+fmtMoney(result.plan.totalCents/100)+' · '+result.plan.changes.length+' receipt(s) · No additional inventory credit.';btn.disabled=false}
  catch(e){box.textContent=e.message}
}
function confirmInvoice(){
  if(!pending?.preview)return alert('Review totals first.');
  try{
    const result=compute();if(JSON.stringify(result)!==pending.preview){preview();return alert('Invoice details changed. Review again.')}
    pending.preview=null;const btn=document.getElementById('pcaConfirm');if(btn)btn.disabled=true;
    window.experimentalOrderAccounting.completePending(result.actual);
    pending=null;closeModal();renderOrders();
  }catch(e){alert('Accounting not completed: '+e.message+' Review any pending transaction before retrying.')}
}
window.experimentalPendingAccountingUI=Object.freeze({showQueue,open,preview,confirmInvoice});
})();
