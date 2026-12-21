'use strict';
// Physical counts are drafts. Only an explicitly approved, single-Part
// correction uses the existing append-only inventory adjustment transaction.
(function(){
  const A=x=>Array.isArray(x)?x:[], S=x=>String(x??''), E=x=>esc(S(x)), eq=(a,b)=>S(a)===S(b);
  const now=()=>new Date().toISOString(), current=()=>db.settings?.partsInventoryAudit, parts=()=>A(db.parts);
  const find=id=>parts().find(p=>eq(p.id,id)), answer=(a,id)=>A(a?.answers).find(x=>eq(x.partId,id));
  const unit=p=>p.unit||'ea', onHand=p=>partAvailable(p), pageSize=15;
  let page=0, view=null, busy=false;
  // In a connected workspace, physical reconciliation is intentionally single-device.
  // Part version checks cannot lock a newly created consumption log on another device.
  const pending=()=>!!window.atomicReceiptOutbox?.hasPending?.();
  const cloud=()=>typeof cloudSession!=='undefined'&&!!cloudSession&&typeof cloudWorkspaceId!=='undefined'&&!!cloudWorkspaceId;
  const dirty=()=>cloud()&&(localStorage.getItem('n594zs_pending_cloud_v4')==='1'||(typeof cloudLoading!=='undefined'&&cloudLoading));
  function guard(){if(busy){alert('Wait for the current audit operation.');return false}if(cloud()&&typeof canCloudEdit==='function'&&!canCloudEdit()){alert('Viewer access is read-only.');return false}if(pending()){alert('Resolve the pending inventory transaction before editing the audit.');return false}return true}
  function scopeRows(all,scope){
    return all.filter(p=>(scope.retired||p.status!=='Retired')&&(!scope.system||S(p.system)===scope.system)&&(!scope.location||S(p.location)===scope.location)).sort((a,b)=>S(a.location).localeCompare(S(b.location),undefined,{numeric:true})||S(a.name).localeCompare(S(b.name),undefined,{numeric:true})||S(a.id).localeCompare(S(b.id)));
  }
  function parseCount(raw){const v=S(raw).trim();if(!/^\d+(?:\.\d{1,6})?$/.test(v)||!Number.isFinite(Number(v))||Number(v)>1000000000)throw Error('Use a nonnegative quantity with up to six decimal places.');return Number(v)}
  // The quantity alone cannot detect offsetting receipts/consumption. Include
  // stock-related source records, the unit, and the linked consumption rows.
  function signature(p){
    if(!p)return null;
    const uses=A(db.logs).flatMap(l=>A(l.consumedParts).filter(x=>eq(x.partId,p.id)).map(x=>[S(l.id),S(x.id),x.qty,x.unit||''])).map(x=>JSON.stringify(x)).sort();
    const adjustments=A(p.inventoryAdjustments).map(x=>JSON.stringify([S(x.id),x.delta,x.reverses||null])).sort();
    const receipts=A(p.receiptHistory).map(x=>JSON.stringify([S(x.id),x.qty,x.unit||''])).sort();
    return JSON.stringify([p.stockQty??null,unit(p),S(p.name),S(p.partNo),S(p.system),S(p.location),onHand(p),adjustments,receipts,uses]);
  }
  const adjustId=(a,id)=>'parts-audit:'+S(a.id)+':'+S(id);
  function applied(a,id,p=find(id)){return A(p?.inventoryAdjustments).find(x=>eq(x.id,adjustId(a,id)))}
  function state(a,id){
    const x=answer(a,id),p=find(id),entry=applied(a,id,p);
    if(entry)return {kind:'applied',x,p,entry};
    if(!x)return {kind:'uncounted',p};
    if(x.skipped)return {kind:'skipped',x,p};
    if(!p)return {kind:'missing',x,p};
    if(signature(p)!==x.signature)return {kind:'stale',x,p};
    if(x.expected===null||!Number.isFinite(x.expected))return {kind:'unknown',x,p};
    const delta=x.count-x.expected;
    return {kind:Math.abs(delta)<1e-9?'match':'difference',x,p,delta};
  }
  function stats(a){const out={total:A(a?.partIds).length};for(const id of A(a?.partIds)){const kind=state(a,id).kind;out[kind]=(out[kind]||0)+1}return out}
  function mutate(a,fn,message){try{trackerStore.update('settings','singleton',d=>{
    const live=d.partsInventoryAudit;if(a&&(!live||!eq(live.id,a.id)||live.revision!==a.revision))throw Error('Audit changed. Reopen and review it.');
    fn(d,live);
  },{message});return true}catch(e){alert('Audit save needs review: '+S(e.message||e));return false}}
  function scopeLabel(s){return [s.system||'All systems',s.location||'All locations'].join(' · ')}
  const btn=(label,call,kind='secondary')=>'<button type="button" class="btn '+kind+'" onclick="'+call+'">'+label+'</button>';
  function open(){if(busy)return;view=null;page=0;const a=current();if(a){const next=A(a.partIds).findIndex(id=>state(a,id).kind==='uncounted');if(next<0)return review();page=Math.floor(next/pageSize);return countPage()}const systems=[...new Set(parts().map(p=>S(p.system)).filter(Boolean))].sort(),locations=[...new Set(parts().map(p=>S(p.location)).filter(Boolean))].sort();
    const opts=values=>'<option value="">All</option>'+values.map(v=>'<option value="'+E(v)+'">'+E(v)+'</option>').join('');
    const history=A(db.settings?.partsInventoryAuditHistory).slice().reverse();
    openModal(modalHeader('Parts inventory audit','Count physical on-hand stock, then review discrepancies')+
      '<p>Count the entire part record, including any stock reserved for a project. Orders not received and installed parts are not physical stock. No counts change inventory until you approve individual corrections.</p><div class="form-grid"><div><label>System</label><select id="paSystem">'+opts(systems)+'</select></div><div><label>Storage / record location</label><select id="paLocation">'+opts(locations)+'</select></div><div class="full"><label><input type="checkbox" id="paRetired"> Include retired records</label></div></div><div class="modal-actions">'+btn('Close','closeModal()')+btn('Start audit','PartsAudit.start()','primary')+'</div>'+
      (history.length?'<h3>Audit history</h3>'+history.map(h=>'<div class="pa-row"><div><b>'+E(scopeLabel(h.scope))+'</b><small>'+E(h.status)+' · '+E(S(h.endedAt).slice(0,10))+' · '+A(h.answers).length+' / '+A(h.partIds).length+' reviewed</small></div><button class="btn secondary" data-id="'+E(h.id)+'" onclick="PartsAudit.history(this.dataset.id)">Review</button></div>').join(''):'') ,true);
  }
  function start(){if(!guard())return;const scope={system:document.getElementById('paSystem')?.value||'',location:document.getElementById('paLocation')?.value||'',retired:!!document.getElementById('paRetired')?.checked};const rows=scopeRows(parts(),scope);if(!rows.length)return alert('No matching part records.');if(current())return open();if(mutate(null,d=>{if(d.partsInventoryAudit)throw Error('An audit already exists.');d.partsInventoryAudit={id:uid(),revision:1,scope,partIds:rows.map(p=>p.id),answers:[],startedAt:now()}},'Parts audit started.')){page=0;countPage()}}
  function countPage(){const a=current();if(!a)return open();const ids=A(a.partIds);page=Math.max(0,Math.min(page,Math.ceil(ids.length/pageSize)-1));const subset=ids.slice(page*pageSize,(page+1)*pageSize);view={auditId:a.id,revision:a.revision,rows:subset.map(id=>({id,signature:signature(find(id))}))};const s=stats(a);
    openModal(modalHeader('Count parts and materials',scopeLabel(a.scope))+'<p class="muted">'+(ids.length-(s.uncounted||0))+' of '+ids.length+' reviewed · Page '+(page+1)+' of '+Math.max(1,Math.ceil(ids.length/pageSize))+'</p><p class="tiny muted">Enter a physical count (zero is valid), or explicitly skip. Blank rows are not counted. Changes are drafts until approved.</p>'+
      subset.map((id,i)=>{const q=state(a,id),p=q.p,x=q.x,locked=q.kind==='applied';return '<div class="pa-count-row"><div><b>'+E(p?.name||x?.name||'Missing part')+'</b><small>'+E(p?.partNo||'')+' · '+E(p?.location||'Location not recorded')+'</small><small>On hand: '+E(p?onHand(p)??'Unknown':'Missing')+' '+E(p?unit(p):x?.unit||'')+(p&&typeof partReservedQty==='function'?' · Reserved: '+E(partReservedQty(p.id)):'')+'</small></div>'+(locked?'<strong>Adjustment recorded</strong>':'<label>Count<input aria-label="Physical count" id="paCount'+i+'" type="number" min="0" step="any" value="'+E(x&&!x.skipped?x.count:'')+'" '+(!p?'disabled':'')+' oninput="this.dataset.edited=\'1\';document.getElementById(\'paSkip'+i+'\').checked=false"></label><label class="pa-skip"><input id="paSkip'+i+'" type="checkbox" '+(x?.skipped?'checked':'')+' onchange="this.dataset.edited=\'1\'"> Skip</label>')+(q.kind==='stale'?'<small class="pa-warn">Stock changed — recount and re-enter the count.</small>':'')+'</div>'}).join('')+
      '<div class="modal-actions">'+btn('Cancel audit','PartsAudit.cancel()','danger')+btn('Save & close','PartsAudit.savePage(\'close\')')+(page?btn('Previous','PartsAudit.savePage(\'prev\')'):'')+(page*pageSize+subset.length<ids.length?btn('Save & next','PartsAudit.savePage(\'next\')','primary'):'')+btn('Save & review','PartsAudit.savePage(\'review\')','primary')+'</div>',true);
  }
  function savePage(action){if(!guard())return false;const a=current();if(!a||!view||!eq(a.id,view.auditId)||a.revision!==view.revision){alert('Audit changed. Reopen it.');return false}let rows=[];
    try{view.rows.forEach(({id,signature:shown},i)=>{const input=document.getElementById('paCount'+i),skip=document.getElementById('paSkip'+i);if(!input||!skip||(!input.dataset.edited&&!skip.dataset.edited))return;if(applied(a,id))throw Error('An adjustment already exists for this part.');const p=find(id);if(skip.checked){rows.push({partId:id,name:p?.name||answer(a,id)?.name||'Missing part',skipped:true,at:now()});return}if(!input.value.trim()){rows.push({partId:id,clear:true});return}if(!p||signature(p)!==shown)throw Error('Stock changed while counting '+(p?.name||id)+'. Reopen and recount.');rows.push({partId:id,name:p.name,unit:unit(p),expected:onHand(p),count:parseCount(input.value),signature:shown,at:now()})})}catch(e){alert(e.message);return false}
    if(rows.length&&!mutate(a,(d,live)=>{for(const x of rows){if(applied(live,x.partId))throw Error('An adjustment was already recorded.');live.answers=A(live.answers).filter(v=>!eq(v.partId,x.partId));if(!x.clear)live.answers.push(x)}live.revision++;live.updatedAt=now()},'Draft counts saved.'))return false;
    if(action==='next'){page++;countPage()}else if(action==='prev'){page--;countPage()}else if(action==='review')review();else closeModal();return true;
  }
  function review(){if(busy)return;view=null;const a=current();if(!a)return open();const s=stats(a),rows=A(a.partIds).map(id=>({id,...state(a,id)}));const unresolved=rows.filter(r=>['difference','stale','unknown','missing','uncounted'].includes(r.kind));
    const labels={difference:'Correction required',stale:'Stock changed — recount',unknown:'No reliable baseline — manual review',missing:'Part missing',uncounted:'Not counted',applied:'Adjustment recorded',match:'Matched',skipped:'Skipped'};
    openModal(modalHeader('Review parts inventory audit',scopeLabel(a.scope))+'<p>'+s.total+' parts · '+(s.match||0)+' matched · '+(s.applied||0)+' adjusted · '+(s.skipped||0)+' skipped · '+unresolved.length+' unresolved</p><div class="notice tiny">Corrections append to the existing inventory ledger one at a time. Wait for Synced after each correction. Do not receive or consume parts on another device during reconciliation. Unknown baselines need manual review.</div>'+
      rows.sort((a,b)=>Number(!['difference','stale','unknown','missing','uncounted'].includes(a.kind))-Number(!['difference','stale','unknown','missing','uncounted'].includes(b.kind))).map(r=>{const x=r.x,p=r.p,min=p?.minQty,low=x&&!x.skipped&&min!==''&&min!=null&&Number.isFinite(Number(min))&&x.count<Number(min);return '<div class="pa-row"><div><b>'+E(p?.name||x?.name||'Missing part')+'</b><small>'+E(labels[r.kind])+(x&&!x.skipped?' · Counted '+E(x.count)+' '+E(x.unit)+' · Recorded '+E(x.expected??'Unknown'):'')+(r.kind==='difference'?' · '+E(r.delta>0?'+':'')+E(Number(r.delta.toFixed(6))):'')+(low?' · Below reorder level':'')+'</small></div><div class="action-row">'+(r.kind==='difference'?'<button class="btn primary" data-id="'+E(r.id)+'" data-audit="'+E(a.id)+'" data-rev="'+a.revision+'" onclick="PartsAudit.apply(this.dataset.id,this.dataset.audit,Number(this.dataset.rev))">Approve correction</button>':'')+(!['applied','skipped','match'].includes(r.kind)?'<button class="btn secondary" data-id="'+E(r.id)+'" onclick="PartsAudit.recount(this.dataset.id)">Count</button>':'')+'</div></div>'}).join('')+
      '<div class="modal-actions">'+btn('Cancel audit','PartsAudit.cancel()','danger')+btn('Back to counts','PartsAudit.countPage()')+btn('Pause','closeModal()')+btn(unresolved.length?'Finish with unresolved items':'Finish audit','PartsAudit.finish()','primary')+'</div>',true);
  }
  function recount(id){if(!guard())return;const a=current(),idx=A(a?.partIds).findIndex(x=>eq(x,id));if(idx<0||applied(a,id))return;page=Math.floor(idx/pageSize);countPage()}
  async function apply(id,auditId,revision){
    if(!guard())return;let a=current();if(!a||!eq(a.id,auditId)||a.revision!==revision)return alert('Audit changed. Reopen it.');
    if(dirty())return alert('Wait until the tracker shows Synced before approving a correction.');
    let r=state(a,id);if(r.kind!=='difference')return alert('This count is no longer eligible. Recount or review history.');
    busy=true;
    try{
      if(cloud()){
        if(!navigator.onLine||!window.atomicReceiptOutbox?.shouldHandle?.('adjustment'))throw Error('Connect to synchronized inventory before approving.');
        await window.loadCloudState(true);
        if(dirty()||pending())throw Error('Inventory is not synchronized.');
      }
      a=current();if(!a||!eq(a.id,auditId)||a.revision!==revision)throw Error('Audit changed; review it again.');
      r=state(a,id);if(r.kind!=='difference')throw Error('Stock changed or correction already recorded; recount or review.');
      const x=r.x,delta=r.delta;if(!Number.isFinite(delta)||Math.abs(delta)<1e-9)throw Error('Invalid correction quantity.');if(!confirm('Record '+(delta>0?'+':'')+Number(delta.toFixed(6))+' '+x.unit+' for '+x.name+'? This appends a permanent count correction.'+(cloud()?' Confirm you are the only device changing this inventory until the correction is Synced. Do not approve if anyone is receiving or using parts elsewhere.':'')))return;
      const entry={id:adjustId(a,id),date:today(),delta,reason:'Count correction',notes:'Parts audit '+a.id+'; recorded '+x.expected+'; physically counted '+x.count+' '+x.unit,reverses:null};
      const work=tx=>tx.update('part',id,draft=>{
        const live=current();if(!live||!eq(live.id,auditId)||live.revision!==revision||state(live,id).kind!=='difference'||signature(draft)!==x.signature)throw Error('Stock or audit changed.');
        if(A(draft.inventoryAdjustments).some(v=>eq(v.id,entry.id)))throw Error('Correction already recorded.');
        draft.inventoryAdjustments=[...A(draft.inventoryAdjustments),entry];
      });
      if(cloud()){window.atomicReceiptOutbox.stageAdjustment(work,'Audit count correction');const result=await window.atomicReceiptOutbox.settleUI();if(result?.pending||result?.error||pending())throw Error('Correction pending synchronization — review System before retrying.')}
      else trackerStore.batch(work,{message:'Audit count correction recorded.'});
    }catch(e){alert(S(e.message||e))}
    finally{busy=false;review()}
  }
  function finish(){archive(false)}
  function cancel(){archive(true)}
  function archive(canceled){if(!guard())return;const a=current();if(!a)return;
    const s=stats(a),remaining=(s.uncounted||0)+(s.stale||0)+(s.difference||0)+(s.unknown||0)+(s.missing||0);if(!confirm(canceled?'Cancel this audit? Saved counts are archived. Any approved corrections remain in the ledger. Unsaved input is discarded.':'Finish this audit? '+remaining+' unresolved records will be documented, not adjusted.'))return;
    const outcomes=A(a.partIds).map(id=>{const r=state(a,id);return {partId:id,name:r.p?.name||r.x?.name||'Missing part',kind:r.kind,count:r.x?.count??null,expected:r.x?.expected??null,unit:r.x?.unit||r.p?.unit||'',adjustmentId:r.entry?.id??null}});
    if(mutate(a,(d,live)=>{d.partsInventoryAuditHistory=[...A(d.partsInventoryAuditHistory),{...live,status:canceled?'Canceled':remaining?'Completed with unresolved items':'Completed',endedAt:now(),outcomes}];d.partsInventoryAudit=null},canceled?'Parts audit canceled.':'Parts audit finished.'))open();
  }
  function history(id){view=null;const a=A(db.settings?.partsInventoryAuditHistory).find(x=>eq(x.id,id));if(!a)return;openModal(modalHeader('Parts audit history',a.status+' · '+scopeLabel(a.scope))+A(a.outcomes).map(r=>'<div class="pa-row"><div><b>'+E(r.name)+'</b><small>'+E(r.kind)+' · Recorded '+E(r.expected??'—')+' · Counted '+E(r.count??'—')+' '+E(r.unit)+'</small></div></div>').join('')+'<div class="modal-actions">'+btn('Back','PartsAudit.open()')+'</div>',true)}
  const style=document.createElement('style');style.textContent='.pa-count-row,.pa-row{display:grid;gap:10px;align-items:center;border-bottom:1px solid var(--line,#ddd);padding:10px 0}.pa-count-row{grid-template-columns:minmax(0,1fr) minmax(75px,110px) auto}.pa-row{grid-template-columns:minmax(0,1fr) auto}.pa-row small,.pa-count-row small{display:block;color:var(--muted);margin-top:4px}.pa-count-row input[type=number]{width:100%}.pa-skip{display:flex;align-items:center;gap:5px}.pa-warn{color:#994000!important;grid-column:1/-1}@media(max-width:560px){.pa-row{grid-template-columns:1fr}.pa-count-row{grid-template-columns:minmax(0,1fr) 80px auto}.pa-row .action-row{justify-content:flex-start}}';document.head.appendChild(style);
  window.PartsAudit=Object.freeze({open,start,countPage,savePage,review,recount,apply,cancel,finish,history,scopeRows,parseCount,signature,state,stats,adjustId});
})();
