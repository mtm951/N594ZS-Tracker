// Isolated receipt accounting planner. Not loaded by the production app.
// Amounts are allocated cumulatively in integer cents, so split receipts
// reconcile to the original order line without rounding drift.
export function planReceiptPurchase(order, amount, purchases=[], invoices=[]){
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
  const ambiguous=purchases.filter(p=>!linked.includes(p)&&norm(p.vendor)===vendor&&(sameRef(p)||(norm(order.partNo)&&norm(p.pn)===norm(order.partNo))||norm(p.description)===norm(order.item)));
  const invoiceMatches=invoices.filter(p=>norm(p.vendor)===vendor&&sameRef(p));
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
