// Development-only invoice reconciliation editor. No writes until confirmation.
(function(){
'use strict';
let pending=null;
const norm=x=>String(x??'').trim().toLowerCase();
const money=c=>fmtMoney(c/100);
function open(purchaseId){
  pending=null;
  const first=db.purchases.find(p=>String(p.id)===String(purchaseId));
  if(!first||first.source!=='Order receipt'||first.actualInvoiceNumber||!norm(first.order))throw new Error('Select an unreconciled purchase with an order reference.');
  const lines=db.purchases.filter(p=>p.source==='Order receipt'&&norm(p.vendor)===norm(first.vendor)&&norm(p.order)===norm(first.order));
  if(lines.some(p=>p.actualInvoiceNumber))throw new Error('This order is partly reconciled. Split invoice reconciliation is not supported.');
  const invoices=lines.map(p=>db.invoices.find(i=>String(i.id)===String(p.invoice)));
  if(invoices.some(i=>!i||i.totalIsQuotedEstimate!==true))throw new Error('Provisional accounting records are incomplete.');
  const cents=(k)=>invoices.reduce((n,i)=>n+Math.round(Number(i[k])*100),0)/100;
  pending={ids:lines.map(p=>String(p.id)),vendor:first.vendor,order:first.order,preview:null};
  const row=(p,i)=>'<div class="detail-card"><h3>'+esc(p.description)+'</h3><div class="task-note">'+esc(p.pn||'No PN')+' · '+esc(p.qty)+' '+esc(p.unit||'ea')+'</div>'+field('Confirmed unit price','iraPrice'+i,p.unitPrice,'number','step="any" min="0"')+field('Line subtotal','iraSub'+i,invoices[i].subtotal,'number','step="0.01" min="0"')+field('Allocated shipping','iraShip'+i,invoices[i].shipping,'number','step="0.01" min="0"')+field('Allocated tax','iraTax'+i,invoices[i].tax,'number','step="0.01" min="0"')+'</div>';
  openModal(modalHeader('Reconcile vendor invoice',first.vendor+' · '+first.order)+'<div class="notice" data-receipt-editor="group">Enter the actual invoice totals and line amounts. Inventory quantities cannot change here. Only complete invoices without discounts or refunds are supported.</div>'+field('Actual invoice number','iraNumber','')+field('Invoice date','iraDate',today(),'date')+lines.map(row).join('')+field('Invoice merchandise total','iraSubtotal',cents('subtotal'),'number','step="0.01" min="0"')+field('Invoice shipping total','iraShipping',cents('shipping'),'number','step="0.01" min="0"')+field('Invoice tax total','iraTaxTotal',cents('tax'),'number','step="0.01" min="0"')+field('Actual invoice total','iraTotal',cents('total'),'number','step="0.01" min="0"')+'<div id="iraPreview"></div><div class="modal-actions"><button class="secondary" onclick="closeModal()">Cancel</button><button class="primary" onclick="experimentalInvoiceUI.preview()">Review correction</button><button id="iraConfirm" class="success" disabled onclick="experimentalInvoiceUI.confirmInvoice()">Confirm invoice</button></div>',true);
}
function compute(){
  if(!pending)throw new Error('Open the reconciliation editor first.');
  const actual={vendor:pending.vendor,order:pending.order,invoice:String(val('iraNumber')||'').trim(),invoiceDate:val('iraDate'),subtotal:val('iraSubtotal'),shipping:val('iraShipping'),tax:val('iraTaxTotal'),total:val('iraTotal'),lines:pending.ids.map((id,i)=>{
    const p=db.purchases.find(x=>String(x.id)===id);
    if(!p)throw new Error('Purchase no longer exists.');
    return {purchaseId:id,pn:p.pn,description:p.description,qty:p.qty,unitPrice:val('iraPrice'+i),subtotal:val('iraSub'+i),shipping:val('iraShip'+i),tax:val('iraTax'+i)};
  })};
  const receipt=window.orderReceiptAccounting.validateFullInvoiceOrder(actual,db.orders,db.purchases);
  if(receipt.hasPending)throw new Error('This order has pending receipts; use mixed invoice completion.');
  const plan=window.orderReceiptAccounting.planInvoiceReconciliation(actual,db.purchases,db.invoices);
  return {actual,plan};
}
function preview(){
  const btn=document.getElementById('iraConfirm'),box=document.getElementById('iraPreview');
  if(!pending||!btn||!box)return;
  pending.preview=null;btn.disabled=true;
  try{
    const r=compute();pending.preview=JSON.stringify(r);
    box.innerHTML='<div class="detail-card"><h3>Financial correction</h3><div class="kv"><span>Previous estimate</span><b>'+money(r.plan.oldTotalCents)+'</b></div><div class="kv"><span>Confirmed total</span><b>'+money(r.plan.newTotalCents)+'</b></div><div class="kv"><span>Difference</span><b>'+money(r.plan.deltaCents)+'</b></div><div class="task-note">No new purchase or inventory credit.</div></div>';
    btn.disabled=false;
  }catch(error){box.textContent=error.message;}
}
function confirmInvoice(){
  if(!pending?.preview)return alert('Review correction first.');
  try{
    const r=compute();
    if(JSON.stringify(r)!==pending.preview){preview();return alert('Invoice details changed. Review again before confirming.');}
    const btn=document.getElementById('iraConfirm');if(btn)btn.disabled=true;
    pending.preview=null;
    window.experimentalOrderAccounting.reconcile(r.actual);
    pending=null;closeModal();renderPurchases();
  }catch(error){alert('Invoice not confirmed: '+error.message+' Review any pending transaction before retrying.');}
}
window.experimentalInvoiceUI=Object.freeze({open,preview,confirmInvoice});
})();
