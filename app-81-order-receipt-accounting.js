(function(root){
'use strict';
// Isolated receipt accounting planner. Not loaded by the production app.
// Amounts are allocated cumulatively in integer cents, so split receipts
// reconcile to the original order line without rounding drift.
function planReceiptPurchase(order, amount, purchases=[], invoices=[]){
  const finite=(v,label)=>{if(v===null||v===undefined||String(v).trim()==='')throw new Error(label+' is unknown');const n=Number(v);if(!Number.isFinite(n)||n<0)throw new Error(label+' is invalid');return n};
  const cents=(v,label)=>Math.round(finite(v,label)*100);
  const qty=finite(order.qty,'Order quantity'),prior=finite(order.receivedQty??0,'Prior receipt'),received=finite(amount,'Receipt quantity');
  if(!qty||!received||prior+received>qty+1e-9)throw new Error('Invalid receipt quantity');
  if(order.id==null||!String(order.id).trim())throw new Error('Missing order ID');
  const norm=v=>String(v??'').trim().toLowerCase();
  const vendor=norm(order.vendor);
  if(!vendor)throw new Error('Missing vendor');
  const refs=[order.orderNumber,order.purchaseOrder,order.tracking,order.invoice].map(norm).filter(Boolean);
  const sameRef=p=>[p.order,p.invoice,p.orderNumber,p.purchaseOrder,p.tracking].map(norm).some(x=>x&&refs.includes(x));
  // Existing historical receipts are deliberately not backfilled.
  // Any ambiguous invoice or manually entered purchase requires review.
  const linked=purchases.filter(p=>String(p.sourceOrderId??'')===String(order.id));
  const ambiguous=purchases.filter(p=>!linked.includes(p)&&norm(p.vendor)===vendor&&!(p.source==='Order receipt'&&p.sourceOrderId!=null&&String(p.sourceOrderId)!==String(order.id)&&String(p.sourceKey||'').startsWith('order-receipt:'+String(p.sourceOrderId)+':'))&&(sameRef(p)||(norm(order.partNo)&&norm(p.pn)===norm(order.partNo))||norm(p.description)===norm(order.item)));
  const invoiceMatches=invoices.filter(p=>norm(p.vendor)===vendor&&sameRef(p)&&!(p.source==='Order receipt'&&p.sourceReceiptKey&&p.invoice==='receipt:'+p.sourceReceiptKey&&purchases.some(x=>x.invoice===p.invoice&&x.sourceKey===p.sourceReceiptKey&&x.source==='Order receipt')));
  if(ambiguous.length||invoiceMatches.length) return {status:'review',reason:'Possible existing purchase or invoice',purchaseIds:ambiguous.map(p=>p.id),invoiceIds:invoiceMatches.map(p=>p.id)};
  const credited=linked.reduce((s,p)=>s+finite(p.qty,'Linked purchase quantity'),0);
  if(Math.abs(credited-prior)>1e-9)return {status:'review',reason:'Historical receipt quantity does not reconcile'};
  const unitPrice=finite(order.unitPrice,'Unit price');
  const lineCents=Math.round(qty*unitPrice*100);
  // Blank charges are unknown, not zero. Do not invent final costs.
  const shippingCents=cents(order.shipping,'Shipping'),taxCents=cents(order.tax,'Tax');
  const next=Math.min(qty,prior+received);
  const allocate=total=>Math.round(total*next/qty)-Math.round(total*prior/qty);
  const merchandise=allocate(lineCents),shipping=allocate(shippingCents),tax=allocate(taxCents);
  const key='order-receipt:'+String(order.id)+':'+String(next);
  if(purchases.some(p=>p.sourceKey===key))return {status:'review',reason:'Receipt key already exists'};
  return {status:'ready',sourceKey:key,sourceOrderId:order.id,qty:received,unitPrice,merchandiseCents:merchandise,shippingCents:shipping,taxCents:tax,totalCents:merchandise+shipping+tax,receivedThrough:next};
}

// A receipt produces a synthetic, clearly labeled accounting record, not a
// vendor-issued invoice. Separate receipt IDs avoid altering previous spend.
// The existing financial report can sum these without folding shipping into
// historical merchandise unit prices. A later actual invoice requires explicit
// reconciliation before import; this prototype does not implement that step.
function materializeReceiptPurchase(order, amount, date, purchases=[], invoices=[]){
  const p=planReceiptPurchase(order,amount,purchases,invoices);
  if(p.status!=='ready')return p;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(String(date))||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)throw new Error('Invalid receipt date');
  const invoiceId='receipt:'+p.sourceKey;
  const purchaseId=p.sourceKey;
  if(purchases.some(x=>String(x.id)===purchaseId)||invoices.some(x=>String(x.id)===invoiceId||String(x.invoice)===invoiceId))return {status:'review',reason:'Generated record ID already exists'};
  const reference=String(order.orderNumber||order.purchaseOrder||order.tracking||'');
  const purchase={id:purchaseId,source:'Order receipt',sourceKey:p.sourceKey,sourceOrderId:order.id,
    vendor:order.vendor,order:reference,invoice:invoiceId,shipDate:date,receivedDate:date,
    pn:order.partNo||'',description:order.item||'',qty:p.qty,unit:order.unit||'ea',unitPrice:p.unitPrice,
    priceKnown:true,system:order.system||'General',projectId:order.projectId||null,
    inventoryPartId:order.partId||null,inventoryApplied:!!order.partId,inventoryAppliedQty:order.partId?p.qty:0,
    disposition:order.partId?'On Hand':'Unknown',remainingQty:order.partId?p.qty:'',
    notes:'Generated from receipt; stock credit, if linked, must occur in the same atomic transaction.'};
  const invoice={id:invoiceId,invoice:invoiceId,order:reference,vendor:order.vendor,invoiceDate:date,
    source:'Order receipt',sourceReceiptKey:p.sourceKey,sourceOrderId:order.id,
    subtotal:p.merchandiseCents/100,shipping:p.shippingCents/100,freight:p.shippingCents/100,tax:p.taxCents/100,total:p.totalCents/100,
    totalIsQuotedEstimate:true,notes:'Provisional receipt accounting record; not a vendor-issued invoice.'};
  return {...p,purchase,invoice};
}

// Read-only import preflight. Exact reference matches are not permission to
// overwrite a receipt, and part-only matches must be reviewed, not merged.
function reviewIncomingPurchase(incoming,purchases=[],invoices=[]){
  const norm=x=>String(x??'').trim().toLowerCase();
  const vendor=norm(incoming.vendor);
  const refs=[incoming.order,incoming.invoice,incoming.orderNumber,incoming.purchaseOrder].map(norm).filter(Boolean);
  const hasRef=x=>[x.order,x.invoice,x.orderNumber,x.purchaseOrder].map(norm).some(v=>v&&refs.includes(v));
  const candidates=purchases.filter(p=>p.source==='Order receipt'&&norm(p.vendor)===vendor&&
    (hasRef(p)||(norm(incoming.pn)&&norm(p.pn)===norm(incoming.pn))||
      (norm(incoming.description)&&norm(p.description)===norm(incoming.description))));
  const financial=invoices.filter(i=>i.source==='Order receipt'&&norm(i.vendor)===vendor&&
    (hasRef(i)||candidates.some(p=>p.invoice===i.invoice)));
  if(candidates.length||financial.length)return {status:'review',reason:'Possible receipt-generated expense; reconcile before importing',purchaseIds:candidates.map(p=>p.id),invoiceIds:financial.map(i=>i.id)};
  return {status:'clear'};
}
root.orderReceiptAccounting=Object.freeze({planReceiptPurchase,materializeReceiptPurchase,reviewIncomingPurchase});
})(typeof window==='undefined'?globalThis:window);
