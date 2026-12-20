const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clone = value => JSON.parse(JSON.stringify(value ?? {}));
let apiFetchRef, currentId='', currentData=null, activeTab='params', selectedKey='';
let onSaved=()=>{};
const labels = {params:'Параметры плагина',channels:'Каналы',table:'Таблица каналов',debug:'Отладчик',journal:'Журнал',log:'Лог плагина'};
export function evaluate(expr, scope) {
  if (expr === undefined || expr === null || expr === '') return false;
  const expression = String(expr).trim();
  // IntraSCADA v5 hide/visible expressions are declarative boolean expressions.
  // They may read data.<group>.<field>, __tool.* and named option lists.
  // Calls, assignments, indexing and statements are intentionally rejected.
  if (!/^[\w\s.$'"!<>=&|()+\-]+$/.test(expression)) return false;
  if (/(^|[^=!<>])=(?!=)|=>|\+\+|--|;|\b(?:new|function|return|this|globalThis|window|document)\b/.test(expression)) return false;
  try {
    return !!Function('data', '__tool', 'loglevelList', `"use strict"; return Boolean(${expression});`)(
      scope?.data || {}, scope?.__tool || {}, scope?.loglevelList || []
    );
  } catch (_) {
    // An unresolved schema reference must not hide an editable property.
    return false;
  }
}
function pathGet(obj,path){return String(path||'').split('.').reduce((v,k)=>v?.[k],obj)}
function pathSet(obj,path,value){const a=path.split('.');let o=obj;for(let i=0;i<a.length-1;i++)o=o[a[i]]??(o[a[i]]={});o[a.at(-1)]=value}
function selectId(value){return value&&typeof value==='object'?(value.id??value.value??''):value}
export function schemaScope(schema, values={}, extras={}) {
  const data={};
  for (const group of (Array.isArray(schema?.grid)?schema.grid:[])) {
    const row={};
    for (const field of (Array.isArray(schema?.[group.id])?schema[group.id]:[])) {
      const prop=field.prop||field.name;
      if (!prop) continue;
      let value=values[prop]!==undefined?values[prop]:field.default;
      if ((String(field.type||'').toLowerCase()==='droplist'||String(field.type||'').toLowerCase()==='select') && value!==undefined && value!==null && typeof value!=='object') value={id:value};
      row[prop]=value;
    }
    data[group.id]=row;
  }
  return {
    data,
    locale: extras.locale || {},
    __tool: extras.toolData || extras.__tool || {},
    loglevelList: extras.loglevelList || extras.toolData?.loglevelList || []
  };
}
export function resolveSchemaOptions(field, scope) {
  const raw=field.data;
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw==='object') return Object.entries(raw).map(([key,item])=>
    item && typeof item==='object' ? ({id:item.id??key,title:item.title??item.name??item.label??key,...item}) : ({id:key,title:String(item??key)}));
  if (typeof raw!=='string'||!raw.trim()) return [];
  const name=raw.trim();
  let resolved;
  if (name.startsWith('__tool.')) resolved=pathGet(scope.__tool,name.slice(7));
  else if (name.startsWith('data.')) resolved=pathGet(scope.data,name.slice(5));
  else resolved=pathGet(scope,name) ?? pathGet(scope.data,name);
  if (Array.isArray(resolved)) return resolved;
  if (resolved && typeof resolved==='object') return Object.entries(resolved).map(([key,item])=>
    item && typeof item==='object' ? ({id:item.id??key,title:item.title??item.name??item.label??key,...item}) : ({id:key,title:String(item??key)}));
  // Older plugin schemas occasionally encode a literal comma/semicolon list.
  if (!resolved && /[,;]/.test(name)) return name.split(/[;,]/).map(x=>x.trim()).filter(Boolean).map(x=>({id:x,title:x}));
  return [];
}
function fieldControl(field,value,path,scope){
  const type=String(field.type||'input').toLowerCase(), rawTitle=field.title||field.note||field.name||field.prop||'', title=String(rawTitle).startsWith('$')?(scope?.locale?.[String(rawTitle).slice(1)]||String(rawTitle).slice(1)):rawTitle;
  if(field.hide && evaluate(field.hide,scope))return '';
  if(field.visible && !evaluate(field.visible,scope))return '';
  if(type==='table'){
    const columns=Array.isArray(field.columns)?field.columns:[];
    const rows=currentData?.tableData?.[field.prop]||[];
    if(!columns.length)return `<div class="isc-form-text">${esc(title)} · таблица состояния экземпляра</div>`;
    const header=columns.map(c=>{const raw=String(c.title||c.prop||'');const label=raw.startsWith('$')?(scope?.locale?.[raw.slice(1)]||raw.slice(1)):raw;return `<th style="${c.width?`width:${Number(c.width)}px`:''}">${esc(label)}</th>`;}).join('');
    const body=rows.length?rows.map(row=>`<tr>${columns.map(c=>`<td>${esc(pathGet(row,c.prop)??'')}</td>`).join('')}</tr>`).join(''):`<tr><td colspan="${columns.length}">Нет данных состояния от экземпляра плагина</td></tr>`;
    return `<div class="isc-runtime-table">${title?`<div class="isc-form-header">${esc(title)}</div>`:''}<div class="isc-table-scroll"><table class="workspace-table"><thead><tr>${header}</tr></thead><tbody>${body}</tbody></table></div></div>`;
  }
  if(type==='header')return `<div class="isc-form-header">${esc(title)}</div>`;
  if(type==='text')return `<div class="isc-form-text">${esc(value??'')}</div>`;
  if(type==='button')return `<button type="button" class="isc-form-button" data-command="${esc(field.command||'')}" data-param="${esc(field.param||'')}">${esc(title)}</button>`;
  const id=`isc-field-${esc(path)}`, name=esc(path); let control='';
  if(type==='cb'||type==='checkbox') control=`<input id="${id}" data-bind="${name}" type="checkbox" ${value?'checked':''}>`;
  else if(type==='droplist'||type==='select') {
    const entries=resolveSchemaOptions(field,scope);
    const selected=selectId(value??field.default??'');
    let options=entries.filter(o=>o&&typeof o==='object'&&(!o.hide||!evaluate(o.hide,scope))).map(o=>{
      const optionId=o.id??o.value??o.key??'';
      const optionTitle=o.title??o.name??o.label??optionId;
      const translated=String(optionTitle).startsWith('$')?(scope?.locale?.[String(optionTitle).slice(1)]||String(optionTitle).slice(1)):optionTitle;
      return `<option value="${esc(optionId)}" data-value-type="${typeof optionId}" ${String(selected)===String(optionId)?'selected':''}>${esc(translated)}</option>`;
    }).join('');
    if(selected!==''&&!entries.some(o=>String(o?.id??o?.value??o?.key??'')===String(selected))) options=`<option value="${esc(selected)}" selected>${esc(selected)}</option>`+options;
    control=`<select id="${id}" data-bind="${name}">${options}</select>`;
  }
  else if(type==='textarea')control=`<textarea id="${id}" data-bind="${name}" rows="3">${esc(value??field.default??'')}</textarea>`;
  else {const inputType=type==='number'?'number':'text';control=`<input id="${id}" data-bind="${name}" type="${inputType}" value="${esc(value??field.default??'')}" ${field.min!==undefined?`min="${esc(field.min)}"`:''} ${field.max!==undefined?`max="${esc(field.max)}"`:''} ${path==='params.id'?'readonly':''}>`;}
  return `<label class="isc-field"><span>${esc(title)}</span>${control}</label>`;
}
function renderSchemaGrid(schema, values, prefix, scopeBase={}){
  const grid=Array.isArray(schema?.grid)?schema.grid:[];
  const scope=schemaScope(schema,values,{locale:scopeBase.locale||values.locale||{},toolData:scopeBase.toolData||currentData?.toolData||{}});
  if(!grid.length){
    const fields=Array.isArray(schema?.fields)?schema.fields:[];
    return `<div class="isc-form-grid">${fields.map(f=>fieldControl(f,values[f.prop||f.name],`${prefix}.${f.prop||f.name}`,scope)).join('')}</div>`;
  }
  return `<div class="isc-schema-grid">${grid.map(g=>{
    const fields=Array.isArray(schema[g.id])?schema[g.id]:[];
    if(g.hide&&evaluate(g.hide,scope))return '';
    const span=Math.max(1,Math.min(12,Number(g.xs)||12));
    return `<section class="isc-property-card" style="grid-column:span ${span}"><div class="isc-card-fields">${fields.map(f=>{
      const prop=f.prop||f.name;
      return fieldControl(f,values[prop]??f.default,`${prefix}.${prop}`,scope);
    }).join('')}</div></section>`;
  }).join('')}</div>`;
}
function schemaForTab(){return currentData?.forms?.formCommon||currentData?.forms?.formPluginCommon||{grid:[{id:'p1',xs:4},{id:'p2',xs:4},{id:'p3',xs:4}],p1:(currentData.parameterSchema||[]).map(f=>({prop:f.name,title:f.note||f.name,type:f.type,data:f.data,default:f.val}))};}
function getChannelTree(){return currentData.config.channels||[]}
function isFolderItem(item){return !!item?.foldertype || (!item?.vartype && !item?.address && item?.txt!==undefined && item?.r===undefined && item?.w===undefined)}
function channelKey(item,index){return `${isFolderItem(item)?'folder':'channel'}:${item.id||item.chan||index}`}
function renderChannelTree(){
  const channels=getChannelTree();
  const roots=channels.filter(c=>!c.parent&&!c.parentid&&!c.parentname);
  const childrenOf=(item)=>channels.filter(c=>String(c.parent||c.parentid||'')===String(item.id||'') || (!c.parent&&!c.parentid&&c.parentname&&String(c.parentname)===String(item.chan||'')));
  const renderItem=(item)=>{const i=channels.indexOf(item),key=channelKey(item,i),folder=isFolderItem(item),children=childrenOf(item);return `<div class="isc-tree-group"><button class="isc-tree-item ${selectedKey===key?'selected':''}" draggable="true" data-channel-key="${esc(key)}" data-select="${esc(key)}">${folder?(item.foldertype==='node'?'▣':'▰'):'▯'} ${esc(item.chan||item.id||'')}</button>${children.length?`<div class="isc-tree-children">${children.map(renderItem).join('')}</div>`:''}</div>`;};
  return `<div class="isc-tree-root"><button class="isc-tree-item ${!selectedKey?'selected':''}" data-select="root">⊟ <b>ALL</b></button>${roots.map(renderItem).join('')}</div>`;
}
function treeLeaf(c,i){const key=channelKey(c,i);return `<button class="isc-tree-item ${selectedKey===key?'selected':''}" data-select="${esc(key)}">▯ ${esc(c.chan||c.id||`ch${i+1}`)}</button>`}
function selectedItem(){const [kind,id]=selectedKey.split(':');return getChannelTree().find((c,i)=>channelKey(c,i)===selectedKey)||null}
function channelFormSchema(item){const isFolder=isFolderItem(item);return isFolder?(currentData.forms?.channelfolder||{}):(currentData.forms?.channelform||{});}
function renderProperties(){
  const item=selectedItem();if(!item){$('isc-properties').innerHTML='<div class="isc-empty">Выберите канал, папку или узел в дереве.</div>';return;}
  const schema=channelFormSchema(item),data=clone(item),channels=getChannelTree();
  const parentNode=!isFolderItem(item)?channels.find(x=>x.foldertype==='node'&&(String(item.parent||item.parentid||'')===String(x.id)||String(item.parentname||'')===String(x.chan))):null;
  const pnode=parentNode?{foldertype:'node',parentname:parentNode.chan||parentNode.id,parentunitid:parentNode.unitid,parentoffset:parentNode.parentoffset??0}:{foldertype:item.foldertype||''};
  const scope=schemaScope(schema,data,{locale:currentData.locale||{},toolData:currentData.toolData||{}});
  // pnode is a virtual inherited group in IntraSCADA channel forms, not a set
  // of fields stored on each child channel.
  scope.data.pnode={...scope.data.pnode,...pnode};
  const form=(schema.grid||[]).map(g=>{
    const fields=schema[g.id]||[];
    if(g.hide&&evaluate(g.hide,scope))return '';
    const groupSpan=Math.max(1,Math.min(12,Number(g.xs)||12));
    return `<section class="isc-property-card" style="grid-column:span ${groupSpan}"><div class="isc-card-fields">${fields.map(f=>{
      const prop=f.prop||f.name;
      const value=g.id==='pnode'?pnode[prop]:item[prop]??f.default;
      return fieldControl(f,value,`channel.${prop}`,scope);
    }).join('')}</div></section>`;
  }).join('');
  $('isc-properties').innerHTML=`<div class="isc-properties-title">Properties <span>${esc(item.chan||item.id||'')}</span></div><div class="isc-schema-grid">${form||'<div class="isc-empty">Для этого объекта не найдена JSON-схема формы.</div>'}</div>`;
}
function renderChannels(){ $('isc-channel-tree').innerHTML=renderChannelTree();renderProperties(); }
function setTab(tab){activeTab=tab;document.querySelectorAll('[data-isc-tab]').forEach(b=>b.classList.toggle('active',b.dataset.iscTab===tab));document.querySelectorAll('.isc-tab-page').forEach(p=>p.hidden=p.dataset.page!==tab);}
export async function openIntraConfigurator(id, fetcher, saved){apiFetchRef=fetcher;onSaved=saved||(()=>{});currentId=id;const r=await apiFetchRef(`/api/plugins/${encodeURIComponent(id)}/config`),d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||'Не удалось загрузить конфигурацию');currentData=d;selectedKey='';$('intra-config-title').textContent=`${d.name||id} · ${id}`;$('isc-params-host').innerHTML=renderSchemaGrid(schemaForTab(),currentData.config.params||{},'params',{...currentData.config.params,locale:currentData.locale||{}});renderChannels();renderChannelTable();setTab('params');$('intra-config-modal').hidden=false;}
function renderChannelTable(){const rows=getChannelTree().filter(c=>!isFolderItem(c));$('isc-channel-table').innerHTML=rows.map(c=>`<tr><td>${esc(c.chan||c.id)}</td><td>${esc(c.desc||'')}</td><td>${esc(c.vartype||'')}</td><td>${esc(c.address||'')}</td><td>${esc(c.r===1?'IN':'OUT')}</td></tr>`).join('')||'<tr><td colspan="5">Нет каналов</td></tr>';}
function readControlValue(el){if(el.type==='checkbox')return el.checked;if(el.tagName==='SELECT'){const option=el.selectedOptions?.[0];return option?.dataset.valueType==='number'?Number(el.value):el.value;}return el.type==='number'&&el.value!==''?Number(el.value):el.value;}
function collectBindings(root){const out={};root.querySelectorAll('[data-bind]').forEach(el=>{const p=el.dataset.bind;const key=p.slice(p.indexOf('.')+1);out[key]=readControlValue(el);});return out;}
function collectChannelBindings(){const item=selectedItem();if(!item)return;document.querySelectorAll('#isc-properties [data-bind]').forEach(el=>{const p=el.dataset.bind.split('.').slice(1).join('.');item[p]=readControlValue(el);});}
function uniqueChannelId(prefix){const used=new Set(getChannelTree().flatMap(c=>[String(c.id||''),String(c.chan||'')]));let n=1;while(used.has(`${prefix}${n}`))n++;return `${prefix}${n}`;}
function addChannel(){collectChannelBindings();const schema=currentData.channelDefault||{};const id=uniqueChannelId('ch');const parent=selectedItem();const c={...schema,id,chan:id,r:1};if(parent&&isFolderItem(parent)){c.parent=parent.id;c.parentname=parent.chan||parent.id;if(parent.foldertype==='node'){for(const prop of (currentData.sharedNodeFolderFields||[]))if(parent[prop]!==undefined)c[prop]=parent[prop];}}getChannelTree().push(c);selectedKey=channelKey(c,getChannelTree().length-1);renderChannels();}
function addFolder(node=false){collectChannelBindings();const prefix=node?'node':'folder',id=uniqueChannelId(prefix),n=Number(id.slice(prefix.length));const parent=selectedItem();const c=node?{...(currentData.nodeFolderDefault||{foldertype:'node',unitid:1}),chan:`Node${n}`,id}:{foldertype:'',chan:`Folder${n}`,txt:'',id};if(parent&&isFolderItem(parent)){c.parent=parent.id;c.parentname=parent.chan||parent.id;}getChannelTree().push(c);selectedKey=channelKey(c,getChannelTree().length-1);renderChannels();}
function channelParent(item,channels=getChannelTree()){
  if(item?.parent||item?.parentid){
    const id=String(item.parent||item.parentid);
    const found=channels.find(x=>String(x.id)===id);
    if(found)return found;
  }
  if(item?.parentname)return channels.find(x=>String(x.chan||'')===String(item.parentname))||null;
  return null;
}
function moveChannelTo(targetKey, sourceKey){
  if(!sourceKey||sourceKey===targetKey)return;
  const channels=getChannelTree();
  const source=channels.find((c,i)=>channelKey(c,i)===sourceKey);
  const target=targetKey&&targetKey!=='root'?channels.find((c,i)=>channelKey(c,i)===targetKey):null;
  if(!source||target&&!isFolderItem(target)||source===target)return;
  if(isFolderItem(source)){
    const descendants=new Set([source]);
    let changed=true;
    while(changed){changed=false;for(const c of channels){if(!descendants.has(c)&&descendants.has(channelParent(c,channels))){descendants.add(c);changed=true;}}}
    if(target&&descendants.has(target))return;
  }
  if(target){source.parent=target.id;source.parentname=target.chan||target.id;}
  else {delete source.parent;delete source.parentid;delete source.parentname;}
  if(target?.foldertype==='node'&&!isFolderItem(source)){
    for(const prop of (currentData.sharedNodeFolderFields||[]))if(target[prop]!==undefined)source[prop]=target[prop];
  }
  selectedKey=channelKey(source,channels.indexOf(source));
  renderChannels();renderChannelTable();
}
function openChannelContextMenu(event,key){
  event.preventDefault();event.stopPropagation();
  collectChannelBindings();selectedKey=key;renderChannels();
  let menu=document.getElementById('isc-channel-context-menu');
  if(!menu){menu=document.createElement('div');menu.id='isc-channel-context-menu';menu.className='isc-context-menu';menu.addEventListener('click',e=>{const button=e.target.closest('[data-isc-menu-action]');if(!button)return;const action=menu._actions?.[Number(button.dataset.iscMenuAction)];menu.hidden=true;if(action)action();});document.body.appendChild(menu);}
  const item=selectedItem(),folder=item&&isFolderItem(item);
  const actions=[
    ['Добавить канал',()=>addChannel()],
    ['Добавить папку',()=>addFolder(false)],
    ['Добавить узел',()=>addFolder(true)],
    ...(item?[['Удалить объект',()=>deleteSelected()]]:[])
  ];
  menu.innerHTML=actions.map((a,i)=>`<button type="button" data-isc-menu-action="${i}">${esc(a[0])}</button>`).join('');
  menu._actions=actions.map(x=>x[1]);menu.style.left=Math.max(6,Math.min(event.clientX,window.innerWidth-210))+'px';menu.style.top=Math.max(6,Math.min(event.clientY,window.innerHeight-180))+'px';menu.hidden=false;
}
function deleteSelected(){
  collectChannelBindings();const item=selectedItem();
  if(item){
    const channels=getChannelTree(),remove=new Set([item]);
    let changed=true;
    while(changed){changed=false;for(const c of channels){if(!remove.has(c)&&remove.has(channelParent(c,channels))){remove.add(c);changed=true;}}}
    currentData.config.channels=channels.filter(c=>!remove.has(c));
  }
  selectedKey='';renderChannels();renderChannelTable();
}
export function closeIntraConfigurator(){ const modal=$('intra-config-modal');if(!modal.classList.contains('isc-inline-host'))modal.hidden=true;currentData=null;}
export async function saveIntraConfigurator(){if(!currentData)return;collectChannelBindings();const params=collectBindings($('isc-params-host'));const channels=currentData.config.channels;const shared=currentData.sharedNodeFolderFields||[];for(const channel of channels.filter(c=>!isFolderItem(c))){const node=channels.find(n=>n.foldertype==='node'&&(String(channel.parent||channel.parentid||'')===String(n.id)||String(channel.parentname||'')===String(n.chan)));if(node)for(const prop of shared)if(node[prop]!==undefined)channel[prop]=node[prop];}const r=await apiFetchRef(`/api/plugins/${encodeURIComponent(currentId)}/config`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({params,channels})});const d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||'Не удалось сохранить конфигурацию');currentData=d;closeIntraConfigurator();await onSaved();}
export function bindIntraConfigurator(){const modal=$('intra-config-modal');if(modal.dataset.bound)return;modal.dataset.bound='1';modal.addEventListener('change',e=>{if(!e.target.matches('[data-bind]')||!currentData)return;if(e.target.dataset.bind.startsWith('params.')){currentData.config.params={...currentData.config.params,...collectBindings($('isc-params-host'))};$('isc-params-host').innerHTML=renderSchemaGrid(schemaForTab(),currentData.config.params,'params',{...currentData.config.params,locale:currentData.locale||{}});}else{collectChannelBindings();renderProperties();}});modal.addEventListener('click',e=>{const menuItem=e.target.closest('[data-isc-menu-action]');if(menuItem){const menu=document.getElementById('isc-channel-context-menu');const action=menu?._actions?.[Number(menuItem.dataset.iscMenuAction)];if(menu)menu.hidden=true;if(action)action();return;}const tab=e.target.closest('[data-isc-tab]');if(tab){setTab(tab.dataset.iscTab);return;}const sel=e.target.closest('[data-select]');if(sel){collectChannelBindings();selectedKey=sel.dataset.select==='root'?'':sel.dataset.select;renderChannels();return;}if(e.target.closest('[data-add-channel]'))addChannel();if(e.target.closest('[data-add-folder]'))addFolder(false);if(e.target.closest('[data-add-node]'))addFolder(true);if(e.target.closest('[data-delete-channel]'))deleteSelected();});
  modal.addEventListener('contextmenu',e=>{const row=e.target.closest('[data-channel-key]');if(row)openChannelContextMenu(e,row.dataset.channelKey);else if(e.target.closest('#isc-channel-tree'))openChannelContextMenu(e,'');});
  modal.addEventListener('dragstart',e=>{const row=e.target.closest('[data-channel-key]');if(!row)return;e.dataTransfer.setData('application/x-softplc-channel',row.dataset.channelKey);e.dataTransfer.effectAllowed='move';});
  modal.addEventListener('dragover',e=>{if(e.target.closest('[data-channel-key]')||e.target.closest('#isc-channel-tree')){e.preventDefault();e.dataTransfer.dropEffect='move';}});
  modal.addEventListener('drop',e=>{if(!e.dataTransfer.types.includes('application/x-softplc-channel'))return;e.preventDefault();const row=e.target.closest('[data-channel-key]');const target=row?.dataset.channelKey||'root';moveChannelTo(target,e.dataTransfer.getData('application/x-softplc-channel'));});
  document.addEventListener('click',e=>{if(!e.target.closest('#isc-channel-context-menu')){const menu=document.getElementById('isc-channel-context-menu');if(menu)menu.hidden=true;}});
}
