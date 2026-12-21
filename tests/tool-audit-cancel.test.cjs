const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const source=fs.readFileSync('app-80-tool-audit.js','utf8');
function setup(status='active'){
 let html='',alerts=[],prompts=[],confirmYes=true,fail=false,sequence=100,confirmHook=null;
 const tool={id:1,name:'Wrench',category:'Hand tools',quantityOwned:3,quantityVerifiedAt:'saved',ownership:'Owned',activity:[{id:7}]};
 const second={id:2,name:'Hammer',category:'Hammer',quantityOwned:null};
 const settings={toolCatalog:[tool,second],toolInventoryAudit:{id:42,status,scope:'all',cursor:status==='review'?2:1,toolIds:[1,2],answers:[{toolId:1,status:'verified',quantity:3,before:1,name:'Wrench'}],discovered:[{toolId:3,name:'Other',quantity:2}],updatedAt:'original',undo:{id:1}},toolInventoryAuditHistory:[{id:9,status:'complete',completedAt:'2026-01-01',scope:'all'}]};
 const db={settings}; const nodes={taScope:{value:'Hammer'},taUnknown:{checked:false}};
 const context={db,window:{ProjectTools:{quantity:t=>t.quantityOwned,globalOutstanding:()=>0,parseQuantity:Number}},document:{createElement:()=>({}),head:{appendChild(){}},getElementById:id=>nodes[id]},esc:s=>String(s).replace(/"/g,'&quot;'),openModal:x=>html=x,modalHeader:(h,s)=>h+' '+s,closeModal(){},toast(){},alert:x=>alerts.push(x),confirm:x=>{prompts.push(x);confirmHook?.();return confirmYes},uid:()=>++sequence,trackerStore:{update(type,id,fn){assert.equal(type,'settings');assert.equal(id,'singleton');const copy=structuredClone(db.settings);fn(copy);if(fail)throw Error('save failed');db.settings=copy}}};vm.runInNewContext(source,context);
 return {db,api:context.window.ToolAudit,html:()=>html,alerts,prompts,decline:()=>confirmYes=false,fail:()=>fail=true,race:()=>confirmHook=()=>db.settings.toolInventoryAudit.updatedAt='newer',setViewer:()=>Object.assign(context,{cloudSession:{},cloudWorkspaceId:'w',canCloudEdit:()=>false}),setPending:()=>context.window.atomicReceiptOutbox={hasPending:()=>true}};
}
for(const status of ['active','review']){
 const t=setup(status),before=structuredClone(t.db.settings.toolCatalog);t.api.open();assert.match(t.html(),/Cancel audit/);t.api.cancel('42','original');assert.equal(t.db.settings.toolInventoryAudit,null);assert.deepEqual(t.db.settings.toolCatalog,before);assert.equal(t.db.settings.toolInventoryAuditHistory.length,2);const archived=t.db.settings.toolInventoryAuditHistory[1];assert.equal(archived.status,'canceled');assert.equal(archived.answers.length,1);assert.equal(archived.discovered.length,1);assert.ok(archived.canceledAt);assert.equal(archived.undo,null);assert.match(t.html(),/Start audit/);assert.match(t.html(),/Canceled/);t.api.reviewHistory(42);assert.match(t.html(),/Canceled before completion/);assert.doesNotMatch(t.html(),/Finish audit/);t.api.open();t.api.start();assert.equal(t.db.settings.toolInventoryAudit.scope,'Hammer');assert.equal(t.db.settings.toolInventoryAudit.status,'active');assert.deepEqual(t.db.settings.toolCatalog,before);
}
for(const mode of ['decline','fail','race','setViewer','setPending']){
 const t=setup();t[mode]();t.api.cancel('42','original');assert.equal(t.db.settings.toolInventoryAudit.id,42);assert.equal(t.db.settings.toolInventoryAuditHistory.length,1);
}
{const t=setup();t.api.cancel('wrong','original');assert.equal(t.prompts.length,0);assert.equal(t.db.settings.toolInventoryAudit.id,42);t.api.cancel('42','stale');assert.equal(t.prompts.length,0);}
{const t=setup();t.api.setMode(true);assert.match(t.html(),/Cancel audit/);t.api.rapidInput(2,'7');t.decline();t.api.cancel('42','original');assert.match(t.prompts[0],/Unsaved rapid-entry counts/);assert.equal(t.db.settings.toolInventoryAudit.id,42);assert.equal(t.db.settings.toolCatalog[1].quantityOwned,null);}
{const t=setup();t.api.setMode(true);t.api.rapidInput(2,'7');t.api.cancel('42','original');assert.match(t.prompts[0],/Unsaved rapid-entry counts/);assert.equal(t.db.settings.toolCatalog[1].quantityOwned,null);assert.match(t.html(),/Start audit/);}
{const t=setup('review');t.api.finish();assert.equal(t.db.settings.toolInventoryAuditHistory[1].status,'complete');}
console.log('PASS: active/review cancellation, history, new scope, preservation, stale-state rejection, decline, write failure, viewer/outbox guard, rapid draft and finish regression');
