// ---------- SETTINGS / BACKUPS ----------
function saveSettings(){db.settings.currency=val('settingCurrency')||'USD';db.settings.ownerNote=val('settingOwnerNote');db.settings.showCosts=checked('settingShowCosts');db.settings.repositoryUrl=val('settingRepo');saveDB('Settings saved.')}
function downloadJSON(obj,filename){const blob=new Blob([JSON.stringify(obj,null,2)],{type:'application/json'}),u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),1000)}
function exportCoreData(){downloadJSON({format:'N594ZS_TRACKER_CORE_V3',version:3,exportedAt:new Date().toISOString(),db},`N594ZS_Core_Backup_${today()}.json`);toast('Core backup created.','good')}
function blobToDataURL(blob){return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.readAsDataURL(blob)})}
// Read-only recursive listing of the authenticated workspace. Never lists another
// workspace, creates signed public links, or modifies remote objects.
async function listBackupObjects(bucket,prefix){
  const files=[],seen=new Set(),folders=[prefix];
  while(folders.length){
    const folder=folders.pop();if(seen.has(folder))throw Error('Duplicate storage folder: '+folder);seen.add(folder);
    for(let offset=0;;offset+=100){
      const {data,error}=await bucket.list(folder,{limit:100,offset,sortBy:{column:'name',order:'asc'}});
      if(error)throw Error('Storage listing failed: '+error.message);
      if(!Array.isArray(data))throw Error('Storage listing unavailable.');
      for(const item of data){if(!item.name||item.name.includes('/')||item.name==='.'||item.name==='..')throw Error('Unexpected storage path.');const path=folder+'/'+item.name;if(item.id!=null||item.metadata!=null)files.push({path,size:item.metadata?.size??null,updatedAt:item.updated_at||item.created_at||'',type:item.metadata?.mimetype||''});else folders.push(path)}
      if(data.length<100)break;
    }
  }
  files.sort((a,b)=>a.path.localeCompare(b.path));if(new Set(files.map(f=>f.path)).size!==files.length)throw Error('Duplicate storage objects; retry backup.');return files;
}
async function backupSHA256(blob){const bytes=await blob.arrayBuffer(),hash=await crypto.subtle.digest('SHA-256',bytes);return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')}
function backupObjectSignature(files){return JSON.stringify(files.map(x=>[x.path,x.size,x.updatedAt]))}
let fullBackupRunning=false;
async function exportFullBackup(){
 if(fullBackupRunning)return;fullBackupRunning=true;
 try{
  const cloud=!!(supa&&cloudSession&&cloudWorkspaceId),workspace=cloud?String(cloudWorkspaceId):null;
  if(cloud&&(!navigator.onLine||localStorage.getItem('n594zs_pending_cloud_v4')==='1'||window.atomicReceiptOutbox?.hasPending?.()))throw Error('Synchronize pending changes before creating a cloud backup.');
  const core=JSON.stringify(db),snapshot=JSON.parse(core),packed=[],cloudFiles=[],manifest=[];
  const bucket=cloud?supa.storage.from(CLOUD_BUCKET):null,objects=cloud?await listBackupObjects(bucket,WORKSPACE_SLUG):[];
  toast('Building portable backup…');
  const local=await getAllAttachments();
  for(const f of local){if(!f.blob)throw Error('Missing local file: '+f.name);if(f.size!=null&&Number(f.size)!==f.blob.size)throw Error('Local file size mismatch: '+f.name);const hash=await backupSHA256(f.blob);packed.push({id:f.id,entityType:f.entityType,entityId:f.entityId,entityKey:f.entityKey,taskId:f.taskId,name:f.name,type:f.type,size:f.blob.size,addedAt:f.addedAt,dataUrl:await blobToDataURL(f.blob)});manifest.push({source:'local',id:f.id,size:f.blob.size,sha256:hash})}
  for(let i=0;i<objects.length;i++){
    const f=objects[i];if(!cloudSession||String(cloudWorkspaceId)!==workspace)throw Error('Workspace changed during backup.');
    const {data:blob,error}=await bucket.download(f.path);if(error||!blob)throw Error('Cannot download '+f.path+': '+(error?.message||'missing file'));
    if(f.size!=null&&Number(f.size)!==blob.size)throw Error('Cloud file size mismatch: '+f.path);
    const sha256=await backupSHA256(blob),dataUrl=await blobToDataURL(blob);
    cloudFiles.push({...f,size:blob.size,type:blob.type||f.type,dataUrl});manifest.push({source:'cloud',path:f.path,size:blob.size,sha256});
    // Convert normal attachment paths into V3-compatible local attachment records.
    // Special media paths are preserved in cloudFiles for administrative recovery.
    const segments=f.path.split('/');if(segments.length===4&&segments[1]!=='aircraft'){
      const [,entityType,entityId,filename]=segments;packed.push({id:'cloud-backup:'+f.path,entityType,entityId,entityKey:entityType+':'+entityId,taskId:entityType==='project'?entityId:undefined,name:filename.replace(/^[^_]+__/,'') ,type:blob.type||f.type,size:blob.size,addedAt:f.updatedAt,dataUrl});
    }
    if((i+1)%10===0)toast('Backing up cloud files: '+(i+1)+' / '+objects.length);
  }
  if(cloud){const after=await listBackupObjects(bucket,WORKSPACE_SLUG);if(backupObjectSignature(after)!==backupObjectSignature(objects))throw Error('Cloud storage changed during backup. Retry when uploads are finished.');if(!cloudSession||String(cloudWorkspaceId)!==workspace||localStorage.getItem('n594zs_pending_cloud_v4')==='1'||window.atomicReceiptOutbox?.hasPending?.())throw Error('Workspace or synchronization state changed during backup.')}
  if(JSON.stringify(db)!==core)throw Error('Tracker records changed during backup. Retry when edits have finished.');
  downloadJSON({format:'N594ZS_TRACKER_FULL_V3',version:3,exportedAt:new Date().toISOString(),db:snapshot,attachments:packed,cloudFiles,backupManifest:{scope:cloud?'authenticated workspace portable snapshot':'local browser only',workspace,localCount:local.length,cloudCount:objects.length,files:manifest,limitations:['Not a database schema or deleted-record backup','Cloud objects are archived; automatic cloud restoration is not supported','Core snapshot is the current browser data; cloud consistency is not a transactional snapshot']}},'N594ZS_Portable_Backup_'+today()+'.json');
  toast('Portable backup created: '+local.length+' local and '+objects.length+' cloud files.','good');
 }catch(e){alert('Backup not completed: '+e.message)}finally{fullBackupRunning=false}
}
function dataURLToBlob(dataUrl){const [head,data]=dataUrl.split(','),m=/data:(.*?)(;base64)?$/.exec(head),mime=m?.[1]||'application/octet-stream';if(head.includes(';base64')){const bin=atob(data),bytes=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);return new Blob([bytes],{type:mime})}return new Blob([decodeURIComponent(data)],{type:mime})}
async function importBackupObject(obj){if(obj?.backupManifest?.cloudCount>0&&typeof cloudSession!=='undefined'&&cloudSession)throw Error('Disconnect from cloud and use an isolated browser profile to inspect a portable cloud backup. Production restore is not supported.');let incoming=obj.db||obj;if(incoming.maintenance&&!incoming.projects)incoming=migrateV2(incoming);if(!incoming.aircraft||!Array.isArray(incoming.projects))throw new Error('This does not look like an N594ZS Tracker backup.');if(!confirm('Import this backup and replace the current core tracker data?'))return;db=incoming;normalizeDB();if(typeof persistBrowserData==='function')await persistBrowserData(db,{quiet:true});else localStorage.setItem(DB_KEY,JSON.stringify(db));if(Array.isArray(obj.attachments)&&obj.attachments.length){if(confirm(`This backup contains ${obj.attachments.length} attachment(s). Replace all current local attachments with the backup copies?`)){await clearAttachments();const d=await openAttachDB(),tx=d.transaction(ATTACH_STORE,'readwrite'),st=tx.objectStore(ATTACH_STORE);for(const f of obj.attachments){st.put({...f,blob:dataURLToBlob(f.dataUrl),dataUrl:undefined})}await new Promise((resolve,reject)=>{tx.oncomplete=()=>{d.close();resolve()};tx.onerror=()=>{d.close();reject(tx.error)}})}}renderAll();toast('Backup imported.','good')}
function resetData(){if(!confirm('Reset the core tracker data to the v3 starter dataset? Local attachments will not be deleted.'))return;db=clone(SEED);saveDB('Starter data restored.')}
async function renderStorageStats(){const el=document.getElementById('storageStats');if(!el)return;try{const files=await getAllAttachments(),bytes=files.reduce((s,f)=>s+num(f.size),0);el.innerHTML=`<div class="kv"><span>Stored attachments</span><b>${files.length}</b></div><div class="kv"><span>Approx. attachment size</span><b>${formatBytes(bytes)}</b></div><div class="kv"><span>Core records</span><b>${db.projects.length+db.parts.length+db.orders.length+db.logs.length+db.docs.length} records</b></div>`}catch(e){el.textContent='Attachment storage is unavailable in this browser context.'}}
