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
  const purchase={location:'',equipmentId:null,trackAsEquipment:false,id:purchaseId,source:'Order receipt',sourceKey:p.sourceKey,sourceOrderId:order.id,
    vendor:order.vendor,order:reference,invoice:invoiceId,shipDate:date,receivedDate:date,
    pn:order.partNo||'',description:order.item||'Purchase item',qty:p.qty,unit:order.unit||'ea',unitPrice:p.unitPrice,
    priceKnown:true,system:order.system||'General',projectId:order.projectId||null,
    inventoryPartId:order.partId||null,inventoryApplied:!!order.partId,inventoryAppliedQty:order.partId?p.qty:0,
    disposition:order.partId?'On Hand':'Unknown',remainingQty:order.partId?p.qty:'',
    notes:'Generated from receipt; stock credit, if linked, must occur in the same atomic transaction.'};
  const invoice={miscCharge:0,paidWithOrder:0,balanceDue:0,pdfBase64:'',pdfMime:'application/pdf',pdfName:'Invoice '+invoiceId+'.pdf',purchaseIds:[],id:invoiceId,invoice:invoiceId,order:reference,vendor:order.vendor,invoiceDate:date,
    source:'Order receipt',sourceReceiptKey:p.sourceKey,sourceOrderId:order.id,
    subtotal:p.merchandiseCents/100,shipping:p.shippingCents/100,freight:p.shippingCents/100,tax:p.taxCents/100,total:p.totalCents/100,
    totalIsQuotedEstimate:true,notes:'Provisional receipt accounting record; not a vendor-issued invoice.'};
  return {...p,purchase,invoice};
}

// Read-only import preflight. Exact reference matches are not permission to
// overwrite a receipt, and part-only matches must be reviewed, not merged.
function reviewIncomingPurchase(incoming,purchases=[],invoices=[],orders=[]){
  const norm=x=>String(x??'').trim().toLowerCase();
  const vendor=norm(incoming.vendor);
  const refs=[incoming.order,incoming.invoice,incoming.orderNumber,incoming.purchaseOrder].map(norm).filter(Boolean);
  const hasRef=x=>[x.order,x.invoice,x.orderNumber,x.purchaseOrder,x.orderReference,x.actualInvoiceNumber].map(norm).some(v=>v&&refs.includes(v));
  const candidates=purchases.filter(p=>p.source==='Order receipt'&&norm(p.vendor)===vendor&&
    (hasRef(p)||(norm(incoming.pn)&&norm(p.pn)===norm(incoming.pn))||
      (norm(incoming.description)&&norm(p.description)===norm(incoming.description))));
  const financial=invoices.filter(i=>i.source==='Order receipt'&&norm(i.vendor)===vendor&&
    (hasRef(i)||candidates.some(p=>p.invoice===i.invoice)));
  const pending=pendingReceiptQueue(orders).filter(r=>norm(r.vendor)===vendor&&
    (hasRef(r)||(norm(incoming.pn)&&norm(r.partNo)===norm(incoming.pn))||
     (norm(incoming.description)&&norm(r.description)===norm(incoming.description))));
  if(candidates.length||financial.length||pending.length)return {status:'review',reason:'Possible receipt-generated expense or pending receipt; reconcile before importing',purchaseIds:candidates.map(p=>p.id),invoiceIds:financial.map(i=>i.id),pendingKeys:pending.map(r=>r.sourceKey)};
  return {status:'clear'};
}
// Pure reconciliation proposal. Keep internal receipt IDs and stock fields
// unchanged; record the actual vendor invoice reference separately. Only
// complete, explicitly mapped invoices are supported in this first version.
// No live records are written by this function.
function planInvoiceReconciliation(actual,purchases=[],invoices=[]){
  const norm=x=>String(x??'').trim().toLowerCase();
  const require=(ok,msg)=>{if(!ok)throw new Error('Invoice reconciliation: '+msg)};
  const money=(x,label)=>{require(x!==null&&x!==undefined&&String(x).trim()!==''&&Number.isFinite(Number(x))&&Number(x)>=0,label+' missing or invalid');const n=Number(x)*100;require(Number.isSafeInteger(Math.round(n))&&Math.abs(n-Math.round(n))<1e-7,label+' must be exact cents');return Math.round(n)};
  const vendor=norm(actual.vendor),reference=norm(actual.invoice),order=norm(actual.order);
  require(vendor&&reference&&order,'vendor, invoice number and order reference required');
  require(/^\d{4}-\d{2}-\d{2}$/.test(String(actual.invoiceDate))&&Number.isFinite(Date.parse(actual.invoiceDate))&&new Date(actual.invoiceDate).toISOString().slice(0,10)===actual.invoiceDate,'invalid invoice date');
  require(Array.isArray(actual.lines)&&actual.lines.length,'explicit receipt line mapping required');
  require(!invoices.some(i=>norm(i.vendor)===vendor&&(norm(i.actualInvoiceNumber)===reference||norm(i.invoice)===reference)),'invoice already recorded');
  require(!purchases.some(p=>norm(p.vendor)===vendor&&(norm(p.invoice)===reference||norm(p.actualInvoiceNumber)===reference)),'invoice purchases already recorded');
  const related=purchases.filter(p=>p.source==='Order receipt'&&norm(p.vendor)===vendor&&norm(p.order)===order);
  require(related.length===actual.lines.length,'all receipt lines for this order must be mapped');
  require(!purchases.some(p=>p.source!=='Order receipt'&&norm(p.vendor)===vendor&&norm(p.order)===order),'existing non-receipt purchase for order');
  require(!invoices.some(i=>i.source!=='Order receipt'&&norm(i.vendor)===vendor&&norm(i.order)===order),'existing non-receipt invoice for order');
  const seen=new Set(),seenInvoices=new Set(),changes=[];let subtotal=0,shipping=0,tax=0,oldTotal=0;
  for(const line of actual.lines){
    const id=String(line.purchaseId??'');
    require(id&&!seen.has(id),'duplicate or missing mapped purchase ID');seen.add(id);
    const p=related.find(x=>String(x.id)===id);
    require(p&&!p.actualInvoiceNumber,'receipt missing or already reconciled');
    const inv=invoices.find(x=>String(x.id)===String(p.invoice));
    require(inv&&inv.source==='Order receipt'&&inv.totalIsQuotedEstimate===true&&inv.sourceReceiptKey===p.sourceKey&&String(inv.sourceOrderId)===String(p.sourceOrderId)&&norm(inv.vendor)===vendor&&norm(inv.order)===order&&!seenInvoices.has(String(inv.id)),'invalid provisional financial link');
    require(purchases.filter(x=>String(x.invoice)===String(inv.id)).length===1,'financial record is shared');seenInvoices.add(String(inv.id));
    require(Number.isFinite(Number(line.qty))&&Number(line.qty)>0&&Number(line.qty)===Number(p.qty),'quantity mismatch; physical receipts are not editable here');
    if(p.pn)require(norm(line.pn)===norm(p.pn),'part number mismatch');
    else require(norm(line.description)&&norm(line.description)===norm(p.description),'description mismatch');
    const m=money(line.subtotal,'line subtotal'),f=money(line.shipping,'line shipping'),t=money(line.tax,'line tax');
    const price=Number(line.unitPrice);
    require(line.unitPrice!==null&&line.unitPrice!==undefined&&String(line.unitPrice).trim()!==''&&Number.isFinite(price)&&price>=0&&Math.round(price*Number(p.qty)*100)===m,'unit price does not match subtotal');
    subtotal+=m;shipping+=f;tax+=t;oldTotal+=money(inv.total,'provisional total');
    const stamp={actualInvoiceNumber:String(actual.invoice).trim(),actualInvoiceDate:actual.invoiceDate};
    changes.push({purchaseBefore:{...p},invoiceBefore:{...inv},purchase:{...p,...stamp,unitPrice:price},
      invoice:{...inv,...stamp,subtotal:m/100,shipping:f/100,freight:f/100,tax:t/100,total:(m+f+t)/100,totalIsQuotedEstimate:false,
      provisionalAmounts:{subtotal:inv.subtotal,shipping:inv.shipping,tax:inv.tax,total:inv.total}}});
  }
  require(subtotal===money(actual.subtotal,'invoice subtotal')&&shipping===money(actual.shipping,'invoice shipping')&&tax===money(actual.tax,'invoice tax')&&subtotal+shipping+tax===money(actual.total,'invoice total'),'allocated amounts do not reconcile to invoice');
  return {status:'ready',changes,oldTotalCents:oldTotal,newTotalCents:subtotal+shipping+tax,deltaCents:subtotal+shipping+tax-oldTotal};
}
// Pending accounting lives on the receipt's Order, not in the expense
// ledger. Never manufacture a zero-priced purchase or invoice.
function planPendingReceipt(order,amount,date){
  const require=(ok,msg)=>{if(!ok)throw new Error('Pending receipt: '+msg)};
  const qty=Number(amount),ordered=Number(order.qty),prior=Number(order.receivedQty??0);
  require(order.id!=null&&Number.isFinite(qty)&&qty>0&&Number.isFinite(ordered)&&Number.isFinite(prior)&&prior>=0&&prior+qty<=ordered+1e-9,'invalid quantity');
  require(/^\d{4}-\d{2}-\d{2}$/.test(String(date))&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date,'invalid date');
  const unknown=['unitPrice','shipping','tax'].filter(k=>order[k]==null||String(order[k]).trim()==='');
  require(unknown.length>0||(order.accountingPending||[]).some(r=>r.status==='pending'),'no unknown costs; use ordinary accounting receipt');
  require(String(order.vendor||'').trim()&&String(order.item||'').trim(),'vendor and item are required');
  require(['unitPrice','shipping','tax'].every(k=>unknown.includes(k)||(Number.isFinite(Number(order[k]))&&Number(order[k])>=0)),'invalid costs');
  const sourceKey='order-receipt:'+String(order.id)+':'+String(Math.min(ordered,prior+qty));
  require(!(order.accountingPending||[]).some(x=>x.sourceKey===sourceKey),'duplicate receipt key');
  return {sourceKey,orderId:order.id,qty,date,receivedThrough:Math.min(ordered,prior+qty),unknownCosts:unknown,
    vendor:order.vendor||'',orderReference:order.orderNumber||order.purchaseOrder||order.tracking||'',partNo:order.partNo||'',description:order.item||'',unit:order.unit||'ea',
    system:order.system||'General',projectId:order.projectId||null,inventoryPartId:order.partId||null,inventoryAppliedQty:order.partId?qty:0,status:'pending'};
}
function pendingReceiptQueue(orders=[]){
  return orders.flatMap(o=>(Array.isArray(o.accountingPending)?o.accountingPending:[]).filter(r=>r.status==='pending').map(r=>({...r})));
}
// Read-only completion proposal for an entirely pending vendor invoice.
// Mixed provisional/pending invoices require a later unified reconciliation.
function planPendingInvoiceCompletion(actual,orders=[],purchases=[],invoices=[]){
  const norm=x=>String(x??'').trim().toLowerCase();
  const require=(ok,msg)=>{if(!ok)throw new Error('Pending accounting: '+msg)};
  const money=(x,label)=>{
    require(x!=null&&String(x).trim()!==''&&Number.isFinite(Number(x))&&Number(x)>=0,label+' missing or invalid');
    const v=Number(x)*100,n=Math.round(v);
    require(Number.isSafeInteger(n)&&Math.abs(n-v)<1e-7,label+' must be exact cents');return n;
  };
  const vendor=norm(actual.vendor),ref=norm(actual.order),invRef=norm(actual.invoice);
  require(vendor&&ref&&invRef,'vendor, order and invoice references required');
  require(/^\d{4}-\d{2}-\d{2}$/.test(String(actual.invoiceDate))&&Number.isFinite(Date.parse(actual.invoiceDate))&&new Date(actual.invoiceDate).toISOString().slice(0,10)===actual.invoiceDate,'invalid invoice date');
  require(!purchases.some(p=>norm(p.vendor)===vendor&&(norm(p.order)===ref||[p.invoice,p.actualInvoiceNumber].some(x=>norm(x)===invRef)))&&!invoices.some(i=>norm(i.vendor)===vendor&&(norm(i.order)===ref||[i.invoice,i.actualInvoiceNumber].some(x=>norm(x)===invRef))),'existing financial record; mixed or duplicate invoice requires review');
  const selected=pendingReceiptQueue(orders).filter(r=>norm(r.vendor)===vendor&&norm(r.orderReference)===ref);
  require(selected.length>0&&Array.isArray(actual.lines)&&actual.lines.length===selected.length,'map every pending receipt for this order');
  const seen=new Set(),changes=[];let sub=0,ship=0,tax=0;
  for(const line of actual.lines){
    const r=selected.find(r=>r.sourceKey===line.sourceKey);
    require(r&&!seen.has(r.sourceKey),'missing or duplicate receipt mapping');seen.add(r.sourceKey);
    const order=orders.find(o=>String(o.id)===String(r.orderId));
    require(order&&Number(order.receivedQty)>=r.receivedThrough&&Number(r.qty)>0,'receipt quantity is not supported by order history');
    require(Number(line.qty)===Number(r.qty),'quantity mismatch');
    require(r.partNo?norm(r.partNo)===norm(line.pn):norm(r.description)&&norm(r.description)===norm(line.description),'item mismatch');
    require(!purchases.some(p=>p.sourceKey===r.sourceKey||String(p.id)===r.sourceKey)&&!invoices.some(i=>i.sourceReceiptKey===r.sourceKey||String(i.id)==='receipt:'+r.sourceKey),'receipt already accounted');
    const m=money(line.subtotal,'line subtotal'),f=money(line.shipping,'line shipping'),t=money(line.tax,'line tax'),price=Number(line.unitPrice);
    require(line.unitPrice!=null&&String(line.unitPrice).trim()!==''&&Number.isFinite(price)&&price>=0&&Math.round(price*r.qty*100)===m,'unit price mismatch');
    // Block ambiguous same-item historical purchases; never silently merge.
    require(!purchases.some(p=>norm(p.vendor)===vendor&&(r.partNo&&norm(p.pn)===norm(r.partNo)||norm(p.description)&&norm(p.description)===norm(r.description))),'possible existing purchase; review required');
    const invoiceId='receipt:'+r.sourceKey,stamp={actualInvoiceNumber:String(actual.invoice).trim(),actualInvoiceDate:actual.invoiceDate};
    const purchase={location:'',equipmentId:null,trackAsEquipment:false,id:r.sourceKey,source:'Order receipt',sourceKey:r.sourceKey,sourceOrderId:r.orderId,vendor:r.vendor,order:r.orderReference,invoice:invoiceId,...stamp,
      shipDate:r.date,receivedDate:r.date,pn:r.partNo,description:r.description,qty:r.qty,unit:r.unit,unitPrice:price,priceKnown:true,
      system:r.system||'General',projectId:r.projectId||null,inventoryPartId:r.inventoryPartId,inventoryApplied:!!r.inventoryPartId,inventoryAppliedQty:r.inventoryAppliedQty,
      // Stock may already have been consumed since physical receipt.
      disposition:'Unknown',remainingQty:'',notes:'Accounting completed after physical receipt. No additional stock credit.'};
    const invoice={miscCharge:0,paidWithOrder:0,balanceDue:0,pdfBase64:'',pdfMime:'application/pdf',pdfName:'Invoice '+invoiceId+'.pdf',purchaseIds:[],id:invoiceId,invoice:invoiceId,order:r.orderReference,vendor:r.vendor,invoiceDate:actual.invoiceDate,source:'Order receipt',sourceReceiptKey:r.sourceKey,sourceOrderId:r.orderId,...stamp,
      subtotal:m/100,shipping:f/100,freight:f/100,tax:t/100,total:(m+f+t)/100,totalIsQuotedEstimate:false,notes:'Confirmed invoice for previously recorded pending receipt.'};
    changes.push({orderId:r.orderId,sourceKey:r.sourceKey,purchase,invoice,completed:{...r,status:'completed',purchaseId:purchase.id,invoiceId:invoice.id,...stamp}});
    sub+=m;ship+=f;tax+=t;
  }
  require(sub===money(actual.subtotal,'invoice subtotal')&&ship===money(actual.shipping,'invoice shipping')&&tax===money(actual.tax,'invoice tax')&&sub+ship+tax===money(actual.total,'invoice total'),'allocated amounts do not reconcile');
  return {status:'ready',changes,totalCents:sub+ship+tax};
}
// Unified invoice proposal: partition only explicitly mapped receipt types.
// Reuse both existing financial validators, then check the entire invoice.
function planMixedInvoiceCompletion(actual,orders=[],purchases=[],invoices=[]){
  const norm=x=>String(x??'').trim().toLowerCase();
  const require=(ok,msg)=>{if(!ok)throw new Error('Mixed invoice: '+msg)};
  const cents=(x)=>{
    require(x!=null&&String(x).trim()!==''&&Number.isFinite(Number(x))&&Number(x)>=0,'missing or invalid amount');
    const n=Math.round(Number(x)*100);require(Number.isSafeInteger(n)&&Math.abs(Number(x)*100-n)<1e-7,'amount must be exact cents');return n;
  };
  const vendor=norm(actual.vendor),ref=norm(actual.order),invoice=norm(actual.invoice);
  require(vendor&&ref&&invoice,'vendor, order and invoice required');
  require(Array.isArray(actual.lines)&&actual.lines.length,'explicit line mapping required');
  const same=x=>norm(x.vendor)===vendor&&norm(x.order)===ref;
  const related=purchases.filter(same),financial=invoices.filter(same);
  require(related.length&&related.every(p=>p.source==='Order receipt'&&!p.actualInvoiceNumber),'existing or reconciled purchase requires review');
  require(financial.length===related.length&&financial.every(i=>i.source==='Order receipt'&&i.totalIsQuotedEstimate===true&&!i.actualInvoiceNumber)&&related.every(p=>financial.filter(i=>String(i.id)===String(p.invoice)).length===1),'invalid provisional invoice links');
  require(![...purchases,...invoices].some(x=>norm(x.vendor)===vendor&&[x.invoice,x.actualInvoiceNumber].some(v=>norm(v)===invoice)),'invoice already recorded');
  const pending=pendingReceiptQueue(orders).filter(r=>norm(r.vendor)===vendor&&norm(r.orderReference)===ref);
  require(pending.length,'no pending receipts');
  const provisionalLines=actual.lines.filter(l=>l.purchaseId!=null&&l.sourceKey==null);
  const pendingLines=actual.lines.filter(l=>l.sourceKey!=null&&l.purchaseId==null);
  require(provisionalLines.length===related.length&&pendingLines.length===pending.length&&provisionalLines.length+pendingLines.length===actual.lines.length,'map every receipt exactly once');
  const keys=[...related.map(p=>String(p.id)),...pending.map(r=>String(r.sourceKey))];
  require(new Set(keys).size===keys.length,'duplicate receipt identity');
  const subset=lines=>{
    const sums={subtotal:0,shipping:0,tax:0};
    for(const l of lines)for(const k of Object.keys(sums))sums[k]+=cents(l[k]);
    return {...actual,lines,subtotal:sums.subtotal/100,shipping:sums.shipping/100,tax:sums.tax/100,total:(sums.subtotal+sums.shipping+sums.tax)/100};
  };
  const pa=subset(provisionalLines),pe=subset(pendingLines);
  for(const k of ['subtotal','shipping','tax','total'])require(cents(pa[k])+cents(pe[k])===cents(actual[k]),'allocations do not reconcile to invoice '+k);
  // Entire order must be received and accounted for; no split invoices yet.
  const orderRows=orders.filter(o=>norm(o.vendor)===vendor&&norm(o.orderNumber||o.purchaseOrder||o.tracking)===ref);
  require(orderRows.length&&orderRows.every(o=>Number(o.qty)>0&&Math.abs(Number(o.receivedQty)-Number(o.qty))<1e-8),'order is not fully received');
  require([...related.map(p=>p.sourceOrderId),...pending.map(r=>r.orderId)].every(id=>orderRows.some(o=>String(o.id)===String(id))),'receipt order reference changed');
  for(const o of orderRows){
    const qty=related.filter(p=>String(p.sourceOrderId)===String(o.id)).reduce((n,p)=>n+Number(p.qty),0)+pending.filter(r=>String(r.orderId)===String(o.id)).reduce((n,r)=>n+Number(r.qty),0);
    require(Math.abs(qty-Number(o.receivedQty))<1e-8,'historical receipt quantity does not reconcile');
  }
  const provisional=planInvoiceReconciliation(pa,purchases,invoices);
  // Only remove the validated sibling provisional records, not unrelated
  // historical records that the existing pending validator must inspect.
  const otherPurchases=purchases.filter(p=>!related.includes(p));
  const otherInvoices=invoices.filter(i=>!financial.includes(i));
  const completion=planPendingInvoiceCompletion(pe,orders,otherPurchases,otherInvoices);
  return {status:'ready',updates:provisional.changes,changes:completion.changes,oldTotalCents:provisional.oldTotalCents,totalCents:cents(actual.total),deltaCents:cents(actual.total)-provisional.oldTotalCents};
}
// Full-invoice workflow cannot finalize a partial delivery or an incomplete historical ledger.
function validateFullInvoiceOrder(actual,orders=[],purchases=[]){
  const norm=x=>String(x??'').trim().toLowerCase();
  const vendor=norm(actual?.vendor),ref=norm(actual?.order);
  const related=orders.filter(o=>norm(o.vendor)===vendor&&norm(o.orderNumber||o.purchaseOrder||o.tracking)===ref);
  if(!vendor||!ref||!related.length)throw new Error('Invoice reconciliation: original order reference unavailable.');
  if(related.some(o=>!Number.isFinite(Number(o.qty))||Number(o.qty)<=0||!Number.isFinite(Number(o.receivedQty))||Math.abs(Number(o.qty)-Number(o.receivedQty))>1e-8))throw new Error('Invoice reconciliation: order is not fully received.');
  const priced=purchases.filter(p=>p.source==='Order receipt'&&norm(p.vendor)===vendor&&norm(p.order)===ref);
  const pending=pendingReceiptQueue(orders).filter(r=>norm(r.vendor)===vendor&&norm(r.orderReference)===ref);
  if([...priced.map(p=>p.sourceOrderId),...pending.map(r=>r.orderId)].some(id=>!related.some(o=>String(o.id)===String(id))))throw new Error('Invoice reconciliation: receipt order reference changed.');
  for(const o of related){
    const qty=priced.filter(p=>String(p.sourceOrderId)===String(o.id)).reduce((n,p)=>n+Number(p.qty),0)+pending.filter(r=>String(r.orderId)===String(o.id)).reduce((n,r)=>n+Number(r.qty),0);
    if(!Number.isFinite(qty)||Math.abs(qty-Number(o.receivedQty))>1e-8)throw new Error('Invoice reconciliation: historical receipt quantity does not reconcile.');
  }
  return {hasPending:pending.length>0};
}
root.orderReceiptAccounting=Object.freeze({validateFullInvoiceOrder,planReceiptPurchase,materializeReceiptPurchase,reviewIncomingPurchase,planInvoiceReconciliation,planPendingReceipt,pendingReceiptQueue,planPendingInvoiceCompletion,planMixedInvoiceCompletion});
})(typeof window==='undefined'?globalThis:window);
