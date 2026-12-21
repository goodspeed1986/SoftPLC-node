import { appState, expandedRuntimeNodes } from './core/state.js';
import { apiFetch } from './core/api.js';
import { bindEditorEvents } from './core/events.js';
import { applyWorkspaceVisibility } from './core/workspace.js';
import { stripIecComments, splitIecSource, highlightStructuredText } from './editor/syntax.js';
import { handleEditorKeydown } from './editor/editor.js';
import { insertDeclarationIntoVarSection, insertCodeOnNextLine } from './editor/library-insert.js';
import { getDefaultValue, parseDeclBuffer } from './editor/declarations.js';
import { getRuntimeName } from './online/watch-table.js';
import { collectRuntimeDescendants, buildRuntimeVariableTree } from './online/variable-tree.js';
import { createForceActions } from './online/force.js';
import { updateRuntimeControls } from './online/telemetry.js';
import { renderTaskControls as renderTaskControlsModule } from './tasks/tasks.js';
import { renderPluginChannels as renderPluginChannelsModule } from './plugins/plugins.js';
import { renderIoMappings as renderIoMappingsModule } from './plugins/io-mapping.js';
import { openIntraConfigurator, closeIntraConfigurator, saveIntraConfigurator, bindIntraConfigurator } from './plugins/intrascada-configurator.js';
import { createTreeNodeMarkup } from './tree/tree.js';
import { placeTreeContextMenu } from './tree/context-menu.js';
import { isValidIpv4 } from './controller/controller.js';
import { startWebSocket } from './online/websocket.js';


'use strict';
let activeProject='',projects=[],files=[],currentFile=null,wsTransport=null,activeSubscriptionKey='',structure={programs:[],functionBlocks:[],functions:[],globalVariables:[],dataTypes:[],tasks:[],taskBindings:[]},liveVariables=[],editorMode='offline',sourceParts={},projectDirty=false,controllerConfig={ip:''};

function markProjectDirty(){projectDirty=true;appState.projectDirty=true}
function toggleRuntimeExpansion(event,summary){event.stopPropagation();const details=summary.closest('details');if(!details)return;const key=details.dataset.expandKey;if(!key)return;if(details.open)expandedRuntimeNodes.delete(key);else expandedRuntimeNodes.add(key)}
let ioMappingData={mappings:[],channels:[],variables:[],status:[]};let taskConfigData={tasks:[],bindings:[],programs:[]};let selectedTaskName='';
const $=id=>document.getElementById(id);const ioEsc=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function logMsg(s,color='#91a0b8'){$('console').style.color=color;$('console').textContent=s}
function renderTaskControls(){return renderTaskControlsModule({structure,$,ioEsc})}
function renderPluginChannels(){return renderPluginChannelsModule({ioMappingData,$,ioEsc})}
function renderIoMappings(){return renderIoMappingsModule({ioMappingData,$,ioEsc})}
const {forceVar,writeVar}=createForceActions({apiFetch});

function showTreeNotice(s){logMsg(s)}
function switchRightTab(name,btn){document.querySelectorAll('.tab-page').forEach(x=>x.classList.remove('active'));document.querySelectorAll('.right-tabs .tab-btn').forEach(x=>x.classList.remove('active'));$('tab-'+name).classList.add('active');btn.classList.add('active')}
function getSourceParts(){let f=files.find(x=>x.name===currentFile);if(!f)return {header:'',declarations:'',body:'',footer:''};if(!sourceParts[currentFile])sourceParts[currentFile]=splitIecSource(f.content||'');return sourceParts[currentFile]}
function composeIecSource(){const f=files.find(x=>x.name===currentFile);if(f&&getPouIdentity(f).kind==='STRUCT')return $('declaration-editor').value.trim()+'\n';let p=getSourceParts(),body=$('editor').value.trim(),declarations=$('declaration-editor').value.trim();return [p.header,declarations,body,p.footer].filter(x=>x&&x.trim()).join('\n\n')+'\n'}
function setEditorMode(mode){let online=mode==='online';if(online&&projectDirty){alert('Проект был изменён после последней компиляции. Для перехода в ONLINE необходимо выполнить компиляцию и онлайн-загрузку. Нажмите «Компилировать и загрузить», дождитесь успешного завершения, затем переключитесь в ONLINE.');return}editorMode=mode;let pane=document.querySelector('.declarations');$('mode-offline').classList.toggle('active',!online);$('mode-online').classList.toggle('active',online);$('btn-online')?.classList.toggle('active',online);pane.classList.toggle('online',online);if(online)renderDeclarations();syncVariableSubscription()}
function parseDeclarations(){let f=files.find(x=>x.name===currentFile);if(!f)return [];let src=stripIecComments(f.content||'');let lines=src.split(/\r?\n/),out=[],block=null,buffer='';for(let line of lines){let trimmed=line.trim();if(!block){let m=trimmed.match(/^(VAR(?:_[A-Z]+)*(?:\s+(?:CONSTANT|RETAIN|NON_RETAIN))*)\b/i);if(m){block=m[1].toUpperCase();buffer=trimmed.slice(m[0].length);if(buffer.trim())buffer+='\n'}continue}if(/^END_VAR\b/i.test(trimmed)){buffer+='\n';parseDeclBuffer(buffer,block,out);buffer='';block=null;continue}buffer+=line+'\n'}if(block&&buffer.trim())parseDeclBuffer(buffer,block,out);return out}
function activeScope(){let f=files.find(x=>x.name===currentFile);if(!f)return '';let m=(f.content||'').match(/\b(?:PROGRAM|FUNCTION_BLOCK|FUNCTION)\s+([A-Za-z_]\w*)/i);return m?m[1]:f.name.replace(/\.[^.]+$/,'')}
function getPouIdentity(file){const src=stripIecComments(file?.content||'');const m=src.match(/^\s*(PROGRAM|FUNCTION_BLOCK|FUNCTION)\s+([A-Za-z_]\w*)/im);if(!m){const type=src.match(/^\s*TYPE\s+([A-Za-z_]\w*)\s*:\s*STRUCT/im);return type?{keyword:'TYPE',name:type[1],kind:'STRUCT'}:{keyword:'',name:file?.name?.replace(/\.[^.]+$/,'')||'',kind:'GVL'}};const keyword=m[1].toUpperCase();return {keyword,name:m[2],kind:keyword==='PROGRAM'?'Program':keyword==='FUNCTION_BLOCK'?'FB':'Function'}}
function syncVariableSubscription(){
  if(!wsTransport)return;
  const file=files.find(x=>x.name===currentFile);
  if(editorMode!=='online'||currentWorkspaceKind!=='editor'||!file){
    if(activeSubscriptionKey){wsTransport.send({type:'unsubscribe'});activeSubscriptionKey='';}
    liveVariables=[];renderDeclarations();renderWatchTable();return;
  }
  const identity=getPouIdentity(file);
  if(!identity.keyword||identity.kind==='STRUCT'){if(activeSubscriptionKey){wsTransport.send({type:'unsubscribe'});activeSubscriptionKey='';}liveVariables=[];renderDeclarations();renderWatchTable();return;}
  const declarations=parseDeclarations();
  const variableNames=declarations.map(x=>String(x.name||'').trim()).filter(Boolean);
  const knownTypes=new Set([...(structure.functionBlocks||[]),...(structure.dataTypes||[])].map(x=>String(x.name||'').toLowerCase()));
  const instancePaths=declarations.filter(x=>knownTypes.has(String(x.type||'').toLowerCase())||/^(TON|TOF|TP|CTU|CTD|CTUD|R_TRIG|F_TRIG|SR|RS)$/i.test(String(x.type||''))).map(x=>String(x.name||'').trim()).filter(Boolean);
  const payload={type:'subscribe',pouName:identity.name,variableNames,instancePaths};
  const key=JSON.stringify(payload);
  if(key!==activeSubscriptionKey){activeSubscriptionKey=key;wsTransport.send(payload);}
}

function renderDeclarationLineNumbers(){const editor=$('declaration-editor'),gutter=$('decl-line-numbers');if(!editor||!gutter)return;const count=Math.max(1,editor.value.split('\n').length);gutter.textContent=Array.from({length:count},(_,i)=>i+1).join('\n');gutter.scrollTop=editor.scrollTop;}
function renderCodeLineNumbers(){const editor=$('editor'),gutter=$('editor-line-numbers');if(!editor||!gutter)return;const count=Math.max(1,editor.value.split('\n').length);gutter.textContent=Array.from({length:count},(_,i)=>i+1).join('\n');gutter.scrollTop=editor.scrollTop;}
function getTimerRuntimeFields(declaration,scope){const name=String(declaration.name||'').toLowerCase(),scopePrefix=String(scope||'').toLowerCase()+'.';return liveVariables.filter(x=>{const full=getRuntimeName(x).toLowerCase(),leaf=full.split('.').pop();return leaf.startsWith(name+'_')&&(full===leaf||full.startsWith(scopePrefix)||full.endsWith('.'+leaf))})}
function findDeclarationRuntimeValue(declaration, scope){
  const name=String(declaration.name||'').toLowerCase(),scopeName=String(scope||'').toLowerCase();
  const exact=liveVariables.filter(v=>{
    const full=getRuntimeName(v).toLowerCase();
    const short=String(v.name||'').toLowerCase();
    return short===name || full.endsWith('.'+name) || (scopeName&&full.endsWith('.'+scopeName+'.'+name));
  });
  return exact.find(v=>getRuntimeName(v).toLowerCase().endsWith('.'+scopeName+'.'+name))||exact.find(v=>String(v.name||'').toLowerCase()===name)||exact[0]||null;
}
function runtimeValueText(value){
  if(value===undefined||value===null)return '—';
  if(typeof value==='boolean')return value?'TRUE':'FALSE';
  if(typeof value==='object')return JSON.stringify(value);
  return String(value);
}
function renderRuntimeTreeNode(node, rootKey, pathParts=[]){
  const children=[...node.children.values()];
  const path=[...pathParts,node.name].filter(Boolean);
  const key=rootKey+(path.length?'.'+path.join('.'):''),v=node.variable;
  const type=v?.iecType||'STRUCT';
  if(children.length){
    const open=expandedRuntimeNodes.has(key)?' open':'';
    const ownValue=v?`<span class="runtime-node-value">${ioEsc(runtimeValueText(v.value))}</span>`:'';
    return `<details class="runtime-tree-branch" data-expand-key="${ioEsc(key)}"${open}><summary onclick="toggleRuntimeExpansion(event,this)"><span class="runtime-tree-name">${ioEsc(node.name)}</span><span class="runtime-type-tag">${ioEsc(type)}</span>${ownValue}<span class="runtime-tree-caret">⌄</span></summary><div class="runtime-tree-children">${children.map(child=>renderRuntimeTreeNode(child,rootKey,path)).join('')}</div></details>`;
  }
  const action=v&&String(type).toUpperCase()!=='TIME'?`<button class="runtime-mini-action ${v.forced?'is-forced':''}" onclick='forceVar(${JSON.stringify(v.name)},${JSON.stringify(type)},${JSON.stringify(v.value)},${!!v.forced})'>${v.forced?'UNFORCE':'FORCE'}</button>`:'';
  return `<div class="runtime-tree-leaf"><span class="runtime-tree-name">${ioEsc(node.name)}</span><span class="runtime-type-tag">${ioEsc(type)}</span><span class="runtime-node-value">${ioEsc(runtimeValueText(v?.value))}</span>${v?.isRetain?'<span class="runtime-flag">RETAIN</span>':''}${v?.forced?'<span class="runtime-flag forced">FORCED</span>':''}${action}</div>`;
}
function renderRuntimeChildren(entries, rootKey){
  if(!entries.length)return '<div class="runtime-empty">Runtime не передал внутренние поля этого экземпляра. Проверьте экспорт полей в VARIABLES.csv.</div>';
  const tree=buildRuntimeVariableTree(entries);
  return `<div class="runtime-tree">${[...tree.children.values()].map(node=>renderRuntimeTreeNode(node,rootKey,[])).join('')}</div>`;
}
function renderDeclarations(){
  const decl=parseDeclarations(),body=$('declaration-body'),scope=activeScope(),rows=[],seen=new Set();
  for(const d of decl){
    const v=findDeclarationRuntimeValue(d,scope);
    const descendants=collectRuntimeDescendants(liveVariables,scope,d.name);
    for(const entry of descendants)seen.add(getRuntimeName(entry.variable).toLowerCase());
    if(v)seen.add(getRuntimeName(v).toLowerCase());
    rows.push(makeDeclarationRow(d,v,descendants));
  }
  for(const v of liveVariables){
    const path=getRuntimeName(v),lower=path.toLowerCase();
    if(seen.has(lower))continue;
    const belongs=!scope||lower.includes('.'+scope.toLowerCase()+'.')||lower.startsWith(scope.toLowerCase()+'.')||(!path.includes('.')&&decl.length===0);
    if(!belongs)continue;
    rows.push(makeDeclarationRow({name:v.rawName||v.name,type:v.iecType||'?',address:'—',init:'',block:v.varClass||'RUNTIME'},v,[]));
    seen.add(lower);
  }
  $('decl-count').textContent=`${rows.length} variables · ${decl.length} declarations · Runtime`;
  body.innerHTML=rows.length?rows.join(''):'<tr><td colspan="6" class="runtime-empty-cell">Нет объявленных переменных или Runtime пока не передал телеметрию.</td></tr>';
}
function makeDeclarationRow(d,v,descendants=[]){
  const type=(v&&v.iecType)||d.type||'?',value=v?v.value:(d.init||getDefaultValue(type));
  const isBool=String(type).toUpperCase()==='BOOL';
  const isComplex=descendants.length>0||/\b(TON|TOF|TP|CTU|CTD|CTUD|R_TRIG|F_TRIG|SR|RS|STRUCT|ARRAY)\b/i.test(type)||(structure.dataTypes||[]).some(x=>String(x.name||'').toLowerCase()===String(type).toLowerCase());
  let val=isBool?`<span class="runtime-bool ${String(value)==='true'||String(value).toUpperCase()==='TRUE'?'true':'false'}">${String(value)==='true'||String(value).toUpperCase()==='TRUE'?'TRUE':'FALSE'}</span>`:`<span class="runtime-value-chip">${ioEsc(isComplex&&!v?(descendants.length?`{ ${descendants.length} fields }`:'{ instance }'):runtimeValueText(value))}</span>`;
  if(isComplex){
    const key=(v?getRuntimeName(v):`${activeScope()}.${d.name}`)||d.name;
    const open=expandedRuntimeNodes.has(key)?' open':'';
    val+=`<details class="runtime-root-details" data-expand-key="${ioEsc(key)}"${open}><summary onclick="toggleRuntimeExpansion(event,this)"><span class="runtime-expand-icon">⌄</span> Inspect instance <span class="runtime-child-count">${descendants.length} fields</span></summary>${renderRuntimeChildren(descendants,key)}</details>`;
  }
  const retain=v?.isRetain?'<span class="runtime-flag">RETAIN</span>':'';
  const ctl=v&&String(type).toUpperCase()!=='TIME'?`<div class="runtime-actions"><button class="runtime-mini-action ${v.forced?'is-forced':''}" onclick='forceVar(${JSON.stringify(v.name)},${JSON.stringify(type)},${JSON.stringify(v.value)},${!!v.forced})'>${v.forced?'UNFORCE':'FORCE'}</button><button class="runtime-mini-action" onclick='writeVar(${JSON.stringify(v.name)},${JSON.stringify(type)},${JSON.stringify(v.value)})'>WRITE</button></div>`:'—';
  return `<tr class="runtime-var-row"><td><span class="runtime-var-name">${ioEsc(d.name)}</span>${retain}</td><td><span class="runtime-class-tag">${ioEsc(String(d.block||'').replace('VAR_',''))}</span></td><td><span class="runtime-type-tag">${ioEsc(type)}</span></td><td class="runtime-address">${ioEsc(d.address||'—')}</td><td class="runtime-current-value">${val}</td><td>${ctl}</td></tr>`;
}
function syncDeclarationScroll(){let e=$('declaration-editor'),p=$('decl-highlight'),g=$('decl-line-numbers');p.scrollTop=e.scrollTop;p.scrollLeft=e.scrollLeft;if(g)g.scrollTop=e.scrollTop}
function syncEditorScroll(){let e=$('editor'),p=$('editor-highlight'),g=$('editor-line-numbers');p.scrollTop=e.scrollTop;p.scrollLeft=e.scrollLeft;if(g)g.scrollTop=e.scrollTop}
let selectedTreeNode='project',currentWorkspaceKind='editor';
let pluginManagerItems=[];
const expandedTreeNodes=new Set(['cat:prg']);
// Explorer folders are virtual project metadata: source files remain in src/ and
// compilation order / IEC include paths are not affected by visual grouping.
const treeFolderState={folders:{},assignments:{}};
function treeFolderStorageKey(){return `softplc-tree-folders:${activeProject||'default'}`}
async function loadTreeFolderState(){try{const r=await apiFetch('/api/project/tree-layout'),d=await r.json(),x=d.layout||{};treeFolderState.folders=x.folders||{};treeFolderState.assignments=x.assignments||{}}catch(_){treeFolderState.folders={};treeFolderState.assignments={}}}
async function saveTreeFolderState(){const r=await apiFetch('/api/project/tree-layout',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(treeFolderState)});const d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||'Не удалось сохранить структуру дерева');treeFolderState.folders=d.layout.folders||{};treeFolderState.assignments=d.layout.assignments||{}}
const TREE_CATEGORIES=[
  {id:'prg',label:'PRG',icon:'▤',title:'Programs'},
  {id:'fb',label:'FB',icon:'▣',title:'Function Blocks'},
  {id:'functions',label:'Functions',icon:'ƒ',title:'Functions'},
  {id:'tasks',label:'Tasks',icon:'◷',title:'Tasks'},
  {id:'plugins',label:'Plugins',icon:'↔',title:'Plugins'},
  {id:'library',label:'Library',icon:'▧',title:'Libraries'},
  {id:'types',label:'Типы данных',icon:'◇',title:'Пользовательские структурированные типы'},
  {id:'gvl',label:'GVL',icon:'▦',title:'Global Variables'}
];
function treeNode(id,label,icon,depth=0,active=false,meta='',opts={}){
  const expandable=!!opts.expandable,expanded=!!opts.expanded;
  return `<div class="tree-node ${active?'active':''} ${opts.extraClass||''}" data-node-id="${ioEsc(id)}" ${opts.draggable?'draggable="true"':''} style="--tree-depth:${depth}" onclick="selectTreeNode(${ioEsc(JSON.stringify(id))})" oncontextmenu="openTreeMenu(event,${ioEsc(JSON.stringify(id))})"><span class="tree-caret ${expandable?'is-expandable':''}">${expandable?(expanded?'▾':'▸'):''}</span><span class="tree-icon">${icon}</span><span class="tree-label">${ioEsc(label)}</span>${meta?`<span class="tree-count">${ioEsc(meta)}</span>`:''}</div>`;
}
function categoryObjects(category){
  if(category==='tasks')return (structure.tasks||[]).map(x=>({name:x.name,id:'task:'+x.name,icon:'◷',kind:'task'}));
  if(category==='plugins')return pluginManagerItems.filter(p=>p.apiType==='intrascada').map(p=>({name:p.id,id:'plugin:'+p.id,icon:'↔',kind:'plugin',meta:p.state||'stopped'}));
  if(category==='types')return (structure.dataTypes||[]).map(x=>({name:x.name,id:'type:'+x.name,icon:'◇',kind:'type',file:x.file}));
  if(category==='gvl')return (structure.globalVariables&&structure.globalVariables.length?structure.globalVariables:files.filter(f=>/\.gvl$/i.test(f.name)||/^GVL_.+\.st$/i.test(f.name)).map(f=>({name:f.name.replace(/\.(gvl|st)$/i,''),file:f.name}))).map(o=>({name:o.name||o.gvlName||o.file,id:'file:'+(o.file||o.fileName||o.name),icon:'▦',kind:'file'}));
  const source=category==='fb'?structure.functionBlocks:category==='functions'?structure.functions:structure.programs;
  return (source||[]).map(o=>{const name=o.name||o.file,file=o.file||o.fileName||name;return {name,id:`pou:${category}:${name}`,icon:category==='fb'?'▣':category==='functions'?'ƒ':'▤',kind:'pou',file}});
}
function renderTreeObjects(category,items,depth){
  const folders=treeFolderState.folders[category]||[],assign=treeFolderState.assignments[category]||{};
  let html='';
  const renderItem=item=>treeNode(item.id,item.name,item.icon,depth,selectedTreeNode===item.id,'',{draggable:true,extraClass:'tree-draggable-item'});
  for(const folder of folders){
    const fid=`folder:${category}:${folder}`,expanded=expandedTreeNodes.has(fid);
    const children=items.filter(x=>assign[x.id]===folder);
    html+=treeNode(fid,folder,'▰',depth,selectedTreeNode===fid,String(children.length),{expandable:true,expanded,extraClass:'tree-folder-node'});
    if(expanded){html+='<div class="tree-children tree-folder-children">';if(children.length)html+=children.map(renderItem).join('');else html+='<div class="tree-empty">Папка пуста</div>';html+='</div>'}
  }
  const loose=items.filter(x=>!assign[x.id]||!folders.includes(assign[x.id]));
  if(loose.length)html+=loose.map(renderItem).join('');
  else if(!items.length&&!folders.length)html+='<div class="tree-empty">Нет объектов</div>';
  return html;
}
function renderTree(){
  const scrollHost=$('project-tree')?.closest('.tree-scroll'),savedScrollTop=scrollHost?.scrollTop||0;
  const project=activeProject||'Project',controllerLabel=controllerConfig.ip||location.hostname||'localhost';
  const open=id=>expandedTreeNodes.has(id);
  let html=`<div class="tree-root">${treeNode('project',project,'▰',0,selectedTreeNode==='project')}</div>`;
  html+=`<div class="tree-controller">${treeNode('controller',controllerLabel,'▣',0,selectedTreeNode==='controller','PLC')}</div><div class="tree-branch tree-project-branches">`;
  for(const c of TREE_CATEGORIES){
    const id='cat:'+c.id,items=categoryObjects(c.id);
    const count=c.id==='library'?'IEC':String(items.length);
    const expandable=true,expanded=open(id);
    html+=`<div class="tree-category">${treeNode(id,c.label,c.icon,0,selectedTreeNode===id,count,{expandable,expanded})}</div>`;
    if(!expanded)continue;
    if(c.id==='library'){
      html+='<div class="tree-children tree-library-branch">';
      const subs=[['library:standard-fb','Standard FB','▣',IEC_LIBRARY_FB.map(([name,desc,call])=>({name,kind:'fb',desc,call}))],['library:standard-fn','Standard Functions','ƒ',IEC_LIBRARY_FN.map(name=>({name,kind:'fn'}))],['library:user','User FB','▧',(userLibraryItems||[]).map(x=>({name:x.name,kind:'user',source:x.source}))]];
      for(const [sid,label,icon,entries] of subs){const expandedSub=open(sid);html+=treeNode(sid,label,icon,1,selectedTreeNode===sid,String(entries.length),{expandable:true,expanded:expandedSub});if(!expandedSub)continue;html+='<div class="tree-children tree-library-items">';if(entries.length)for(const item of entries)html+=`<div class="tree-node library-tree-entry" style="--tree-depth:2" draggable="true" data-library-kind="${item.kind}" data-library-name="${ioEsc(item.name)}" ${item.call?`data-library-call="${ioEsc(item.call)}"`:''} ${item.source?`data-library-source="${ioEsc(item.source)}"`:''} title="Перетащите на редактор ST"><span class="tree-caret"></span><span class="tree-icon">${item.kind==='fn'?'ƒ':'▣'}</span><span class="tree-label">${ioEsc(item.name)}</span><span class="tree-hint">${item.kind==='fn'?'FN':'FB'}</span></div>`;else if(sid==='library:user')html+='<div class="tree-empty">Пользовательская библиотека пуста</div>';if(sid==='library:user')html+='<button class="tree-inline-action" onclick="createUserLibraryFb()">＋ Создать FB</button>';html+='</div>'}
      html+='</div>';
    }else{
      html+='<div class="tree-children tree-category-children">';
      const objects=categoryObjects(c.id);
      html+=renderTreeObjects(c.id,objects,1);
      if(c.id==='prg'||c.id==='fb'||c.id==='functions'||c.id==='gvl')html+=`<button class="tree-inline-action" onclick="createTreeObject('${c.id==='prg'?'PROGRAM':c.id==='fb'?'FUNCTION_BLOCK':c.id==='functions'?'FUNCTION':'GVL'}')">＋ Создать ${c.label}</button>`;
      if(c.id==='types')html+=`<button class="tree-inline-action" onclick="createStructuredType()">＋ Создать STRUCT</button>`;
      if(c.id==='tasks')html+=`<button class="tree-inline-action" onclick="createTreeTask()">＋ Создать TASK</button>`;
      html+='</div>';
    }
  }
  html+='</div>';$('project-tree').innerHTML=html;if(scrollHost)scrollHost.scrollTop=savedScrollTop;
  const projectLabel=$('tree-project-label');if(projectLabel)projectLabel.textContent=project;
}
async function createTreeFolder(category){if(!TREE_CATEGORIES.some(x=>x.id===category&&x.id!=='library'))return;const name=prompt('Имя папки:');if(!name)return;const safe=name.trim();if(!safe||/[\\/:*?"<>|]/.test(safe))return alert('Недопустимое имя папки');const list=treeFolderState.folders[category]||(treeFolderState.folders[category]=[]);if(list.some(x=>x.toLowerCase()===safe.toLowerCase()))return alert('Папка с таким именем уже существует');list.push(safe);expandedTreeNodes.add('cat:'+category);expandedTreeNodes.add(`folder:${category}:${safe}`);try{await saveTreeFolderState();renderTree()}catch(e){alert(e.message)}}
async function moveTreeItemToFolder(category,itemId){const folders=treeFolderState.folders[category]||[];if(!folders.length)return alert('Сначала создайте папку в этой категории');const choice=prompt('Введите имя папки для перемещения (пусто — убрать из папки):',folders[0]);if(choice===null)return;const name=choice.trim();if(name&&!folders.includes(name))return alert('Папка не найдена');const a=treeFolderState.assignments[category]||(treeFolderState.assignments[category]={});if(name)a[itemId]=name;else delete a[itemId];try{await saveTreeFolderState();renderTree()}catch(e){alert(e.message)}}
async function deleteTreeFolder(category,name){if(!confirm(`Удалить папку «${name}»? Объекты останутся в категории.`))return;treeFolderState.folders[category]=(treeFolderState.folders[category]||[]).filter(x=>x!==name);const a=treeFolderState.assignments[category]||{};for(const [id,folder] of Object.entries(a))if(folder===name)delete a[id];expandedTreeNodes.delete(`folder:${category}:${name}`);try{await saveTreeFolderState();renderTree()}catch(e){alert(e.message)}}
function findPou(type,name){
  const key=String(name||'').toLowerCase();
  const normalized=String(type||'').toLowerCase();
  const list=normalized==='fb'||normalized==='function_block'||normalized==='functionblock'
    ? structure.functionBlocks
    : normalized==='functions'||normalized==='function'
      ? structure.functions
      : structure.programs;
  return (list||[]).find(x=>String(x.name||'').toLowerCase()===key);
}
function resolvePouFile(type,name){
  const obj=findPou(type,name);
  const fromStructure=obj&&(obj.file||obj.fileName);
  if(fromStructure&&files.some(f=>f.name===fromStructure))return fromStructure;
  const keyword=String(type||'').toLowerCase()==='fb'?'FUNCTION_BLOCK':String(type||'').toLowerCase()==='functions'?'FUNCTION':'PROGRAM';
  const escaped=String(name||'').replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const re=new RegExp('\\b'+keyword+'\\s+'+escaped+'\\b','i');
  const match=files.find(f=>re.test(stripIecComments(f.content||'')));
  return match?.name||null;
}
function selectPou(type,name){
  const file=resolvePouFile(type,name);
  if(!file){logMsg(`Не удалось определить исходный файл ${name} (${type}). Проверьте структуру проекта и /api/files.`,'#ff6b78');return}
  selectFile(file);
  selectedTreeNode=`pou:${type}:${name}`;
  renderTree();
}

// Multi-document tabs: one tab per opened POU/GVL/task/plugin/configuration node.
const openWorkspaceTabs = [];
let activeWorkspaceTabId = null;
function workspaceTabTitle(id) {
  if (id.startsWith('file:')) return id.slice(5).replace(/\.[^.]+$/,'');
  if (id.startsWith('pou:')) return id.split(':').slice(2).join(':');
  if (id.startsWith('task:')) return `Task ${id.slice(5)}`;
  if (id.startsWith('plugin:')) return `Plugin ${id.slice(7)}`;
  if (id.startsWith('cat:')) {
    const labels={prg:'PROGRAM',fb:'FUNCTION_BLOCK',functions:'FUNCTION',gvl:'GVL',tasks:'Tasks',plugins:'Plugins',library:'Library'};
    return labels[id.slice(4)]||id.slice(4);
  }
  if (id==='controller') return 'Controller';
  if (id==='project') return activeProject||'Project';
  if (id==='library:iec') return 'IEC Library';
  return id;
}
function renderWorkspaceTabs() {
  const host=$('workspace-tabs'); if(!host)return;
  if(!openWorkspaceTabs.length){host.innerHTML='<div class="workspace-tabs-empty">Открой объект в дереве проекта</div>';return;}
  host.innerHTML=openWorkspaceTabs.map(t=>`<button class="workspace-tab ${t.id===activeWorkspaceTabId?'active':''}" role="tab" aria-selected="${t.id===activeWorkspaceTabId}" data-workspace-tab="${ioEsc(t.id)}"><span class="tab-icon">${t.icon||'▤'}</span><span class="tab-label">${ioEsc(t.title)}</span><span class="tab-close" role="button" aria-label="Закрыть вкладку" data-close-tab="${ioEsc(t.id)}">×</span></button>`).join('');
}
function addWorkspaceTab(id) {
  // A POU and its backing source file are the same document tab.
  if(id.startsWith('pou:')) {
    const [,type,...parts]=id.split(':');
    const obj=findPou(type,parts.join(':'));
    const file=obj?.file||obj?.fileName;
    if(file) id='file:'+file;
  }
  if(!openWorkspaceTabs.some(t=>t.id===id)) {
    const icon=id.startsWith('task:')?'◷':id.startsWith('plugin:')?'↔':id==='controller'?'▣':id.startsWith('cat:')?'▤':'▤';
    openWorkspaceTabs.push({id,title:workspaceTabTitle(id),icon});
  }
  activeWorkspaceTabId=id;
  renderWorkspaceTabs();
}
function closeWorkspaceTab(id) {
  const index=openWorkspaceTabs.findIndex(t=>t.id===id);
  if(index<0)return;
  const wasActive=activeWorkspaceTabId===id;
  openWorkspaceTabs.splice(index,1);
  if(wasActive) {
    const next=openWorkspaceTabs[Math.min(index,openWorkspaceTabs.length-1)]||openWorkspaceTabs[openWorkspaceTabs.length-1];
    if(next){activeWorkspaceTabId=next.id;selectTreeNode(next.id);return;}
    activeWorkspaceTabId=null;
    currentFile=null; currentWorkspaceKind='project'; selectedTreeNode='project';
    showObjectWorkspace('project'); renderTree(); syncVariableSubscription();
  }
  renderWorkspaceTabs();
}
function bindWorkspaceTabEvents() {
  const host=$('workspace-tabs'); if(!host)return;
  host.addEventListener('click',event=>{
    const close=event.target.closest('[data-close-tab]');
    if(close){event.stopPropagation();closeWorkspaceTab(close.dataset.closeTab);return;}
    const tab=event.target.closest('[data-workspace-tab]');
    if(tab)selectTreeNode(tab.dataset.workspaceTab);
  });
}

function selectTreeNode(id){
  // Library categories expand in-place in the tree. Keep the active ST editor
  // visible so library entries can be dragged directly onto its code surface.
  if(id.startsWith('cat:')||id.startsWith('library:')||id.startsWith('folder:')){
    selectedTreeNode=id;hideTreeMenu();
    if(id==='cat:plugins'){
      expandedTreeNodes.add(id);currentWorkspaceKind='plugins';showObjectWorkspace('plugins');renderTree();syncVariableSubscription();return;
    }
    if(expandedTreeNodes.has(id))expandedTreeNodes.delete(id);else expandedTreeNodes.add(id);
    if(id==='library:user'&&expandedTreeNodes.has(id))loadUserLibrary().then(()=>renderTree());
    if(id.startsWith('cat:')&&id.slice(4)==='tasks'){currentWorkspaceKind='tasks';showObjectWorkspace('tasks');syncVariableSubscription();}
    if(id.startsWith('cat:')&&id.slice(4)==='types'){currentWorkspaceKind='types';showObjectWorkspace('types');syncVariableSubscription();}
    renderTree();return;
  }
  // Flush the currently visible editor before changing documents or workspaces.
  if(currentWorkspaceKind==='editor' && currentFile) saveCurrentToMemory();
  addWorkspaceTab(id);
  selectedTreeNode=id;hideTreeMenu();
  if(id.startsWith('file:')){selectFile(id.slice(5));return}
  if(id.startsWith('type:')){const type=(structure.dataTypes||[]).find(x=>x.name===id.slice(5));if(type?.file)selectFile(type.file);return}
  if(id.startsWith('pou:')){const [,type,...parts]=id.split(':');selectPou(type,parts.join(':'));return}
  if(id.startsWith('task:')){currentWorkspaceKind='task';showObjectWorkspace('task',id.slice(5));renderTree();syncVariableSubscription();return}
  if(id.startsWith('plugin:')){currentWorkspaceKind='plugin';showObjectWorkspace('plugin',id.slice(7));renderTree();syncVariableSubscription();return}
  if(id.startsWith('cat:')){let kind=id.slice(4);currentWorkspaceKind=kind;showObjectWorkspace(kind);renderTree();syncVariableSubscription();return}
  if(id==='controller'){currentWorkspaceKind='controller';showObjectWorkspace('controller');renderTree();syncVariableSubscription();return}
  currentWorkspaceKind='project';showObjectWorkspace('project');renderTree();
}
function hideTreeMenu(){let m=$('tree-context-menu');if(m)m.hidden=true}
function openTreeMenu(event,nodeId){
  event.preventDefault();event.stopPropagation();selectedTreeNode=nodeId;renderTree();
  const menu=$('tree-context-menu'),items=[];
  const addPou=(type,label)=>items.push(['＋ Создать '+label,()=>createTreeObject(type)]);
  const category=nodeId.startsWith('cat:')?nodeId.slice(4):'';
  if(category&&category!=='library')items.push(['＋ Создать папку',()=>createTreeFolder(category)]);
  if(nodeId.startsWith('folder:')){const [,folderCategory,...folderParts]=nodeId.split(':');const folderName=folderParts.join(':');items.push(['Удалить папку',()=>deleteTreeFolder(folderCategory,folderName)]);}
  if(nodeId.startsWith('pou:')||nodeId.startsWith('file:')||nodeId.startsWith('type:')||nodeId.startsWith('task:')||nodeId.startsWith('plugin:')){const itemCategory=nodeId.startsWith('pou:')?nodeId.split(':')[1]:nodeId.startsWith('type:')?'types':nodeId.startsWith('task:')?'tasks':nodeId.startsWith('plugin:')?'plugins':'gvl';items.push(['Переместить в папку…',()=>moveTreeItemToFolder(itemCategory,nodeId)]);}
  if(nodeId==='project'||nodeId==='controller'){
    addPou('PROGRAM','PROGRAM');addPou('FUNCTION_BLOCK','FUNCTION_BLOCK');addPou('FUNCTION','FUNCTION');items.push(['＋ Создать GVL',()=>createTreeObject('GVL')],['＋ Создать STRUCT',()=>createStructuredType()]);
    items.push(['Настроить Tasks',()=>selectTreeNode('cat:tasks')],['Настроить Plugins / I/O',()=>selectTreeNode('cat:plugins')]);
  }else if(category==='prg')addPou('PROGRAM','PROGRAM');
  else if(category==='fb')addPou('FUNCTION_BLOCK','FUNCTION_BLOCK');
  else if(category==='functions')addPou('FUNCTION','FUNCTION');
  else if(category==='gvl')items.push(['＋ Создать GVL',()=>createTreeObject('GVL')]);
  else if(category==='types')items.push(['＋ Создать STRUCT',()=>createStructuredType()]);
  else if(category==='tasks'){items.push(['＋ Создать TASK',()=>createTreeTask()]);items.push(['Настроить задачи',()=>selectTreeNode('cat:tasks')]);}
  else if(category==='plugins')items.push(['Настроить каналы и I/O Mapping',()=>selectTreeNode('cat:plugins')]);
  else if(category==='library')items.push(['Открыть библиотеку IEC',()=>selectTreeNode('library:iec')]);
  else if(nodeId.startsWith('pou:')){
    const [,type,...parts]=nodeId.split(':'),name=parts.join(':');
    items.push(['Открыть',()=>selectTreeNode(nodeId)]);
    const obj=findPou(type,name);if(obj?.file)items.push(['Удалить объект',()=>{currentFile=obj.file;deleteCurrentFile()}]);
  }  else if(nodeId.startsWith('file:')){
    const fileName=nodeId.slice(5),file=files.find(f=>f.name===fileName),content=file?.content||'';
    if(/\bPROGRAM\b/i.test(content))addPou('PROGRAM','PROGRAM');
    else if(/\bFUNCTION_BLOCK\b/i.test(content))addPou('FUNCTION_BLOCK','FUNCTION_BLOCK');
    else if(/\bFUNCTION\s+/i.test(content))addPou('FUNCTION','FUNCTION');
    else if(isGvlFile(fileName))items.push(['＋ Создать GVL',()=>createTreeObject('GVL')]);
    items.push(['Открыть',()=>selectTreeNode(nodeId)],['Удалить объект',()=>{currentFile=fileName;deleteCurrentFile()}]);
  }else if(nodeId.startsWith('type:')){const item=(structure.dataTypes||[]).find(x=>x.name===nodeId.slice(5));if(item?.file)items.push(['Открыть тип',()=>selectFile(item.file)],['Удалить тип',()=>{currentFile=item.file;deleteCurrentFile()}]);}
  else if(nodeId.startsWith('task:'))items.push(['Настроить Task',()=>selectTreeNode(nodeId)]);
  else if(nodeId.startsWith('plugin:'))items.push(['Настроить Plugin',()=>selectTreeNode(nodeId)]);
  if(!items.length)items.push(['Открыть',()=>selectTreeNode(nodeId)]);
  menu.innerHTML=items.map((x,i)=>`<button onclick="runTreeMenuAction(${i})">${ioEsc(x[0])}</button>`).join('')+(nodeId==='project'?'<div class="menu-sep"></div><button onclick="exportProjectZip();hideTreeMenu()">Экспорт проекта ZIP</button>':'');
  window._treeMenuActions=items.map(x=>x[1]);menu.hidden=false;
  placeTreeContextMenu(menu,event);
}

function runTreeMenuAction(i){let fn=window._treeMenuActions?.[i];hideTreeMenu();if(fn)fn()}
document.addEventListener('click',e=>{if(!e.target.closest('#tree-context-menu'))hideTreeMenu()});
async function createTreeTask(){
  let name=prompt('Имя новой TASK:','Task_'+(((structure.tasks||[]).length)+1));
  if(name===null)return;
  name=String(name).trim();
  if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)){
    alert('Имя TASK должно начинаться с латинской буквы или _ и содержать только буквы, цифры и _.');
    return;
  }
  saveCurrentToMemory();
  try{
    // Always use the latest server-side configuration to avoid dropping
    // bindings added by another UI action or session.
    const getResponse=await apiFetch('/api/tasks');
    const current=await getResponse.json();
    if(!getResponse.ok||!current.ok)throw new Error(current.error||'Не удалось загрузить список TASK');
    const tasks=Array.isArray(current.tasks)?current.tasks:[];
    if(tasks.some(t=>String(t.name).toLowerCase()===name.toLowerCase())){
      alert(`TASK "${name}" уже существует.`);
      return;
    }
    const bindings=Array.isArray(current.bindings)?current.bindings:[];
    const newTask={name,interval:'T#20ms',priority:1,type:'Cycle',watchdogEnabled:false,watchdogTime:'T#100ms',watchdogSensitivity:1};
    const saveResponse=await apiFetch('/api/tasks',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({tasks:[...tasks,newTask],bindings,replaceTasks:true})
    });
    const saved=await saveResponse.json();
    if(!saveResponse.ok||!saved.ok)throw new Error(saved.error||'Не удалось создать TASK');
    taskConfigData={
      tasks:saved.tasks||[...tasks,newTask],
      bindings:saved.bindings||bindings,
      programs:current.programs||[]
    };
    structure=saved.structure||structure;
    selectedTaskName=name;
    markProjectDirty();
    expandedTreeNodes.add('cat:tasks');
    selectedTreeNode='task:'+name;
    currentWorkspaceKind='task';
    renderTree();
    showObjectWorkspace('task',name);
    renderTree();
    logMsg(`Создана TASK ${name}. Существующие привязки PROGRAM сохранены. Требуется компиляция и загрузка проекта.`,'#42d392');
  }catch(e){
    alert(e.message||'Ошибка создания TASK');
  }
}

async function createStructuredType(){
  const name=prompt('Имя пользовательского STRUCT-типа:','T_MyStructure');
  if(name===null)return;
  const declarations=prompt('Поля структуры (каждое объявление завершается ;). Можно использовать стандартные и ранее созданные типы IEC:', 'Enabled : BOOL := FALSE;\nValue : REAL := 0.0;');
  if(declarations===null)return;
  saveCurrentToMemory();
  try{
    const r=await apiFetch('/api/type/create',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:name.trim(),declarations})});
    const d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||'Не удалось создать STRUCT');
    markProjectDirty();await loadFiles();
    if(d.fileName){currentFile=d.fileName;selectedTreeNode='type:'+d.typeName;currentWorkspaceKind='editor';selectFile(d.fileName);}
    logMsg(`Создан пользовательский тип ${d.typeName}. Для использования требуется компиляция и онлайн-загрузка.`,'#42d392');
  }catch(e){alert(e.message)}
}

async function createTreeObject(type){
  const labels={PROGRAM:'PROGRAM',FUNCTION_BLOCK:'FUNCTION_BLOCK',FUNCTION:'FUNCTION',GVL:'GVL'};
  if(!labels[type])return;
  let name=prompt(`Имя нового ${labels[type]}:`);if(!name)return;name=name.trim();
  if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name))return alert('Имя должно начинаться с латинской буквы или _ и содержать только буквы, цифры и _.');
  saveCurrentToMemory();
  try{
    const url=type==='GVL'?'/api/gvl/create':'/api/pou/create';
    const body=type==='GVL'?{name}:{pouType:type,pouLang:'ST',name,returnType:'REAL',bindTask:false};
    const r=await apiFetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||`HTTP ${r.status}: не удалось создать объект`);
    markProjectDirty();
    if(!d.fileName)throw Error('Сервер создал ответ без fileName. Обновите список файлов и проверьте результат.');
    currentFile=d.fileName;sourceParts[currentFile]=null;
    await loadFiles();selectedTreeNode='file:'+currentFile;currentWorkspaceKind='editor';renderTree();selectFile(currentFile);
    logMsg(`Создан ${type}: ${name}`,'#42d392');
  }catch(e){alert(e.message)}
}

function showEditorWorkspace(){applyWorkspaceVisibility('editor');currentWorkspaceKind='editor'}
function showObjectWorkspace(kind,name=''){
  const inlineModal=$('intra-config-modal');if(inlineModal?.classList.contains('isc-inline-host')){inlineModal.classList.remove('isc-inline-host');document.body.appendChild(inlineModal);inlineModal.hidden=true;}
  currentWorkspaceKind=kind;applyWorkspaceVisibility('object');let w=$('object-workspace');
  const card=(title,body)=>`<div class="workspace-card"><h3>${title}</h3>${body}</div>`;
  if(kind==='project'){
    w.innerHTML=`<div class="workspace-title">${ioEsc(activeProject||'Project')}</div><div class="workspace-subtitle">Обзор проекта IEC 61131-3</div><div class="workspace-grid">${card('Объекты',`<strong>${files.length}</strong><p class="hint">Файлов исходного кода в проекте</p>`)}${card('Контроллер',`<strong>${ioEsc(controllerConfig.ip||'IP не задан')}</strong><p class="hint">Адрес целевого PLC</p>`)}${card('Runtime',`<strong id="workspace-runtime-state">—</strong><p class="hint">Состояние будет обновляться по телеметрии</p>`)}</div><div class="workspace-actions"><button class="info" onclick="createTreeObject('PROGRAM')">＋ PROGRAM</button><button onclick="createTreeObject('FUNCTION_BLOCK')">＋ FB</button><button onclick="createTreeObject('GVL')">＋ GVL</button></div>`;
  }else if(kind==='controller'){
    w.innerHTML=`<div class="workspace-title">Контроллер</div><div class="workspace-subtitle">Параметры целевого PLC и состояние Runtime</div><div class="workspace-card"><h3>Сетевой адрес контроллера</h3><div class="workspace-field"><label>IP address</label><input id="controller-ip-input" value="${ioEsc(controllerConfig.ip||'')}" placeholder="192.168.1.10"></div><button class="primary" onclick="saveControllerConfig()">Сохранить адрес</button><p class="hint">IP используется как параметр проекта. Сам WebSocket Runtime по-прежнему подключается к серверу SoftPLC.</p></div><div class="workspace-grid" style="margin-top:12px">${card('Подключение',`<strong id="workspace-connection">WebSocket</strong><p class="hint">Состояние соединения отображается в верхней панели.</p>`)}${card('Цикл PLC',`<strong id="workspace-scan">—</strong><p class="hint">Последнее время сканирования</p>`)}</div><div class="workspace-note">Сетевые драйверы и I/O операции выполняются вне нативного PLC scan thread. Runtime применяет входной снимок на границе цикла и публикует выходной снимок после сканирования.</div>`;
  }else if(kind==='task'||kind==='tasks'){
    selectedTaskName=name||selectedTaskName||(structure.tasks||[])[0]?.name||'MainTask';
    renderTaskWorkspace();
    loadTaskConfiguration(selectedTaskName);
    return;
  }else if(kind==='plugins'){
    w.innerHTML=`<div class="workspace-title">Plugins</div><div class="workspace-subtitle">Установка расширений и состояние экземпляров плагинов</div><div class="workspace-card plugin-install-card"><div class="plugin-install-row"><input id="plugin-package-file" type="file" accept=".zip,application/zip"><button class="primary" onclick="installPluginPackage()">Установить плагин</button><button onclick="refreshPluginManager()">Обновить</button></div></div><div id="plugin-manager-list" class="plugin-manager-list"><div class="hint">Загрузка списка плагинов…</div></div>`;
    refreshPluginManager();
  }else if(kind==='plugin'){
    const plugin=pluginManagerItems.find(p=>p.id===name);
    w.innerHTML=`<div class="workspace-title">${ioEsc(plugin?.name||name)}</div><div class="workspace-subtitle">Экземпляр плагина · ${ioEsc(name)}</div><div class="plugin-instance-toolbar"><span class="plugin-status-pill ${ioEsc(plugin?.state||'stopped')}">${ioEsc(plugin?.state||'stopped')}</span><span class="hint">${Number(plugin?.channels?.length||0)} каналов</span><span class="spacer"></span><button onclick="pluginAction('${ioEsc(name)}','${plugin?.enabled?'disable':'enable'}')">${plugin?.enabled?'Выключить':'Включить'}</button><button onclick="pluginAction('${ioEsc(name)}','restart')">Перезапустить</button></div><div id="plugin-config-mount" class="plugin-config-mount"><div class="hint">Загрузка конфигурации плагина…</div></div>`;
    mountPluginConfigurator(name);
    }else if(kind==='standard-fb'||kind==='standard-fn'||kind==='user'){
    renderLibraryWorkspace(kind);return;
  }else{
    let category=TREE_CATEGORIES.find(c=>c.id===kind),arr=kind==='types'?(structure.dataTypes||[]).map(x=>files.find(f=>f.name===x.file)).filter(Boolean):files.filter(f=>kind==='fb'?/\bFUNCTION_BLOCK\b/i.test(f.content||''):kind==='prg'?/\bPROGRAM\b/i.test(f.content||''):kind==='gvl'?isGvlFile(f.name):kind==='functions'?/\bFUNCTION\s+/i.test(f.content||'')&&!/\bFUNCTION_BLOCK\b/i.test(f.content||''):false);
    w.innerHTML=`<div class="workspace-title">${category?.title||kind}</div><div class="workspace-subtitle">Объекты категории ${ioEsc(category?.label||kind)}</div><div class="workspace-actions">${kind==='prg'?'<button class="info" onclick="createTreeObject(\'PROGRAM\')">＋ Создать PROGRAM</button>':kind==='fb'?'<button class="info" onclick="createTreeObject(\'FUNCTION_BLOCK\')">＋ Создать FB</button>':kind==='functions'?'<button class="info" onclick="createTreeObject(\'FUNCTION\')">＋ Создать FUNCTION</button>':kind==='gvl'?'<button class="info" onclick="createTreeObject(\'GVL\')">＋ Создать GVL</button>':kind==='types'?'<button class="info" onclick="createStructuredType()">＋ Создать STRUCT</button>':''}</div><div class="workspace-card" style="margin-top:12px"><h3>Состав</h3>${arr.map(f=>{const typeName=kind==='types'?(structure.dataTypes||[]).find(x=>x.file===f.name)?.name:null;const nodeId=typeName?'type:'+typeName:'file:'+f.name;return `<div class="tree-node" onclick="selectTreeNode(${ioEsc(JSON.stringify(nodeId))})">${ioEsc(typeName||f.name)}</div>`}).join('')||'<div class="hint">В этой категории пока нет объектов.</div>'}</div>`;
  }
  let status=$('connection-status');if(status)$('workspace-connection')&&($('workspace-connection').textContent=$('connection-label').textContent);let scan=$('rt-last-scan');if(scan&&$('workspace-scan'))$('workspace-scan').textContent=scan.textContent;
}

const IEC_LIBRARY_FB=[['TON','On-delay timer','TON(IN := FALSE, PT := T#1s);'],['TOF','Off-delay timer','TOF(IN := FALSE, PT := T#1s);'],['TP','Pulse timer','TP(IN := FALSE, PT := T#1s);'],['CTU','Up counter','CTU(CU := FALSE, R := FALSE, PV := 10);'],['CTD','Down counter','CTD(CD := FALSE, LD := FALSE, PV := 10);'],['CTUD','Up/down counter','CTUD(CU := FALSE, CD := FALSE, R := FALSE, LD := FALSE, PV := 10);'],['R_TRIG','Rising edge detector','R_TRIG(CLK := FALSE);'],['F_TRIG','Falling edge detector','F_TRIG(CLK := FALSE);'],['SR','Set-dominant bistable','SR(SET1 := FALSE, RESET := FALSE);'],['RS','Reset-dominant bistable','RS(SET := FALSE, RESET1 := FALSE);']];
const IEC_LIBRARY_FN=['ABS','SQRT','LN','LOG','EXP','SIN','COS','TAN','ASIN','ACOS','ATAN','EXPT','SEL','MAX','MIN','LIMIT','MUX','MOVE','SHL','SHR','ROL','ROR','AND','OR','XOR','NOT','LEN','LEFT','RIGHT','MID','CONCAT','INSERT','DELETE','REPLACE','FIND','INT_TO_REAL','REAL_TO_INT','DINT_TO_REAL','BOOL_TO_INT','TIME_TO_DINT'];
let libraryPending=null, userLibraryItems=[];
async function renderLibraryWorkspace(kind){const w=$('object-workspace');let html=`<div class="workspace-title">${kind==='standard-fb'?'Standard Function Blocks':kind==='standard-fn'?'Standard Functions':'User Function Blocks'}</div><div class="workspace-subtitle">Перетаскивайте элемент в ST-редактор или нажмите на него. Для вставки будет запрошено имя.</div><div class="library-toolbar">${kind==='user'?'<button class="primary" onclick="createUserLibraryFb()">＋ Создать пользовательский FB</button><button onclick="loadUserLibrary()">↻ Обновить</button>':''}</div>`;
 if(kind==='standard-fb')html+=`<div class="library-group"><h3>IEC 61131-3 · Function Blocks</h3>${IEC_LIBRARY_FB.map(([name,desc,call])=>`<div class="library-entry" draggable="true" data-library-kind="fb" data-library-name="${name}" data-library-call="${ioEsc(call)}" onclick="beginLibraryInsert(this)"><span>▣</span><b>${name}</b><span>${desc}</span><small>FB · drag</small></div>`).join('')}</div>`;
 if(kind==='standard-fn')html+=`<div class="library-group"><h3>IEC / MatIEC · Functions</h3>${IEC_LIBRARY_FN.map(name=>`<div class="library-entry" draggable="true" data-library-kind="fn" data-library-name="${name}" onclick="beginLibraryInsert(this)"><span>ƒ</span><b>${name}</b><small>FUNCTION · drag</small></div>`).join('')}<p class="hint">Наличие конкретной функции зависит от версии и состава стандартной библиотеки MatIEC, установленной в настройках.</p></div>`;
 if(kind==='user'){await loadUserLibrary();html+=userLibraryItems.map(x=>`<div class="library-entry" draggable="true" data-library-kind="user" data-library-name="${ioEsc(x.name)}" data-library-source="${ioEsc(x.source)}" onclick="beginLibraryInsert(this)"><span>▣</span><b>${ioEsc(x.name)}</b><small>USER FB</small><button onclick="event.stopPropagation();editUserLibraryFb('${ioEsc(x.name)}')">Изменить</button><button onclick="event.stopPropagation();deleteUserLibraryFb('${ioEsc(x.name)}')">Удалить</button></div>`).join('')||'<div class="hint">Пользовательская библиотека пока пуста.</div>'}
 w.innerHTML=html;}
async function loadUserLibrary(){try{const r=await apiFetch('/api/library/user'),d=await r.json();userLibraryItems=d.items||[]}catch(e){userLibraryItems=[]}}
async function createUserLibraryFb(){const name=prompt('Имя пользовательского функционального блока (без пробелов):','FB_Custom');if(!name)return;const safe=name.trim().replace(/[^A-Za-z0-9_]/g,'_');if(!/^[A-Za-z_]/.test(safe))return alert('Имя IEC должно начинаться с буквы или _');const source=`FUNCTION_BLOCK ${safe}\n    VAR_INPUT\n        Enable : BOOL;\n    END_VAR\n    VAR_OUTPUT\n        Active : BOOL;\n    END_VAR\n\n    Active := Enable;\nEND_FUNCTION_BLOCK\n`;const r=await apiFetch('/api/library/user',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:safe,source})}),d=await r.json();if(!d.ok)return alert(d.error||'Не удалось сохранить FB');await loadUserLibrary();renderTree()}
async function editUserLibraryFb(name){const item=userLibraryItems.find(x=>x.name===name);if(!item)return;const source=prompt('Исходный код '+name+' (ST):',item.source);if(source===null)return;const r=await apiFetch('/api/library/user',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,source})}),d=await r.json();if(!d.ok)return alert(d.error||'Не удалось сохранить FB');await loadUserLibrary();renderTree()}
async function deleteUserLibraryFb(name){if(!confirm(`Удалить ${name} из пользовательской библиотеки?`))return;await apiFetch('/api/library/user?name='+encodeURIComponent(name),{method:'DELETE'});await loadUserLibrary();renderTree()}
function beginLibraryInsert(el){const kind=el.dataset.libraryKind,name=el.dataset.libraryName;libraryPending={kind,name,call:el.dataset.libraryCall||'',source:el.dataset.librarySource||'',dropOffset:el.dataset.dropOffset!==undefined?Number(el.dataset.dropOffset):null};$('library-name-title').textContent=kind==='fn'?'Вставить вызов функции':'Объявить экземпляр функционального блока';$('library-element-name').value=kind==='fn'?'Result_'+name:'Inst_'+name;$('library-result-type-wrap').hidden=kind!=='fn';$('library-arguments-wrap').hidden=kind!=='fn';const args=/^(MAX|MIN)$/i.test(name)?'0.0, 0.0':/^LIMIT$/i.test(name)?'0.0, 0.0, 100.0':/^SEL$/i.test(name)?'FALSE, 0.0, 1.0':/^MUX$/i.test(name)?'0, 0.0, 1.0':/^(CONCAT|INSERT|DELETE|REPLACE|FIND|LEFT|RIGHT|MID)$/i.test(name)?"''":'0.0';$('library-arguments').value=args;$('library-element-hint').textContent=kind==='fn'?'Имя переменной результата и аргументы. В объявление добавится переменная, вызов попадёт в ST в позицию курсора.':'Имя экземпляра FB. Экземпляр будет объявлен в верхней секции объявлений, вызов вставится в ST в позицию курсора.';$('library-name-modal').hidden=false;$('library-element-name').focus()}

function closeLibraryNameDialog(){$('library-name-modal').hidden=true;libraryPending=null}
function insertDeclaration(declaration){const de=$('declaration-editor');de.value=insertDeclarationIntoVarSection(de.value,declaration);}

function insertCodeAtCursor(code,offset=null){const ed=$('editor');const at=offset===null?ed.selectionStart:offset;const result=insertCodeOnNextLine(ed.value,code,at);ed.value=result.value;ed.focus();ed.setSelectionRange(result.cursor,result.cursor);}
async function confirmLibraryInsert(){if(!libraryPending)return;const id=$('library-element-name').value.trim();if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(id))return alert('Введите корректный IEC-идентификатор');const item=libraryPending;let decl='',call='';if(item.kind==='fn'){const resultType=$('library-result-type').value,args=$('library-arguments').value.trim();decl=`${id} : ${resultType};`;call=`${id} := ${item.name}(${args});`}else{if(item.kind==='user'){const fileName=item.name+'.st';const save=await apiFetch('/api/files',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:fileName,content:item.source})});const sd=await save.json();if(!sd.ok)return alert(sd.error||'Не удалось добавить FB в проект');await loadFiles()}decl=`${id} : ${item.name};`;const args=item.call.includes('(')?item.call.slice(item.call.indexOf('(')+1,item.call.lastIndexOf(')')):'';call=`${id}(${args});`}
 if(!currentFile||currentWorkspaceKind!=='editor')return alert('Сначала откройте PRG, FB или Function в редакторе.');insertDeclaration(decl);insertCodeAtCursor(call,item.dropOffset);highlightStructuredText($('declaration-editor').value,$('decl-highlight'),'declarations');highlightStructuredText($('editor').value,$('editor-highlight'),'code');renderDeclarationLineNumbers();renderCodeLineNumbers();saveCurrentToMemory();markProjectDirty();syncDeclarationScroll();syncEditorScroll();closeLibraryNameDialog();}

function openSystemSettings(){loadSystemSettings();$('system-settings-modal').hidden=false}
function closeSystemSettings(){$('system-settings-modal').hidden=true}
async function loadSystemSettings(){const r=await apiFetch('/api/system-settings'),d=await r.json();if(!d.ok)return;const x=d.settings;const map={tcc:'tccPath',iec2c:'iec2cPath','matiec-lib':'matiecLibPath',theme:'theme','projects-root':'projectsRoot','library-root':'libraryRoot','log-level':'logLevel','log-file':'logFilePath','http-port':'httpPort','telemetry-ms':'telemetryIntervalMs','ws-watchdog':'wsWatchdogMs','backup-enabled':'backupEnabled','backup-interval':'backupIntervalMinutes','backup-retention':'backupRetention','backup-root':'backupRoot','plugin-root':'pluginRoot'};for(const [id,key] of Object.entries(map)){const el=$('setting-'+id);if(el){if(el.type==='checkbox')el.checked=!!x[key];else el.value=x[key]??''}}await runToolchainDiagnostics()}
async function runToolchainDiagnostics(){const box=$('toolchain-diagnostics');if(!box)return;try{const r=await apiFetch('/api/system-settings/diagnostics'),d=await r.json();if(!d.ok)throw Error(d.error);box.innerHTML=Object.entries(d.diagnostics).map(([k,v])=>`<div class="diagnostic-row"><b>${ioEsc(k)}</b><span class="${v.exists&&(!('executable'in v)||v.executable)?'diag-ok':'diag-bad'}">${v.exists?(v.executable===false?'Нет прав на запуск':'Доступен'):'Не найден'}</span><small>${ioEsc(v.path||'')}</small></div>`).join('')}catch(e){box.textContent='Диагностика недоступна: '+e.message}}

async function saveSystemSettings(){const val=id=>$('setting-'+id);const body={tccPath:val('tcc').value,iec2cPath:val('iec2c').value,matiecLibPath:val('matiec-lib').value,theme:val('theme').value,projectsRoot:val('projects-root').value,libraryRoot:val('library-root').value,logLevel:val('log-level').value,logFilePath:val('log-file').value,httpPort:Number(val('http-port').value),telemetryIntervalMs:Number(val('telemetry-ms').value),wsWatchdogMs:Number(val('ws-watchdog').value),backupEnabled:val('backup-enabled').checked,backupIntervalMinutes:Number(val('backup-interval').value),backupRetention:Number(val('backup-retention').value),backupRoot:val('backup-root').value,pluginRoot:val('plugin-root').value};const r=await apiFetch('/api/system-settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),d=await r.json();if(!d.ok){$('settings-status').textContent=d.error||'Ошибка сохранения';return}document.body.classList.toggle('theme-light',body.theme==='light');$('settings-status').textContent=d.restartRequired?'Сохранено. Изменение порта, каталогов проекта или плагинов требует перезапуска.':'Настройки сохранены';logMsg('Системные настройки сохранены.','#42d392');await runToolchainDiagnostics();if(!d.restartRequired)setTimeout(()=>closeSystemSettings(),900)}

async function loadTaskConfiguration(preferredName=''){
  try{
    const r=await apiFetch('/api/tasks'),d=await r.json();
    if(!r.ok||!d.ok)throw new Error(d.error||'Не удалось загрузить конфигурацию задач');
    taskConfigData={tasks:d.tasks||[],bindings:d.bindings||[],programs:d.programs||[]};
    if(preferredName&&taskConfigData.tasks.some(t=>t.name===preferredName))selectedTaskName=preferredName;
    else if(!taskConfigData.tasks.some(t=>t.name===selectedTaskName))selectedTaskName=taskConfigData.tasks[0]?.name||'';
    renderTaskWorkspace();
  }catch(e){logMsg('Task Configuration: '+e.message,'#ff6b78')}
}
function renderTaskWorkspace(){
  const w=$('object-workspace');if(!w)return;
  const tasks=taskConfigData.tasks||[],programs=taskConfigData.programs||structure.programs||[];
  const task=tasks.find(t=>t.name===selectedTaskName)||tasks[0];
  if(task)selectedTaskName=task.name;
  const bindings=(taskConfigData.bindings||[]).filter(b=>String(b.taskName||'').toLowerCase()===String(selectedTaskName).toLowerCase());
  const taskOptions=tasks.map(t=>`<option value="${ioEsc(t.name)}" ${t.name===selectedTaskName?'selected':''}>${ioEsc(t.name)}</option>`).join('');
  const callRows=bindings.map((b,i)=>`<tr><td>${ioEsc(b.programName)}</td><td>${ioEsc(b.instanceName||('Inst_'+b.taskName+'_'+b.programName))}</td><td><button class="small" onclick="changeTaskCall(${i})">Change Call</button><button class="small danger" onclick="removeTaskCall(${i})">Remove</button><button class="small" onclick="moveTaskCall(${i},-1)" ${i===0?'disabled':''}>↑</button><button class="small" onclick="moveTaskCall(${i},1)" ${i===bindings.length-1?'disabled':''}>↓</button></td></tr>`).join('');
  w.innerHTML=`<div class="workspace-title">Task Configuration</div>
  <div class="workspace-subtitle">IEC task scheduler · параметры цикла и последовательность вызовов POU</div>
  <div class="workspace-card" style="max-width:980px">
    <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:16px">
      <label style="min-width:80px">Task</label>
      <select id="task-config-select" style="min-width:220px" onchange="selectConfiguredTask(this.value)">${taskOptions||'<option value="">Нет задач</option>'}</select>
      <button onclick="addConfiguredTask()">＋ Add Task</button>
      <button class="small danger" onclick="deleteConfiguredTask()" ${task&&tasks.length>1?'':'disabled'} title="Удалить выбранную задачу">Удалить Task</button>
      <button class="primary" onclick="saveTaskConfiguration()" ${task?'':'disabled'}>Save</button>
    </div>
    ${task?`<div class="workspace-grid" style="grid-template-columns:repeat(2,minmax(180px,1fr));gap:14px">
      <div class="workspace-field"><label>Priority (0…31)</label><input id="task-priority" type="number" min="0" max="31" value="${Number(task.priority??1)}"></div>
      <div class="workspace-field"><label>Task group</label><input value="IEC-Tasks" disabled></div>
      <div class="workspace-field"><label>Type</label><select id="task-type"><option value="Cycle" selected>Cycle</option></select></div>
      <div class="workspace-field"><label>Interval</label><input id="task-interval" value="${ioEsc(task.interval||'T#20ms')}" placeholder="T#20ms"></div>
    </div>
    <div style="border-top:1px solid var(--line);margin:16px 0;padding-top:12px">
      <label style="display:flex;align-items:center;gap:8px"><input id="task-watchdog-enabled" type="checkbox" ${task.watchdogEnabled?'checked':''}> Watchdog Enable</label>
      <div class="workspace-grid" style="grid-template-columns:repeat(2,minmax(180px,1fr));gap:14px;margin-top:8px">
        <div class="workspace-field"><label>Watchdog time</label><input id="task-watchdog-time" value="${ioEsc(task.watchdogTime||'T#100ms')}"></div>
        <div class="workspace-field"><label>Sensitivity</label><input id="task-watchdog-sensitivity" type="number" min="1" value="${Number(task.watchdogSensitivity||1)}"></div>
      </div>
      <div class="hint">Параметры Watchdog сохраняются в проекте. Контроль watchdog будет активен после реализации соответствующего механизма в Runtime.</div>
    </div>
    <div style="border-top:1px solid var(--line);margin:16px 0;padding-top:12px">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap"><b>Program calls</b><div style="display:flex;gap:8px"><select id="task-add-program">${programs.map(p=>`<option value="${ioEsc(p.name)}">${ioEsc(p.name)}</option>`).join('')||'<option value="">Нет PROGRAM</option>'}</select><button onclick="addTaskCall()" ${programs.length?'':'disabled'}>＋ Add Call</button></div></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin:10px 0"><button onclick="removeSelectedTaskCall()" ${bindings.length?'':'disabled'}>Remove Call</button><button onclick="moveSelectedTaskCall(-1)" disabled>Move Up</button><button onclick="moveSelectedTaskCall(1)" disabled>Move Down</button><button onclick="openTaskCallPou()" ${bindings.length?'':'disabled'}>Open POU</button></div>
      <table class="workspace-table"><thead><tr><th>POU</th><th>Instance</th><th>Actions</th></tr></thead><tbody>${callRows||'<tr><td colspan="3" class="hint">В этой задаче пока нет вызовов PROGRAM.</td></tr>'}</tbody></table>
    </div>`:`<div class="hint">В проекте пока нет задач. Нажмите Add Task, чтобы создать первую задачу.</div>`}
  </div>
  <div class="workspace-note">Порядок PROGRAM calls определяет порядок вызова программ в конфигурации RESOURCE. Задачи и привязки записываются в IEC CONFIGURATION; дополнительные настройки Watchdog хранятся в tasks.json.</div>`;
}
function selectConfiguredTask(name){selectedTaskName=name;renderTaskWorkspace()}
function addConfiguredTask(){
  const name=prompt('Имя новой задачи','Task_'+(taskConfigData.tasks.length+1));if(!name)return;
  if(taskConfigData.tasks.some(t=>t.name.toLowerCase()===name.toLowerCase()))return alert('Задача с таким именем уже существует');
  taskConfigData.tasks.push({name,interval:'T#20ms',priority:1,type:'Cycle',watchdogEnabled:false,watchdogTime:'T#100ms',watchdogSensitivity:1});
  selectedTaskName=name;renderTaskWorkspace();
}
async function deleteConfiguredTask(){
  const task=taskConfigData.tasks.find(t=>String(t.name).toLowerCase()===String(selectedTaskName).toLowerCase());
  if(!task)return;
  if(taskConfigData.tasks.length<=1)return alert('Нельзя удалить последнюю задачу. В RESOURCE должна остаться хотя бы одна TASK.');
  const calls=taskConfigData.bindings.filter(b=>String(b.taskName).toLowerCase()===String(task.name).toLowerCase()).length;
  const details=calls?` Вместе с ней будут удалены ${calls} привяз(ки) PROGRAM.`:'';
  if(!confirm(`Удалить задачу ${task.name}?${details} Задача и её привязки будут сразу удалены из CONFIGURATION.`))return;
  // Preserve edits in the selected task before creating the exact replacement list.
  task.priority=Number($('task-priority')?.value??task.priority);
  task.interval=String($('task-interval')?.value??task.interval).trim();
  task.watchdogEnabled=Boolean($('task-watchdog-enabled')?.checked??task.watchdogEnabled);
  task.watchdogTime=String($('task-watchdog-time')?.value??task.watchdogTime).trim();
  task.watchdogSensitivity=Number($('task-watchdog-sensitivity')?.value??task.watchdogSensitivity)||1;
  const previous={tasks:taskConfigData.tasks,bindings:taskConfigData.bindings};
  taskConfigData.tasks=taskConfigData.tasks.filter(t=>String(t.name).toLowerCase()!==String(task.name).toLowerCase());
  taskConfigData.bindings=taskConfigData.bindings.filter(b=>String(b.taskName).toLowerCase()!==String(task.name).toLowerCase());
  try{
    const r=await apiFetch('/api/tasks',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tasks:taskConfigData.tasks,bindings:taskConfigData.bindings,replaceTasks:true})});
    const d=await r.json();
    if(!r.ok||!d.ok)throw new Error(d.error||'Не удалось удалить задачу');
    taskConfigData.tasks=d.tasks||taskConfigData.tasks;taskConfigData.bindings=d.bindings||taskConfigData.bindings;
    structure=d.structure||structure;selectedTaskName=taskConfigData.tasks[0]?.name||'';
    markProjectDirty();renderTree();renderTaskWorkspace();
    logMsg(`TASK ${task.name} и её привязки удалены из CONFIGURATION. Требуется компиляция и загрузка проекта.`,'#42d392');
  }catch(e){taskConfigData= {...taskConfigData,...previous};renderTaskWorkspace();alert(e.message)}
}
function nextTaskInstanceName(taskName,programName){
  const base=`Inst_${String(taskName).replace(/[^A-Za-z0-9_]/g,'_')}_${String(programName).replace(/[^A-Za-z0-9_]/g,'_')}`;
  const used=new Set((taskConfigData.bindings||[]).map(b=>String(b.instanceName||'').toLowerCase()));
  if(!used.has(base.toLowerCase()))return base;
  let n=2;while(used.has(`${base}_${n}`.toLowerCase()))n++;return `${base}_${n}`;
}
function addTaskCall(){
  const programName=$('task-add-program')?.value;if(!programName||!selectedTaskName)return;
  taskConfigData.bindings.push({taskName:selectedTaskName,programName,instanceName:nextTaskInstanceName(selectedTaskName,programName)});
  renderTaskWorkspace();
}
function changeTaskCall(index){
  const rows=taskConfigData.bindings.filter(b=>String(b.taskName).toLowerCase()===String(selectedTaskName).toLowerCase());
  const target=rows[index];if(!target)return;
  const choices=(taskConfigData.programs||structure.programs||[]).map(p=>p.name);
  const next=prompt('Новый PROGRAM для вызова',target.programName);
  if(!next)return;
  if(!choices.some(x=>x.toLowerCase()===next.toLowerCase()))return alert('Такой PROGRAM не найден в проекте');
  target.programName=choices.find(x=>x.toLowerCase()===next.toLowerCase());
  target.instanceName=nextTaskInstanceName(target.taskName,target.programName);
  renderTaskWorkspace();
}
async function removeTaskCall(index){
  const rows=taskConfigData.bindings.filter(b=>String(b.taskName).toLowerCase()===String(selectedTaskName).toLowerCase());
  const target=rows[index];if(!target)return;
  const previous=taskConfigData.bindings.map(b=>({...b}));
  const globalIndex=taskConfigData.bindings.indexOf(target);if(globalIndex<0)return;
  taskConfigData.bindings.splice(globalIndex,1);
  renderTaskWorkspace();
  try{
    const saved=await persistTaskConfiguration(false);
    if(!saved)throw new Error('Сервер не подтвердил удаление PROGRAM');
  }catch(e){taskConfigData.bindings=previous;renderTaskWorkspace();alert(`Не удалось удалить PROGRAM из задачи: ${e.message}`)}
}
function moveTaskCall(index,delta){
  const rows=taskConfigData.bindings.filter(b=>String(b.taskName).toLowerCase()===String(selectedTaskName).toLowerCase());
  const a=rows[index],b=rows[index+delta];if(!a||!b)return;
  const ia=taskConfigData.bindings.indexOf(a),ib=taskConfigData.bindings.indexOf(b);
  [taskConfigData.bindings[ia],taskConfigData.bindings[ib]]=[taskConfigData.bindings[ib],taskConfigData.bindings[ia]];
  renderTaskWorkspace();
}
function removeSelectedTaskCall(){removeTaskCall((taskConfigData.bindings.filter(b=>String(b.taskName).toLowerCase()===String(selectedTaskName).toLowerCase()).length||1)-1)}
function moveSelectedTaskCall(delta){const n=taskConfigData.bindings.filter(b=>String(b.taskName).toLowerCase()===String(selectedTaskName).toLowerCase()).length;moveTaskCall(n-1,delta)}
function openTaskCallPou(){
  const b=taskConfigData.bindings.filter(x=>String(x.taskName).toLowerCase()===String(selectedTaskName).toLowerCase()).at(-1);
  if(b){const p=structure.programs.find(x=>x.name===b.programName);if(p)selectPou('prg',p.name)}
}
async function persistTaskConfiguration(showMessage=true){
  const task=taskConfigData.tasks.find(t=>String(t.name).toLowerCase()===String(selectedTaskName).toLowerCase());
  if(task){
    if($('task-priority'))task.priority=Number($('task-priority').value);
    if($('task-interval'))task.interval=$('task-interval').value.trim();
    if($('task-watchdog-enabled'))task.watchdogEnabled=$('task-watchdog-enabled').checked;
    if($('task-watchdog-time'))task.watchdogTime=$('task-watchdog-time').value.trim();
    if($('task-watchdog-sensitivity'))task.watchdogSensitivity=Number($('task-watchdog-sensitivity').value)||1;
  }
  const payload={tasks:taskConfigData.tasks,bindings:taskConfigData.bindings,replaceTasks:true};
  const r=await apiFetch('/api/tasks',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  const d=await r.json();if(!r.ok||!d.ok)throw new Error(d.error||'Не удалось сохранить Task Configuration');
  taskConfigData.tasks=d.tasks||taskConfigData.tasks;taskConfigData.bindings=d.bindings||taskConfigData.bindings;
  structure=d.structure||structure;markProjectDirty();renderTree();renderTaskWorkspace();
  if(showMessage)logMsg('Task Configuration сохранена. Требуется компиляция и загрузка проекта.','#42d392');
  return true;
}
async function saveTaskConfiguration(){try{await persistTaskConfiguration(true)}catch(e){alert(e.message)}}

async function bindWorkspaceTaskProgram(){let task=$('workspace-task-select')?.value,program=$('workspace-program-select')?.value;if(!task||!program)return alert('Выберите Task и PROGRAM');let r=await apiFetch('/api/task/bind',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({taskName:task,programName:program})}),d=await r.json();if(!d.ok)return alert(d.error||'Не удалось назначить PROGRAM');markProjectDirty();logMsg(`PROGRAM ${program} назначен в ${task}`,'#42d392');await loadFiles();showObjectWorkspace('task',task)}
function isGvlFile(n){return /\.gvl$/i.test(n)||/^GVL_.+\.st$/i.test(n)}
function renderEditor(){
  const f=files.find(x=>x.name===currentFile);
  if(!currentFile||!f){$('current-file-label').textContent='—';if($('tab-current-name'))$('tab-current-name').textContent='No file';$('declaration-editor').value='';$('editor').value='';$('declaration-title').textContent='';$('breadcrumb-kind').textContent='';document.querySelector('.editor-stack')?.classList.remove('struct-editor');document.querySelector('.code-pane').style.display='';$('decl-splitter').style.display='';document.querySelector('.mode-switch').hidden=false;$('decl-code-wrap').style.display='';$('decl-online-view').style.display='';$('code-wrap').style.display='';highlightStructuredText($('editor').value,$('editor-highlight'),'code');highlightStructuredText($('declaration-editor').value,$('decl-highlight'),'declarations');renderDeclarationLineNumbers();renderCodeLineNumbers();renderDeclarations();return}
  if(!sourceParts[currentFile])sourceParts[currentFile]=splitIecSource(f.content||'');
  const parts=sourceParts[currentFile],identity=getPouIdentity(f),isStruct=identity.kind==='STRUCT';
  $('current-file-label').textContent=identity.name||currentFile.replace(/\.[^.]+$/,'');if($('tab-current-name'))$('tab-current-name').textContent=identity.name||currentFile.replace(/\.[^.]+$/,'');if($('current-file-caption'))$('current-file-caption').textContent=currentFile;
  $('breadcrumb-kind').textContent=identity.kind;
  $('declaration-title').textContent=isStruct?`TYPE ${identity.name}`:(identity.keyword?`${identity.keyword} ${identity.name}`:`GVL ${identity.name}`);
  $('declaration-editor').value=isStruct?(f.content||''):(parts.declarations||'');$('editor').value=isStruct?'':(parts.body||'');
  const stack=document.querySelector('.editor-stack'),declPane=document.querySelector('.declarations'),modeSwitch=document.querySelector('.mode-switch');
  stack?.classList.toggle('struct-editor',isStruct);if(modeSwitch)modeSwitch.hidden=isStruct;
  $('decl-count').textContent=isStruct?'IEC 61131-3 · TYPE declaration':'';
  $('decl-code-wrap').style.display=isStruct?'flex':'';$('decl-online-view').style.display=isStruct?'none':'';
  $('decl-splitter').style.display=isStruct?'none':'';document.querySelector('.code-pane').style.display=isStruct?'none':'';
  highlightStructuredText($('editor').value,$('editor-highlight'),'code');highlightStructuredText($('declaration-editor').value,$('decl-highlight'),'declarations');renderDeclarationLineNumbers();renderCodeLineNumbers();renderDeclarations();
  declPane.classList.toggle('online',!isStruct&&editorMode==='online');
  $('code-wrap').style.display=isStruct?'none':'';
}

function saveCurrentToMemory(){
  const f=files.find(x=>x.name===currentFile);
  if(!f||currentWorkspaceKind!=='editor')return;
  const composed=composeIecSource();
  f.content=composed;
  sourceParts[currentFile]=splitIecSource(composed);
}
function selectFile(name){
  const target=files.find(x=>x.name===name);
  if(!target){logMsg(`Файл ${name} не найден в /api/files`,'#ff6b78');return}
  // Save the old document before changing currentFile or activating the new tab.
  if(currentFile&&currentFile!==name&&currentWorkspaceKind==='editor')saveCurrentToMemory();
  if(!sourceParts[name])sourceParts[name]=splitIecSource(target.content||'');
  addWorkspaceTab('file:'+name);
  currentFile=name;
  selectedTreeNode='file:'+name;
  showEditorWorkspace();
  renderTree();
  renderEditor();
  // Every document switch must replace the active POU subscription immediately.
  syncVariableSubscription();
}
async function loadFiles(){
  const r=await apiFetch('/api/files'),d=await r.json();if(!r.ok)throw Error(d.error||`/api/files HTTP ${r.status}`);
  const incoming=d.files||[];files=incoming;structure=d.structure||{programs:[],tasks:[]};
  for(const f of files)if(!(f.name in sourceParts))sourceParts[f.name]=splitIecSource(f.content||'');
  for(const key of Object.keys(sourceParts))if(!files.some(f=>f.name===key))delete sourceParts[key];
  if(!currentFile||!files.some(f=>f.name===currentFile)){
    const st=files.filter(f=>/\.(st|gvl)$/i.test(f.name));currentFile=st.find(f=>/main|prg/i.test(f.name))?.name||st[0]?.name||files[0]?.name||null;
  }
  renderTree();renderTaskControls();
  if(selectedTreeNode.startsWith('file:')||selectedTreeNode.startsWith('pou:')){if(currentFile){showEditorWorkspace();renderEditor()}}else if(currentWorkspaceKind==='editor'&&currentFile){selectedTreeNode='file:'+currentFile;showEditorWorkspace();renderTree();renderEditor()}else if(currentWorkspaceKind!=='editor'){showObjectWorkspace(currentWorkspaceKind);renderTree()}else{showObjectWorkspace('project')}
  // Project reload / compile / project switch must not leave a stale POU subscription.
  syncVariableSubscription();
}

async function loadControllerConfig(){try{const r=await apiFetch('/api/controller');if(!r.ok)return;const d=await r.json();controllerConfig={ip:String(d.ip||'')};}catch(_){controllerConfig={ip:''}}}
async function saveControllerConfig(){const ip=$('controller-ip-input')?.value.trim()||'';if(ip&&!isValidIpv4(ip))return alert('Введите IPv4 адрес контроллера');const r=await apiFetch('/api/controller',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ip})});const d=await r.json();if(!r.ok||!d.ok)return alert(d.error||'Не удалось сохранить IP');controllerConfig={ip:d.ip||ip};renderTree();showObjectWorkspace('controller');logMsg('IP контроллера сохранён в конфигурации проекта','#42d392')}
async function loadProjects(){let r=await apiFetch('/api/projects'),d=await r.json();projectDirty=false;appState.projectDirty=false;sourceParts={};currentWorkspaceKind='project';selectedTreeNode='project';activeProject=d.activeProject;await loadTreeFolderState();projects=d.projects||[];$('project-select').innerHTML=projects.map(p=>`<option ${p===activeProject?'selected':''}>${ioEsc(p)}</option>`).join('');await loadControllerConfig();await loadFiles();await refreshIoMappings();if(currentWorkspaceKind==='project')showObjectWorkspace('project')}
async function createProject(){let name=prompt('Имя проекта');if(!name)return;let r=await apiFetch('/api/projects/create',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})}),d=await r.json();if(!d.ok)return alert(d.error);currentFile=null;await loadProjects()}
async function selectProject(name){let r=await apiFetch('/api/projects/select',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})}),d=await r.json();if(!d.ok)return alert(d.error);currentFile=null;await loadProjects();logMsg(d.compileError||`Выбран проект ${name}`,d.compileError?'#ff6b78':'#42d392')}
async function deleteProject(){if(!confirm(`Удалить проект ${activeProject}?`))return;let r=await apiFetch(`/api/projects?name=${encodeURIComponent(activeProject)}`,{method:'DELETE'}),d=await r.json();if(!d.ok)return alert(d.error);currentFile=null;await loadProjects()}
function exportProjectZip(){location.href=`/api/projects/export?name=${encodeURIComponent(activeProject)}`}
async function importProjectZip(e){let f=e.target.files[0];e.target.value='';if(!f)return;let r=await apiFetch(`/api/projects/import?name=${encodeURIComponent(f.name.replace(/\.zip$/i,''))}`,{method:'POST',headers:{'Content-Type':'application/zip'},body:await f.arrayBuffer()}),d=await r.json();if(!d.ok)return alert(d.error);currentFile=null;await loadProjects()}
async function createPou(){let pouType=$('new-pou-type').value,name=$('new-pou-name').value.trim();if(!name)return alert('Введите имя POU');saveCurrentToMemory();let r=await apiFetch('/api/pou/create',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pouType,pouLang:'ST',name,returnType:'REAL',bindTask:false})}),d=await r.json();if(!d.ok)return alert(d.error);markProjectDirty();currentFile=d.fileName;await loadFiles();logMsg(`Создан ${pouType}: ${name}`,'#42d392')}
async function createGvl(){let name=$('new-gvl-name').value.trim();if(!name)return alert('Введите имя GVL');let r=await apiFetch('/api/gvl/create',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})}),d=await r.json();if(!d.ok)return alert(d.error);markProjectDirty();currentFile=d.fileName;await loadFiles()}
async function bindExistingPrg(){let r=await apiFetch('/api/task/bind',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({taskName:$('task-target-name').value,programName:$('task-prg-select').value})}),d=await r.json();if(!d.ok)return alert(d.error);markProjectDirty();await loadFiles()}
async function deleteCurrentFile(){if(!currentFile||!confirm(`Удалить ${currentFile}?`))return;await apiFetch(`/api/files?name=${encodeURIComponent(currentFile)}`,{method:'DELETE'});markProjectDirty();currentFile=null;await loadFiles()}
async function compileAndReload(){try{saveCurrentToMemory();for(let f of files){
  // CONFIGURATION is maintained by the Task editor API. The browser's cached
  // config.st can be stale after task-call removal and must never overwrite it.
  const source=String(f.content||'');
  const isControllerConfig=/\bCONFIGURATION\b/i.test(source)&&/\bRESOURCE\b/i.test(source);
  if(isControllerConfig)continue;
  let r=await apiFetch('/api/files',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(f)});
  if(!r.ok)throw new Error(`Save ${f.name}: HTTP ${r.status}`)
}logMsg('Сохранение исходников и запуск компилятора…','#0866f5');let r=await apiFetch('/api/compile',{method:'POST'}),d=await r.json();if(d.ok){projectDirty=false;appState.projectDirty=false;sourceParts={};await loadFiles();await refreshIoMappings();logMsg('[OK] Компиляция и онлайн-загрузка завершены. '+(d.log||'Compile complete'),'#16a36a');setEditorMode('online')}else logMsg('[ОШИБКА КОМПИЛЯЦИИ]\n'+d.error,'#d84b5b')}catch(e){logMsg('[ОШИБКА] '+e.message,'#d84b5b')}}
async function runtimeAction(action){let r=await apiFetch('/api/runtime',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action})}),d=await r.json();if(!d.ok)return logMsg(d.error,'#ff6b78');if(typeof d.isRunning==='boolean')updateRuntimeControls(d.isRunning,!!d.isPaused);logMsg(`Runtime: ${action}`,'#65b8ff')}
async function runtimeToggle(){const badge=$('rt-state-badge');const paused=badge?.textContent==='PAUSED';const running=badge?.textContent==='RUNNING';return runtimeAction(running?'pause':'resume')}
async function sysAction(action){let r=await apiFetch('/api/system',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action})});let d=await r.json();if(!d.ok)logMsg(d.error,'#ff6b78')}
async function refreshPluginManager(){
  try{
    const r=await apiFetch('/api/plugins'),d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||r.status);
    pluginManagerItems=d.plugins||[];
    const box=$('plugin-manager-list');if(!box)return;
    const intra=pluginManagerItems.filter(p=>p.apiType==='intrascada');
    const groups=new Map();
    for(const p of intra){const key=p.packageId||p.id;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(p);}
    const statusLabel=p=>p.error?'Ошибка':(['running','ready'].includes(p.state)?'Работает':p.state==='starting'?'Запуск':p.state==='stopped'?'Остановлен':p.state||'Неизвестно');
    const html=[...groups.entries()].map(([packageId,instances])=>`<section class="plugin-package-card"><header><div><b>${ioEsc(instances[0].name||packageId)}</b><small>${ioEsc(packageId)} · ${ioEsc(instances[0].version||'—')}</small></div>${instances[0].single===false?`<button onclick="createPluginInstance('${ioEsc(packageId)}')">＋ Экземпляр</button>`:''}</header><div class="plugin-instance-grid">${instances.map(p=>`<article class="plugin-instance-card"><div class="plugin-instance-main"><span class="plugin-status-dot ${ioEsc(p.state||'stopped')}"></span><div><b>${ioEsc(p.id)}</b><small>${ioEsc(statusLabel(p))}${p.pid?` · PID ${p.pid}`:''}</small></div></div><div class="plugin-instance-meta">${Number(p.channels?.length||0)} каналов${p.error?`<span class="plugin-error">${ioEsc(p.error)}</span>`:''}</div><div class="plugin-instance-actions"><button class="primary" onclick="selectTreeNode('plugin:${ioEsc(p.id)}')">Настроить</button><button onclick="pluginAction('${ioEsc(p.id)}','${p.enabled?'disable':'enable'}')">${p.enabled?'Выключить':'Включить'}</button><button onclick="pluginAction('${ioEsc(p.id)}','restart')" title="Перезапустить">↻</button></div></article>`).join('')}</div></section>`).join('');
    const other=pluginManagerItems.filter(p=>p.apiType!=='intrascada');
    box.innerHTML=(html||'')+(other.length?`<section class="plugin-package-card"><header><b>Другие плагины</b></header>${other.map(p=>`<div class="plugin-instance-card"><b>${ioEsc(p.name||p.id)}</b><span>${ioEsc(p.state||'—')}</span></div>`).join('')}</section>`:'')||'<div class="plugin-empty-state">Плагины ещё не установлены. Выберите ZIP-пакет для установки.</div>';
    renderTree();
  }catch(e){const box=$('plugin-manager-list');if(box)box.textContent='Plugin Manager: '+e.message;}
}
async function mountPluginConfigurator(id){
  const mount=$('plugin-config-mount'),modal=$('intra-config-modal');if(!mount||!modal)return;
  mount.appendChild(modal);modal.classList.add('isc-inline-host');modal.hidden=false;
  try{
    await openIntraConfigurator(id,apiFetch,async()=>{await refreshPluginManager();await refreshIoMappings();logMsg(`Конфигурация ${id} сохранена.`,'#42d392')});
    // The configuration editor is embedded in the selected instance workspace.
    modal.hidden=false;
    const tabs=modal.querySelectorAll('[data-isc-tab]');
    tabs.forEach(b=>{const keep=['params','channels'].includes(b.dataset.iscTab);b.hidden=!keep;});
    const pages=modal.querySelectorAll('.isc-tab-page');
    pages.forEach(p=>{p.hidden=!['params','channels'].includes(p.dataset.page);});
    const save=modal.querySelector('.isc-tabs .primary');if(save)save.textContent='СОХРАНИТЬ';
  }catch(e){mount.innerHTML=`<div class="plugin-empty-state">Не удалось загрузить конфигурацию: ${ioEsc(e.message)}</div>`;}
}

async function pluginAction(id,action){if(action==='uninstall'&&!confirm(`Удалить экземпляр/пакет ${id}?`))return;const r=await apiFetch(`/api/plugins/${encodeURIComponent(id)}/${action}`,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}),d=await r.json();if(!d.ok)return alert(d.error||'Plugin action failed');await refreshPluginManager();await refreshIoMappings()}
async function configurePlugin(id){try{await openIntraConfigurator(id,apiFetch,async()=>{await refreshPluginManager();await refreshIoMappings();logMsg(`Конфигурация ${id} сохранена.`,'#42d392')})}catch(e){alert('Настройка плагина: '+e.message)}}
async function saveIntraPluginConfig(){try{await saveIntraConfigurator()}catch(e){alert('Сохранение конфигурации: '+e.message)}}
async function createPluginInstance(packageId){const r=await apiFetch(`/api/plugins/${encodeURIComponent(packageId)}/instances`,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}),d=await r.json();if(!d.ok)return alert(d.error||'Не удалось создать экземпляр');await refreshPluginManager();await refreshIoMappings();logMsg(`Создан экземпляр ${d.instance.id}. Настройте его параметры и каналы.`,'#42d392')}
async function installPluginPackage(){const file=$('plugin-package-file')?.files?.[0];if(!file)return alert('Выберите ZIP-пакет плагина');if(file.size>150*1024*1024)return alert('Размер ZIP-пакета плагина превышает 150 МБ');const base64=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]||'');reader.onerror=()=>reject(reader.error||new Error('Не удалось прочитать файл'));reader.readAsDataURL(file)});const r=await apiFetch('/api/plugins/install',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({archiveBase64:base64})}),d=await r.json();if(!d.ok)return alert(d.error||'Установка плагина не удалась');$('plugin-package-file').value='';await refreshPluginManager();await refreshIoMappings();logMsg(`Плагин ${d.plugin.name} установлен как ${d.plugin.apiType==='intrascada'?'IntraSCADA Plugin API':'SoftPLC Plugin API'}. Настройте и включите экземпляр.`,'#42d392')}

async function refreshIoMappings(){try{let r=await apiFetch('/api/io-mappings'),d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||r.status);ioMappingData={mappings:d.mappings||[],channels:d.channels||[],variables:d.variables||[],status:d.status||[]};renderIoMappings();renderPluginChannels()}catch(e){$('io-mapping-status').textContent='I/O Mapping: '+e.message}}
function addIoMapping(){let c=ioMappingData.channels[0],v=ioMappingData.variables.find(x=>x.direction==='input')||ioMappingData.variables[0];ioMappingData.mappings.push({channelId:c?String(c.id):'',variable:v?(v.fullPath||v.name):'',direction:'input',scale:1,offset:0,quality:{timeoutMs:2000,onBad:'HOLD',safeValue:0},enabled:true});renderIoMappings()}
async function saveIoMappings(){let rows=[...document.querySelectorAll('#io-mapping-rows [data-io-index]')],mappings=rows.map(row=>{let old=ioMappingData.mappings[Number(row.dataset.ioIndex)]||{};return {...old,channelId:row.querySelector('.io-channel').value,variable:row.querySelector('.io-variable').value,direction:row.querySelector('.io-direction').value,scale:Number(row.querySelector('.io-scale').value),offset:Number(row.querySelector('.io-offset').value),quality:{...(old.quality||{}),onBad:row.querySelector('.io-onbad').value},enabled:row.querySelector('.io-enabled').checked}});let r=await apiFetch('/api/io-mappings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mappings})}),d=await r.json();if(!d.ok)return alert(d.error||'Save mapping failed');ioMappingData.mappings=mappings;ioMappingData.status=d.status||[];renderIoMappings();logMsg('I/O Mapping сохранён','#42d392')}

function renderWatchTable(){const body=$('watch-body');if(!body)return;body.innerHTML=liveVariables.length?liveVariables.map(v=>{const name=getRuntimeName(v),type=v.iecType||'?',value=v.value;const shown=value&&typeof value==='object'?JSON.stringify(value):String(value??'');return `<tr><td title="${ioEsc(name)}">${ioEsc(name)}</td><td>${ioEsc(type)}</td><td class="value-cell">${ioEsc(shown)}</td><td>${v.forced?'<span class="b-retain">FORCED</span>':''}<button class="var-expand" onclick='forceVar(${JSON.stringify(v.name)},${JSON.stringify(type)},${JSON.stringify(v.value)},${!!v.forced})'>${v.forced?'UNFORCE':'FORCE'}</button></td></tr>`}).join(''):'<tr><td colspan="4" class="hint">Ожидание переменных Runtime</td></tr>'}
function handleRuntimeMessage(d){
  const {isRunning,isPaused,telemetry,variables,plugin,ioMappings}=d;
  const currentIdentity=currentFile?getPouIdentity(files.find(x=>x.name===currentFile)):null;
  const packetPou=String(d.subscription?.pouName||'').toLowerCase();
  const subscriptionMatches=!!currentIdentity?.keyword&&packetPou===String(currentIdentity.name||'').toLowerCase();
  liveVariables=(editorMode==='online'&&currentWorkspaceKind==='editor'&&subscriptionMatches&&Array.isArray(variables))?variables:[];
  renderDeclarations();renderWatchTable();updateRuntimeControls(!!isRunning,!!isPaused);
  let wr=$('workspace-runtime-state');if(wr)wr.textContent=!isRunning?'STOPPED':isPaused?'PAUSED':'RUNNING';
  if(plugin)$('io-plugin-state').textContent=plugin.state||'unknown';
  if(Array.isArray(ioMappings)){ioMappingData.status=ioMappings;renderIoMappings()}
  if(telemetry){$('t-seq').textContent=telemetry.tickSeq??0;$('t-scan').textContent=(telemetry.lastScanUs??0)+' µs';$('t-cpu').textContent=(telemetry.cpuLoadPct??0)+'%';$('t-proc-cpu').textContent=(telemetry.processCpuPct??0)+'%';$('t-mem').textContent=((telemetry.rssBytes||0)/1048576).toFixed(1)+' MB';$('t-jit').textContent=(telemetry.lastJitterUs??0)+' µs';$('t-ovr').textContent=telemetry.overrunCount??0;$('rt-target').textContent=(telemetry.targetCycleUs??0)+' µs';$('rt-last-scan').textContent=(telemetry.lastScanUs??0)+' µs';$('rt-max-scan').textContent=(telemetry.maxScanUs??0)+' µs';$('rt-jitter').textContent=(telemetry.lastJitterUs??0)+' µs';$('rt-overruns').textContent=telemetry.overrunCount??0}
}

// Drag/drop for virtual project folders. This only changes tree-layout.json;
// IEC source files remain in their original locations for the MatIEC pipeline.
document.addEventListener('dragstart',e=>{
  const node=e.target.closest('.tree-node[data-node-id]');
  if(!node||!node.draggable)return;
  const id=node.dataset.nodeId||'';
  if(!/^(pou:|file:|task:|plugin:)/.test(id))return;
  e.dataTransfer.setData('application/x-softplc-tree-item',id);
  e.dataTransfer.effectAllowed='move';
});
document.addEventListener('dragover',e=>{
  const node=e.target.closest('.tree-node[data-node-id]');
  if(!node)return;
  const id=node.dataset.nodeId||'';
  if(id.startsWith('folder:')||id.startsWith('cat:')){
    e.preventDefault();e.dataTransfer.dropEffect='move';
    document.querySelectorAll('.tree-node.drag-over').forEach(x=>{if(x!==node)x.classList.remove('drag-over')});
    node.classList.add('drag-over');
  }
});
document.addEventListener('dragleave',e=>{
  const node=e.target.closest('.tree-node[data-node-id]');
  if(node&&!node.contains(e.relatedTarget))node.classList.remove('drag-over');
});
document.addEventListener('drop',async e=>{
  const source=e.dataTransfer.getData('application/x-softplc-tree-item');
  document.querySelectorAll('.tree-node.drag-over').forEach(x=>x.classList.remove('drag-over'));
  if(!source)return;
  const target=e.target.closest('.tree-node[data-node-id]')?.dataset.nodeId||'';
  const categoryOf=id=>id.startsWith('pou:')?id.split(':')[1]:id.startsWith('task:')?'tasks':id.startsWith('plugin:')?'plugins':id.startsWith('type:')?'types':'gvl';
  const sourceCategory=categoryOf(source);
  if(!target.startsWith('folder:')&&!target.startsWith('cat:'))return;
  const targetCategory=target.startsWith('folder:')?target.split(':')[1]:target.slice(4);
  if(sourceCategory!==targetCategory)return;
  e.preventDefault();
  const assignments=treeFolderState.assignments[sourceCategory]||(treeFolderState.assignments[sourceCategory]={});
  if(target.startsWith('folder:')){
    const folderName=target.split(':').slice(2).join(':');
    if(!(treeFolderState.folders[sourceCategory]||[]).includes(folderName))return;
    assignments[source]=folderName;
    expandedTreeNodes.add(target);
  }else delete assignments[source];
  try{await saveTreeFolderState();renderTree();}
  catch(err){alert(err.message||'Не удалось переместить объект');}
});

document.addEventListener('dragstart',e=>{const el=e.target.closest('.library-entry,.library-tree-entry');if(!el)return;e.dataTransfer.setData('application/x-softplc-library',JSON.stringify({kind:el.dataset.libraryKind,name:el.dataset.libraryName,call:el.dataset.libraryCall||'',source:el.dataset.librarySource||''}));e.dataTransfer.effectAllowed='copy'});
$('editor')?.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('application/x-softplc-library')){e.preventDefault();e.dataTransfer.dropEffect='copy'}});
$('editor')?.addEventListener('drop',e=>{if(!e.dataTransfer.types.includes('application/x-softplc-library'))return;e.preventDefault();try{const x=JSON.parse(e.dataTransfer.getData('application/x-softplc-library'));const fake=document.createElement('div');Object.assign(fake.dataset,{libraryKind:x.kind,libraryName:x.name,libraryCall:x.call,librarySource:x.source,dropOffset:String($('editor').selectionStart)});beginLibraryInsert(fake)}catch(_){}});
document.addEventListener('click',e=>{const el=e.target.closest('.library-tree-entry');if(!el)return;beginLibraryInsert(el)});
bindEditorEvents({$,handleEditorKeydown,markProjectDirty,saveCurrentToMemory,renderDeclarations,syncEditorScroll,syncDeclarationScroll,highlightStructuredText,renderDeclarationLineNumbers,renderCodeLineNumbers});

wsTransport=startWebSocket({onMessage:handleRuntimeMessage});
bindWorkspaceTabEvents();
bindIntraConfigurator();

Object.assign(window,{
  closeWorkspaceTab,renderWorkspaceTabs,selectProject,createProject,exportProjectZip,importProjectZip,setEditorMode,deleteCurrentFile,compileAndReload,
  switchRightTab,runtimeAction,runtimeToggle,sysAction,saveIoMappings,addIoMapping,selectTreeNode,openTreeMenu,runTreeMenuAction,createStructuredType,
  hideTreeMenu,createTreeObject,createTreeTask,saveControllerConfig,bindWorkspaceTaskProgram,openSystemSettings,closeSystemSettings,saveSystemSettings,beginLibraryInsert,closeLibraryNameDialog,confirmLibraryInsert,createUserLibraryFb,editUserLibraryFb,deleteUserLibraryFb,refreshIoMappings,refreshPluginManager,pluginAction,installPluginPackage,configurePlugin,closeIntraConfigurator,saveIntraPluginConfig,toggleRuntimeExpansion,  selectConfiguredTask,addConfiguredTask,deleteConfiguredTask,addTaskCall,changeTaskCall,removeTaskCall,moveTaskCall,removeSelectedTaskCall,moveSelectedTaskCall,openTaskCallPou,saveTaskConfiguration,
  forceVar,writeVar,createPou,createGvl,bindExistingPrg,deleteProject,selectFile
});

loadSystemSettings().then(()=>{document.body.classList.toggle('theme-light',$('setting-theme')?.value==='light')}).catch(()=>{});
loadProjects().then(()=>{if(!currentFile)selectTreeNode('project')}).catch(e=>logMsg('Ошибка загрузки проекта: '+e.message,'#ff6b78'));