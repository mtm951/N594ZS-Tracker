// Development-only receiving UI. Not loaded by index.html or service worker.
// Explicit selection; never infer a shipment from a vendor name alone.
(function(){
'use strict';
let pending=null;
const money=c=>fmtMoney(c/100);
function open(orderIds){
  pending=null;
  if(!Array.isArray(orderIds)||!orderIds.length)throw new Error('Select order lines first.');
  const ids=[...new Set(orderIds.map(String))];
  const orders=ids.map(id=>db.orders.find(o=>String(o.id)===id));
  if(orders.some(o=>!o||isClosedOrder(o)||!(orderRemainingQty(o)>0)))throw new Error('Selected order line is unavailable.');
  const rows=orders.map((o,i)=>'<div class="group-receipt-row"><div><b>'+esc(o.item)+'</b><div class="task-note">'+esc(o.vendor||'')+' · '+esc(o.orderNumber||o.purchaseOrder||o.tracking||'No order reference')+' · '+(o.partId?'Linked inventory':'No inventory credit')+'</div></div>'+field('Quantity received','oraQty'+i,orderRemainingQty(o),'number','step="any" min="0" max="'+orderRemainingQty(o)+'"')+'</div>').join('');
  pending={ids,preview:null};
  openModal(modalHeader('Receive & record purchases','Review quantities and provisional costs')+'<div class="notice" data-receipt-editor="group">Only selected quantities will be received. No stock is credited for unlinked items.</div>'+rows+field('Received date','oraDate',today(),'date')+'<div id="oraPreview"></div><div class="modal-actions"><button class="secondary" onclick="closeModal()">Cancel</button><button class="primary" onclick="experimentalReceiptUI.preview()">Review costs</button><button id="oraConfirm" class="success" disabled onclick="experimentalReceiptUI.confirmReceipt()">Confirm receipt</button></div>',true);
}
function selection(){
  if(!pending)throw new Error('Open the receipt editor first.');
  const date=val('oraDate'),rows=[];
  for(let i=0;i<pending.ids.length;i++){
    const raw=String(val('oraQty'+i)).trim(),qty=Number(raw);
    if(!raw||!Number.isFinite(qty)||qty<0)throw new Error('Enter a valid received quantity.');
    if(qty>0){
      const o=db.orders.find(x=>String(x.id)===pending.ids[i]);
      if(!o)throw new Error('Order no longer exists.');
      rows.push({orderId:o.id,qty});
    }
  }
  return {rows,date};
}
function compute(){
  const selected=selection(),plan=window.experimentalOrderAccounting.prepare(selected.rows,selected.date);
  const totals=plan.receipts.reduce((a,r)=>{if(r.invoice)for(const k of ['subtotal','shipping','tax','total'])a[k]+=Math.round(Number(r.invoice[k])*100);return a},{subtotal:0,shipping:0,tax:0,total:0});
  return {selected,plan,totals};
}
function preview(){
  if(!pending)return;
  const button=document.getElementById('oraConfirm'),box=document.getElementById('oraPreview');
  if(!button||!box)return;
  pending.preview=null;button.disabled=true;
  try{
    const result=compute();
    pending.preview=JSON.stringify(result);
    box.innerHTML='<div class="detail-card"><h3>Receipt accounting preview</h3>'+result.plan.receipts.map(r=>r.pending?'<div class="kv"><span>'+esc(r.pending.description)+' · '+esc(r.qty)+' '+esc(r.pending.unit)+'</span><b>Accounting pending</b></div>':'<div class="kv"><span>'+esc(r.purchase.description)+' · '+esc(r.qty)+' '+esc(r.purchase.unit)+'</span><b>'+money(Math.round(r.invoice.total*100))+'</b></div>').join('')+
      [['Merchandise','subtotal'],['Shipping','shipping'],['Tax','tax'],['Known provisional total','total']].map(([label,key])=>'<div class="kv"><span>'+label+'</span><b>'+money(result.totals[key])+'</b></div>').join('')+
      '<div class="task-note">Known costs are estimated from the order. Pending amounts are excluded, not zero; reconcile against the actual invoice later.</div></div>';
    button.disabled=false;
  }catch(error){box.textContent=error.message;}
}
function confirmReceipt(){
  if(!pending?.preview)return alert('Review costs first.');
  try{
    const result=compute();
    if(JSON.stringify(result)!==pending.preview){preview();return alert('Receipt details changed. Review the updated costs before confirming.');}
    const button=document.getElementById('oraConfirm');
    if(button)button.disabled=true;
    pending.preview=null;
    window.experimentalOrderAccounting.receive(result.selected.rows,result.selected.date);
    pending=null;closeModal();renderOrders();
  }catch(error){alert('Receipt not confirmed: '+error.message+' Review any pending transaction before retrying.');}
}
window.experimentalReceiptUI=Object.freeze({open,preview,confirmReceipt});
})();
