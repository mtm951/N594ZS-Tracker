'use strict';
// Explicit mechanic-oriented candidate lists, not confirmation of ownership.
(function(){
 const A=x=>Array.isArray(x)?x:[],S=x=>String(x??''),key=x=>S(x).trim().toLowerCase().replace(/\s+/g,' '),E=x=>esc(S(x));
 const eq=(a,b)=>S(a)===S(b),catalog=()=>A(db.settings?.toolCatalog);
 const list=s=>s.split(/\s+/), range=(a,b)=>Array.from({length:b-a+1},(_,i)=>S(a+i));
 const metricW=range(6,32).concat(['34','36']),saeW=list('1/4 5/16 3/8 7/16 1/2 9/16 5/8 11/16 3/4 13/16 7/8 15/16 1 1-1/16 1-1/8 1-3/16 1-1/4 1-5/16 1-3/8 1-7/16 1-1/2');
 const hexM=list('1.5 2 2.5 3 4 4.5 5 5.5 6 7 8 9 10 11 12 13 14 15 16 17 19');
 const hexS=list('1/16 5/64 3/32 7/64 1/8 9/64 5/32 3/16 7/32 1/4 5/16 3/8 7/16 1/2 9/16 5/8 3/4');
 const torx=list('T5 T6 T7 T8 T9 T10 T15 T20 T25 T27 T30 T35 T40 T45 T47 T50 T55 T60 T70 T80 T90 T100');
 const etorx=list('E4 E5 E6 E7 E8 E10 E11 E12 E14 E16 E18 E20 E22 E24');
 const templates=[
  ['Metric combination wrench set','Metric combination wrenches','combination wrench','metric',metricW],
  ['SAE combination wrench set','SAE combination wrenches','combination wrench','SAE',saeW],
  ['Metric ratcheting wrenches','Metric ratcheting wrenches','ratcheting wrench','metric',range(6,24)],
  [null,'SAE ratcheting wrenches','ratcheting wrench','SAE',saeW.slice(0,13)],
  ['Metric Allen keys','Metric Allen keys','Allen key','metric',hexM],
  ['SAE Allen keys','SAE Allen keys','Allen key','SAE',hexS],
  [null,'Metric hex bit sockets','hex bit socket','metric',hexM.filter(x=>Number(x)>=3)],
  [null,'SAE hex bit sockets','hex bit socket','SAE',hexS.filter((_,i)=>i>=4)],
  ['Torx bits','Torx bits','Torx bit','Torx',torx],
  [null,'Tamper-resistant Torx bits','tamper-resistant Torx bit','Torx',torx.slice(2,17)],
  ['External Torx E-Torx sockets','External Torx sockets','E-Torx socket','E-Torx',etorx],
  ['Triple-square XZN bit set','Triple-square XZN bits','triple-square XZN bit','XZN',list('M4 M5 M6 M7 M8 M9 M10 M11 M12 M14 M16 M18')],
  ['Crowfoot wrench set — metric','Metric crowfoot wrenches','crowfoot wrench','metric',range(8,32).concat(['34','36'])],
  [null,'SAE crowfoot wrenches','crowfoot wrench','SAE',saeW],
  ['Axle nut socket set','Axle nut sockets','axle nut socket','metric',list('24 25 26 27 28 29 30 31 32 33 34 35 36 37 38 39 40 41 42 46')],
  ['Oil filter cap socket set','Oil filter cap sockets','oil filter cap socket','metric',list('24 27 28 29 30 32 36 38 64 65 67 68 73 74 75 76 77 79 80 82 84 86 87 88 90 92 93 95 96 100 108')],
  ['Bolt extraction socket set','Bolt extraction sockets','bolt extraction socket','metric',range(8,24)],
  [null,'SAE bolt extraction sockets','bolt extraction socket','SAE',saeW.slice(0,13)],
  ['Fan clutch wrench set','Fan clutch wrenches','fan clutch wrench','metric',list('22 24 27 30 32 34 36 38 40 41 42 46 48 50')],
  ['Spark plug socket','Metric spark plug sockets','spark plug socket','metric',list('14 16 18 21')],
  [null,'SAE spark plug sockets','spark plug socket','SAE',list('5/8 13/16')],
  ['Fractional drill bit set','Fractional drill bits','drill bit','SAE',Array.from({length:32},(_,i)=>fraction(i+1,64))],
  ['Numbered drill bit set','Numbered drill bits','drill bit','numbered',range(1,60).map(x=>'#'+x)],
  ['Transfer punch set','Transfer punches','transfer punch','SAE',Array.from({length:28},(_,i)=>fraction(i+3,32))]
 ];
 function fraction(n,d){let a=n,b=d;while(b){const t=a%b;a=b;b=t}n/=a;d/=a;return d===1?S(n):n+'/'+d}
 const socketRanges={
  '1/4':{metric:list('4 4.5 5 5.5 6 7 8 9 10 11 12 13 14 15'),SAE:list('5/32 3/16 7/32 1/4 9/32 5/16 11/32 3/8 7/16 1/2 9/16')},
  '3/8':{metric:range(6,24),SAE:saeW.slice(0,13)},
  '1/2':{metric:range(8,36).concat(['38']),SAE:saeW.slice(2,17)},
  '3/4':{metric:list('19 21 22 24 26 27 28 30 32 33 34 35 36 38 41 46 50'),SAE:list('3/4 7/8 15/16 1 1-1/16 1-1/8 1-1/4 1-5/16 1-3/8 1-1/2 1-5/8 1-3/4 1-7/8 2')}
 };
 function displaySize(s,sys){return sys==='metric'?s+' mm':sys==='SAE'?s+'"':s}
 function canonical(s){const x=key(s).replace(/["]|\s*mm$/g,'').trim(),m=x.match(/^(?:(\d+)[- ])?(\d+)\/(\d+)$/);return m?S(Number(m[1]||0)+Number(m[2])/Number(m[3])):x}
 function plan(all,makeId){
  const add=[],seen=new Set(all.map(t=>S(t.id)));const id=()=>{const n=makeId();if(!Number.isSafeInteger(n)||seen.has(S(n)))throw Error('Duplicate catalog ID.');seen.add(S(n));return n};
  const parent=n=>n?all.find(t=>key(t.name)===key(n)):null;
  const names=new Set(all.map(t=>key(t.name))), groupSizes=new Set(all.map(t=>key(t.toolSetGroup)+'|'+canonical(t.size))), socketKey=t=>[key(t.driveSize).replace(/"/g,''),key(t.measurementSystem),t.impactRated===true?'impact':t.socketDepth,canonical(t.size)].join('|'), socketKeys=new Set(all.filter(t=>t.toolType==='socket').map(socketKey));
  const knownCrowfoot=all.some(t=>/\b7\/8(?:-inch|")?\s*(?:jaw)?\b/i.test(S(t.name))&&/crowfoot/i.test(S(t.name)));
  function append(t){add.push(t);names.add(key(t.name));groupSizes.add(key(t.toolSetGroup)+'|'+canonical(t.size));if(t.toolType==='socket')socketKeys.add(socketKey(t));}
  for(const [parentName,group,type,sys,sizes] of templates){const p=parent(parentName);
   for(const s of sizes){const size=displaySize(s,sys),name=size+' '+type;
    const dupe=names.has(key(name))||groupSizes.has(key(group)+'|'+canonical(size))||(type==='crowfoot wrench'&&sys==='SAE'&&s==='7/8'&&knownCrowfoot);
    if(dupe)continue;
    append({id:id(),name,spec:sys+'; verify actual style and drive where applicable',category:p?.category||'Hand tools',toolType:'sized',size,measurementSystem:sys,toolSetGroup:group,parentToolId:p?.id??null,ownership:'Unverified',quantityOwned:null,quantityVerifiedAt:null,purchaseIntent:'None',condition:'Unknown',location:'Unknown',storage:'',candidateSize:true,notes:'Suggested mechanic audit size; actual ownership has not been verified.'})
   }
  }
  for(const [drive,systems] of Object.entries(socketRanges))for(const [sys,sizes] of Object.entries(systems))for(const kind of (drive==='3/4'?['shallow','impact']:['shallow','deep','impact'])){
   const p=parent(kind==='impact'?'Impact socket sets':sys==='metric'?(kind==='deep'?'Metric deep sockets':'Metric shallow sockets'):null);
   for(const s of sizes){const size=displaySize(s,sys),group=drive+'" drive '+sys+' '+kind+' sockets',name=size+' '+kind+' socket — '+drive+'" drive ('+sys+')';
    if(names.has(key(name))||socketKeys.has([drive,key(sys),kind,canonical(size)].join('|')))continue;
    append({id:id(),name,spec:drive+'" drive; '+sys+'; '+(kind==='impact'?'impact, depth unspecified':kind),category:'Hand tools',toolType:'socket',size,driveSize:drive+'"',measurementSystem:sys,socketDepth:kind==='impact'?'':kind,impactRated:kind==='impact'?true:null,toolSetGroup:group,parentToolId:p?.id??null,ownership:'Unverified',quantityOwned:null,quantityVerifiedAt:null,purchaseIntent:'None',condition:'Unknown',location:'Unknown',storage:'',candidateSize:true,notes:'Suggested mechanic audit size; actual ownership has not been verified.'});
   }
  }
  return add;
 }
 function guard(){if(typeof cloudSession!=='undefined'&&cloudSession&&typeof cloudWorkspaceId!=='undefined'&&cloudWorkspaceId&&!canCloudEdit())return alert('Viewer access is read-only.');if(window.atomicReceiptOutbox?.hasPending?.())return alert('Complete pending inventory transaction first.');if(['active','review'].includes(db.settings?.toolInventoryAudit?.status))return alert('Finish or cancel the current tool audit before expanding its catalog.');return true}
 function makePlan(all){let n=Math.max(Date.now(),...all.map(x=>Number(x.id)||0));return plan(all,()=>++n)}
 function open(){if(!guard())return;const rows=makePlan(catalog()),groups=new Map();for(const r of rows)groups.set(r.toolSetGroup,(groups.get(r.toolSetGroup)||0)+1);
 openModal(modalHeader('Expand mechanic tool sizes','Add individually countable candidates')+'<p>Add '+rows.length+' missing size-specific records. Existing counts, tool history and links remain unchanged. New records are <b>Unverified</b>, not owned or needed to purchase. Count or skip them in the inventory audit.</p>'+[...groups].map(([g,n])=>'<div class="pt-row"><b>'+E(g)+'</b><span>'+n+'</span></div>').join('')+'<div class="modal-actions"><button class="secondary" onclick="closeModal()">Cancel</button><button class="primary" '+(!rows.length?'disabled':'')+' onclick="MechanicToolSizes.apply()">Add unverified sizes</button></div>',true)}
 function apply(){if(!guard())return;const rows=makePlan(catalog());if(!rows.length)return alert('All catalog candidate sizes already exist.');if(!confirm('Add '+rows.length+' unverified sizes without changing existing records?'))return;try{trackerStore.update('settings','singleton',d=>{if(['active','review'].includes(d.toolInventoryAudit?.status))throw Error('Finish the active audit first.');const live=A(d.toolCatalog);const next=makePlan(live);d.toolCatalog=[...live,...next]},{message:'Unverified mechanic tool sizes added.'});closeModal();window.renderToolbox?.()}catch(e){alert('Catalog update needs review: '+S(e.message||e))}}
 window.MechanicToolSizes=Object.freeze({open,apply,plan});
})();
