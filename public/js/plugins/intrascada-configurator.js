const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clone = value => JSON.parse(JSON.stringify(value ?? {}));
let apiFetchRef, currentId='', currentData=null, activeTab='params', selectedKey='';
let onSaved=()=>{};
const labels = {params:'Параметры плагина',channels:'Каналы',table:'Таблица каналов',debug:'Отладчик',journal:'Журнал',log:'Лог плагина'};
function evaluate(expr, data) {
  if (!expr) return true;
  const s=String(expr).trim();
  if (!/^[\w\s.$'"!<>=&|()+\-]+$/.test(s)) return true;
  try { return !!Function('data', `"use strict"; return (${s});`)(data); } catch { return true; }
}
function pathGet(obj,path){return path.split('.').reduce((v,k)=>v?.[k],obj)}
function pathSet(obj,path,value){const a=path.split('.');let o=obj;for(let i=0;i<a.length-1;i++)o=o[a[i]]??(o[a[i]]={});o[a.at(-1)]=value}
function fieldControl(field,value,path,scope){
  const type=String(field.type||'input').toLowerCase(), rawTitle=field.title||field.note||field.name||field.prop||'', title=String(rawTitle).startsWith('$')?(scope?.locale?.[String(rawTitle).slice(1)]||String(rawTitle).slice(1)):rawTitle;
  if(field.hide && evaluate(field.hide,scope))return '';
  if(field.visible && !evaluate(field.visible,scope))return '';
  if(type==='table')return `<div class="isc-form-text">${esc(title)} · таблица на вкладке «Таблица каналов»</div>`;
  if(type==='header')return `<div class="isc-form-header">${esc(title)}</div>`;
  if(type==='text')return `<div class="isc-form-text">${esc(value??'')}</div>`;
  if(type==='button')return `<button type="button" class="isc-form-button" data-command="${esc(field.command||'')}" data-param="${esc(field.param||'')}">${esc(title)}</button>`;
  const id=`isc-field-${esc(path)}`, name=esc(path); let control='';
  if(type==='cb'||type==='checkbox') control=`<input id="${id}" data-bind="${name}" type="checkbox" ${value?'checked':''}>`;
  else if(type==='droplist'||type==='select') {
    // IntraSCADA v5 schemas use several representations for `data`:
    // array of {id,title}, object maps, and sometimes a scalar/string.
    // Normalize them before rendering instead of assuming Array#filter exists.
    const raw=field.data;
    let entries=[];
    if(Array.isArray(raw)) entries=raw;
    else if(raw && typeof raw==='object') entries=Object.entries(raw).map(([key,item])=>
      item && typeof item==='object' ? ({id:item.id??key,title:item.title??item.name??item.label??key,...item}) : ({id:key,title:String(item??key)}));
    else if(typeof raw==='string' && raw.trim()) entries=raw.split(/[;,|]/).map(x=>x.trim()).filter(Boolean).map(x=>({id:x,title:x}));
    const options=entries.filter(o=>o && typeof o==='object' && (!o.hide||!evaluate(o.hide,scope))).map(o=>{
      const optionId=o.id??o.value??o.key??'';
      const optionTitle=o.title??o.name??o.label??optionId;
      return `<option value="${esc(optionId)}" ${(String(value??field.default??'')===String(optionId))?'selected':''}>${esc(optionTitle)}</option>`;
    }).join('');
    control=`<select id="${id}" data-bind="${name}">${options}</select>`;
  }
  else if(type==='textarea')control=`<textarea id="${id}" data-bind="${name}" rows="3">${esc(value??field.default??'')}</textarea>`;
  else {const inputType=type==='number'?'number':'text';control=`<input id="${id}" data-bind="${name}" type="${inputType}" value="${esc(value??field.default??'')}" ${field.min!==undefined?`min="${esc(field.min)}"`:''} ${field.max!==undefined?`max="${esc(field.max)}"`:''} ${path==='params.id'?'readonly':''}>`;}
  return `<label class="isc-field"><span>${esc(title)}</span>${control}</label>`;
}
function renderSchemaGrid(schema, values, prefix, scopeBase={}){
  const grid=schema?.grid||[]; if(!grid.length)return `<div class="isc-form-grid">${(schema?.fields||[]).map(f=>fieldControl(f,values[f.prop||f.name],`${prefix}.${f.prop||f.name}`,{...scopeBase,...values})).join('')}</div>`;
  return `<div class="isc-schema-grid">${grid.map(g=>{const fields=schema[g.id]||[];const data={...scopeBase,...values};return `<section class="isc-property-card" style="grid-column:span ${Math.max(1,Math.min(12,Number(g.xs)||12))};${g.hide&&evaluate(g.hide,data)?'display:none':''}"><div class="isc-card-fields">${fields.map(f=>{const prop=f.prop;return fieldControl(f,values[prop],`${prefix}.${prop}`,data)}).join('')}</div></section>`}).join('')}</div>`;
}
function schemaForTab(){return currentData?.forms?.formCommon||currentData?.forms?.formPluginCommon||{grid:[{id:'p1',xs:4},{id:'p2',xs:4},{id:'p3',xs:4}],p1:(currentData.parameterSchema||[]).map(f=>({prop:f.name,title:f.note||f.name,type:f.type,data:f.data,default:f.val}))};}
function getChannelTree(){return currentData.config.channels||[]}
function isFolderItem(item){return !!item?.foldertype || (!item?.vartype && !item?.address && item?.txt!==undefined && item?.r===undefined && item?.w===undefined)}
function channelKey(item,index){return `${isFolderItem(item)?'folder':'channel'}:${item.id||item.chan||index}`}
function renderChannelTree(){
  const channels=getChannelTree();
  const roots=channels.filter(c=>!c.parent&&!c.parentid&&!c.parentname);
  const childrenOf=(item)=>channels.filter(c=>String(c.parent||c.parentid||'')===String(item.id||'') || (!c.parent&&!c.parentid&&c.parentname&&String(c.parentname)===String(item.chan||'')));
  const renderItem=(item)=>{const i=channels.indexOf(item),key=channelKey(item,i),folder=isFolderItem(item),children=childrenOf(item);return `<div class="isc-tree-group"><button class="isc-tree-item ${selectedKey===key?'selected':''}" data-select="${esc(key)}">${folder?(item.foldertype==='node'?'▣':'▰'):'▯'} ${esc(item.chan||item.id||'')}</button>${children.length?`<div class="isc-tree-children">${children.map(renderItem).join('')}</div>`:''}</div>`;};
  return `<div class="isc-tree-root"><button class="isc-tree-item ${!selectedKey?'selected':''}" data-select="root">⊟ <b>ALL</b></button>${roots.map(renderItem).join('')}</div>`;
}
function treeLeaf(c,i){const key=channelKey(c,i);return `<button class="isc-tree-item ${selectedKey===key?'selected':''}" data-select="${esc(key)}">▯ ${esc(c.chan||c.id||`ch${i+1}`)}</button>`}
function selectedItem(){const [kind,id]=selectedKey.split(':');return getChannelTree().find((c,i)=>channelKey(c,i)===selectedKey)||null}
function channelFormSchema(item){const isFolder=isFolderItem(item);return isFolder?(currentData.forms?.channelfolder||{}):(currentData.forms?.channelform||{});}
function renderProperties(){
  const item=selectedItem();if(!item){$('isc-properties').innerHTML='<div class="isc-empty">Выберите канал, папку или узел в дереве.</div>';return;}
  const schema=channelFormSchema(item),data=clone(item),parentNode=!isFolderItem(item)?getChannelTree().find(x=>x.foldertype==='node'&&(String(item.parent||item.parentid||'')===String(x.id)||String(item.parentname||'')===String(x.chan))):null;
  const group={...data};if(data.vartype)group.vartype={id:data.vartype};if(data.wvartype)group.wvartype={id:data.wvartype};
  const pnode=parentNode?{foldertype:'node',parentname:parentNode.chan||parentNode.id,parentunitid:parentNode.unitid,parentoffset:parentNode.parentoffset??0}:{};
  const mapped={p1:{...group},pnode,prw:{...group},p2:{...group},p3:{...group},p4:{...group},p8:{...group},p9:{...group},ptest:{...group},locale:currentData.locale||{}};
  const form=(schema.grid||[]).map(g=>{const fields=schema[g.id]||[];const scope={...mapped,[g.id]:{...mapped[g.id],...item},locale:currentData.locale||{}};return `<section class="isc-property-card" style="grid-column:span ${Math.max(1,Math.min(12,Number(g.xs)||12))};${g.hide&&evaluate(g.hide,scope)?'display:none':''}"><div class="isc-card-fields">${fields.map(f=>{const value=g.id==='pnode'?pnode[f.prop]:item[f.prop]??f.default;return fieldControl(f,value,`channel.${f.prop}`,scope)}).join('')}</div></section>`}).join('');
  $('isc-properties').innerHTML=`<div class="isc-properties-title">Properties <span>${esc(item.chan||item.id||'')}</span></div><div class="isc-schema-grid">${form||'<div class="isc-empty">Для этого объекта не найдена JSON-схема формы.</div>'}</div>`;
}
function renderChannels(){ $('isc-channel-tree').innerHTML=renderChannelTree();renderProperties(); }
function setTab(tab){activeTab=tab;document.querySelectorAll('[data-isc-tab]').forEach(b=>b.classList.toggle('active',b.dataset.iscTab===tab));document.querySelectorAll('.isc-tab-page').forEach(p=>p.hidden=p.dataset.page!==tab);}
export async function openIntraConfigurator(id, fetcher, saved){apiFetchRef=fetcher;onSaved=saved||(()=>{});currentId=id;const r=await apiFetchRef(`/api/plugins/${encodeURIComponent(id)}/config`),d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||'Не удалось загрузить конфигурацию');currentData=d;selectedKey='';$('intra-config-title').textContent=`${d.name||id} · ${id}`;$('isc-params-host').innerHTML=renderSchemaGrid(schemaForTab(),currentData.config.params||{},'params',{...currentData.config.params,locale:currentData.locale||{}});renderChannels();renderChannelTable();setTab('params');$('intra-config-modal').hidden=false;}
function renderChannelTable(){const rows=getChannelTree().filter(c=>!isFolderItem(c));$('isc-channel-table').innerHTML=rows.map(c=>`<tr><td>${esc(c.chan||c.id)}</td><td>${esc(c.desc||'')}</td><td>${esc(c.vartype||'')}</td><td>${esc(c.address||'')}</td><td>${esc(c.r===1?'IN':'OUT')}</td></tr>`).join('')||'<tr><td colspan="5">Нет каналов</td></tr>';}
function collectBindings(root){const out={};root.querySelectorAll('[data-bind]').forEach(el=>{let v=el.type==='checkbox'?el.checked:el.value;const p=el.dataset.bind;const key=p.slice(p.indexOf('.')+1);out[key]=v;});return out;}
function collectChannelBindings(){const item=selectedItem();if(!item)return;document.querySelectorAll('#isc-properties [data-bind]').forEach(el=>{const p=el.dataset.bind.split('.').slice(1).join('.');item[p]=el.type==='checkbox'?el.checked:el.type==='number'&&el.value!==''?Number(el.value):el.value;});}
function addChannel(){collectChannelBindings();const schema=currentData.channelDefault||{};const n=getChannelTree().filter(c=>!isFolderItem(c)).length+1;const parent=selectedItem();const c={...schema,id:`ch${n}`,chan:`ch${n}`,r:1};if(parent&&isFolderItem(parent)){c.parent=parent.id;c.parentname=parent.chan||parent.id;if(parent.foldertype==='node'){for(const prop of (currentData.sharedNodeFolderFields||[]))if(parent[prop]!==undefined)c[prop]=parent[prop];}}getChannelTree().push(c);selectedKey=channelKey(c,getChannelTree().length-1);renderChannels();}
function addFolder(node=false){collectChannelBindings();const n=getChannelTree().filter(c=>c.foldertype).length+1;const parent=selectedItem();const c=node?{...(currentData.nodeFolderDefault||{foldertype:'node',unitid:1}),chan:`Node${n}`,id:`node${n}`}:{foldertype:'',chan:`Folder${n}`,txt:'',id:`folder${n}`};if(parent&&isFolderItem(parent)){c.parent=parent.id;c.parentname=parent.chan||parent.id;}getChannelTree().push(c);selectedKey=channelKey(c,getChannelTree().length-1);renderChannels();}
function deleteSelected(){collectChannelBindings();const item=selectedItem();if(item){const ids=new Set([String(item.id)]);let changed=true;while(changed){changed=false;for(const c of getChannelTree()){if((ids.has(String(c.parent||c.parentid||''))||[...ids].some(id=>getChannelTree().find(x=>String(x.id)===id)?.chan===c.parentname))&&!ids.has(String(c.id))){ids.add(String(c.id));changed=true;}}}currentData.config.channels=getChannelTree().filter(c=>!ids.has(String(c.id)));}selectedKey='';renderChannels();renderChannelTable();}
export function closeIntraConfigurator(){ const modal=$('intra-config-modal');if(!modal.classList.contains('isc-inline-host'))modal.hidden=true;currentData=null;}
export async function saveIntraConfigurator(){if(!currentData)return;collectChannelBindings();const params=collectBindings($('isc-params-host'));const channels=currentData.config.channels;const shared=currentData.sharedNodeFolderFields||[];for(const channel of channels.filter(c=>!isFolderItem(c))){const node=channels.find(n=>n.foldertype==='node'&&(String(channel.parent||channel.parentid||'')===String(n.id)||String(channel.parentname||'')===String(n.chan)));if(node)for(const prop of shared)if(node[prop]!==undefined)channel[prop]=node[prop];}const r=await apiFetchRef(`/api/plugins/${encodeURIComponent(currentId)}/config`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({params,channels})});const d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||'Не удалось сохранить конфигурацию');currentData=d;closeIntraConfigurator();await onSaved();}
export function bindIntraConfigurator(){const modal=$('intra-config-modal');if(modal.dataset.bound)return;modal.dataset.bound='1';modal.addEventListener('change',e=>{if(!e.target.matches('[data-bind]')||!currentData)return;if(e.target.dataset.bind.startsWith('params.')){currentData.config.params={...currentData.config.params,...collectBindings($('isc-params-host'))};$('isc-params-host').innerHTML=renderSchemaGrid(schemaForTab(),currentData.config.params,'params',{...currentData.config.params,locale:currentData.locale||{}});}else{collectChannelBindings();renderProperties();}});modal.addEventListener('click',e=>{const tab=e.target.closest('[data-isc-tab]');if(tab){setTab(tab.dataset.iscTab);return;}const sel=e.target.closest('[data-select]');if(sel){collectChannelBindings();selectedKey=sel.dataset.select==='root'?'':sel.dataset.select;renderChannels();return;}if(e.target.closest('[data-add-channel]'))addChannel();if(e.target.closest('[data-add-folder]'))addFolder(false);if(e.target.closest('[data-add-node]'))addFolder(true);if(e.target.closest('[data-delete-channel]'))deleteSelected();});}
