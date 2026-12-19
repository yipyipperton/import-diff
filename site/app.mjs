const $ = id => document.getElementById(id);
const nameMap = {kraken:'Kraken',koinly:'Koinly'};
const labels = {matched:'Matched',krakenOnly:'Kraken only',koinlyOnly:'Koinly only',ambiguous:'Ambiguous',excluded:'Excluded'};
const files = {kraken:null,koinly:null};
const pageSize = 24;
let current = null, isDemo = false, busy = false, page = 0, nonce = 0, generation = 0;
let worker, inspection = null;
const pending = new Map();
const reads = {kraken:0,koinly:0};

function workerCall(action,payload) {
  if (!worker) {
    worker = new Worker(new URL('./worker.mjs', import.meta.url), {type:'module'});
    worker.addEventListener('message', ({data:{id,result,error}}) => {
      const task = pending.get(id);
      if (!task) return;
      pending.delete(id);
      error ? task.reject(new Error(error)) : task.resolve(result);
    });
    worker.addEventListener('error', () => endWorker('Comparison engine couldn’t start. Reload and try again.'));
  }
  const id = ++nonce;
  return new Promise((resolve,reject) => {
    pending.set(id,{resolve,reject});
    try { worker.postMessage({id,action,payload}); }
    catch (error) { pending.delete(id); reject(error); }
  });
}
function endWorker(message='Comparison cancelled.') {
  if (worker) worker.terminate();
  worker = null;
  for (const item of pending.values()) item.reject(new Error(message));
  pending.clear();
}
function element(tag,value,className) {
  const el=document.createElement(tag);
  if (value !== undefined) el.textContent=value;
  if (className) el.className=className;
  return el;
}
function fileState(message) {
  for (const key of Object.keys(files)) {
    const f=files[key];
    $(key+'-caption').textContent=f ? f.name : 'Choose CSV or drop it here';
    $(key).closest('.upload').classList.toggle('has-file',!!f);
    $(key).disabled=busy;
  }
  $('reset').hidden=!busy&&!files.kraken&&!files.koinly&&!current;
  $('demo').disabled=busy;
  $('compare').disabled=busy||$('scope').hidden||!$('wallet').value;
  $('compare-form').setAttribute('aria-busy',String(busy));
  const n=Object.values(files).filter(Boolean).length;
  $('file-status').textContent=message || (n ? n+' of 2 files ready' : 'No files selected · 5 MiB max per CSV');
}
function errorState(error) {
  $('error').textContent=error || '';
  $('error').hidden=!error;
}
function clearReport() {
  current=null; page=0;
  $('report').hidden=true;
  $('metrics').replaceChildren();
  $('results').replaceChildren();
  $('report-meta').textContent='';
  $('range-caption').textContent='';
}
function reset() {
  generation++;
  reads.kraken++; reads.koinly++;
  endWorker();
  files.kraken=null; files.koinly=null; isDemo=false; busy=false;
  $('compare-form').reset();
  for (const key of Object.keys(files)) $(key).value='';
  hiddenScope();
  clearReport(); errorState(); fileState();
}
function scopeValues(data, demo) {
  inspection=data;
  const {wallets,dateRange}=data;
  const placeholder=element('option','Choose the Kraken wallet');
  placeholder.value='';
  $('wallet').replaceChildren(placeholder);
  for (const item of wallets) {
    const option=element('option',item.label+' · ID '+item.id);
    option.value=item.id; $('wallet').append(option);
  }
  if (demo) $('wallet').value='7001';
  $('start').value=dateRange.start; $('end').value=dateRange.end;
  $('confirm').checked=demo; $('scope').hidden=false;
}
function hiddenScope() {
  inspection=null;
  $('scope').hidden=true; $('wallet').replaceChildren(); $('confirm').checked=false;
}
async function pick(key,file) {
  if (!file || busy) return;
  const own=++generation;
  const readNo=++reads[key];
  endWorker(); hiddenScope(); clearReport(); errorState();
  // A bundled demo file never mixes with a user's records.
  if (isDemo) {
    for (const k of Object.keys(files)) {files[k]=null; $(k).value='';}
  }
  isDemo=false; files[key]=null; fileState('Reading '+nameMap[key]+' file…');
  try {
    if (!file.name.toLowerCase().endsWith('.csv')) throw new Error('Choose a .csv file for '+nameMap[key]+'.');
    if (!file.size || file.size>5*1024*1024) throw new Error(nameMap[key]+' CSV must be non-empty and no larger than 5 MiB.');
    const content=await file.text();
    if (readNo!==reads[key]) return;
    files[key]={name:file.name,content};
    if (files.kraken&&files.koinly) await inspect(generation);
    else if (own===generation) fileState();
  } catch (error) {
    if (readNo===reads[key] && own===generation) {$(key).value=''; errorState(error.message); fileState();}
  }
}
function inputs() { return {kraken:files.kraken.content, koinly:files.koinly.content}; }
async function inspect(own) {
  busy=true; fileState('Checking CSV headers…');
  try {
    const data=await workerCall('inspect',inputs());
    if (own===generation) scopeValues(data,false);
  } catch (error) {
    if (own===generation) errorState(error.message);
  } finally {
    if (own===generation) {busy=false; fileState();}
  }
}
function summaryText(result) {
  return result.wallet.label+' · '+result.dateRange.start+' to '+result.dateRange.end+' (UTC)';
}
function showReport(result,demo) {
  current=result; page=0;
  $('sample-badge').hidden=!demo;
  $('filter').value='exceptions';
  $('report-meta').textContent=summaryText(result);
  $('metrics').replaceChildren(...Object.entries(labels).map(([key,label])=>{
    const card=element('div',undefined,'metric '+key);
    card.append(element('strong',result.counts[key]),element('span',label));
    return card;
  }));
  $('report').hidden=false; renderRows();
  $('report-title').focus({preventScroll:true});
  $('report').scrollIntoView({block:'start'});
}
function sourceColumn(name,rows) {
  const col=element('div',undefined,'row-source');
  col.append(element('strong',name));
  if (!rows.length) col.append(element('p','No candidate in this file.','row-record'));
  for (const row of rows.slice(0,8)) {
    const entry=element('div',undefined,'row-record');
    const amount=row.rawAmount??row.amount;
    const direction=row.direction==='deposit'?'Deposit':'Withdrawal';
    entry.append(element('b',amount+' '+row.asset+' · '+direction),element('small',row.time+' · CSV line '+row.line),element('small','Ref: '+row.reference));
    if (row.detail) entry.append(element('p',row.detail,'reason'));
    col.append(entry);
  }
  if (rows.length>8) col.append(element('p','+'+(rows.length-8)+' additional rows in CSV download.','reason'));
  return col;
}
function renderRows() {
  if (!current) return;
  const filter=$('filter').value;
  const rows=filter==='excluded'
    ?current.excluded.map(row=>({...row,status:'excluded'}))
    :current.rows.filter(row=>filter==='all'||(filter==='exceptions'?row.status!=='matched':row.status===filter));
  const offset=page*pageSize;
  const batch=rows.slice(offset,offset+pageSize);
  $('range-caption').textContent=rows.length ? (offset+1)+'–'+(offset+batch.length)+' of '+rows.length : '0 results';
  $('pager').hidden=rows.length<=pageSize;
  $('prev').disabled=page===0; $('next').disabled=offset+pageSize>=rows.length;
  if (!batch.length) {
    $('results').replaceChildren(element('p',filter==='exceptions'?'No unpaired or ambiguous rows under the current rules. Check exclusions before drawing conclusions.':'Nothing in this view.','empty-state'));
    return;
  }
  $('results').replaceChildren(...batch.map(row=>{
    const item=element('article',undefined,'result');
    const head=element('div',undefined,'row-head');
    head.append(element('span',labels[row.status],'tag '+row.status),element('p',row.reason,'reason'));
    item.append(head);
    if (row.status==='excluded') item.append(element('p',row.source+' · CSV line '+row.line,'reason'));
    else {
      const cols=element('div',undefined,'row-cols');
      cols.append(sourceColumn('Kraken',row.kraken),sourceColumn('Koinly',row.koinly));
      item.append(cols);
    }
    return item;
  }));
}
async function compare(own) {
  const result=await workerCall('compare',{...inputs(),scope:{walletId:$('wallet').value,start:$('start').value,end:$('end').value}});
  if (own===generation) showReport(result,isDemo);
}
for (const key of Object.keys(files)) {
  const input=$(key), zone=input.closest('.upload');
  input.addEventListener('change',()=>{ const file=input.files[0]; input.value=''; void pick(key,file); });
  zone.addEventListener('dragover',event=>{event.preventDefault(); if (!busy) zone.classList.add('over');});
  zone.addEventListener('dragleave',()=>zone.classList.remove('over'));
  zone.addEventListener('drop',event=>{event.preventDefault();zone.classList.remove('over');void pick(key,event.dataTransfer.files[0]);});
}
for (const id of ['wallet','start','end']) $(id).addEventListener('change',()=>{
  if (id==='wallet') {
    const range=inspection?.wallets.find(w=>w.id===$('wallet').value)?.dateRange;
    if (range) { $('start').value=range.start; $('end').value=range.end; }
  }
  $('confirm').checked=false; clearReport(); errorState(); fileState();
});
$('reset').addEventListener('click',()=>{reset();$('kraken').focus();});
$('compare-form').addEventListener('submit',async event=>{
  event.preventDefault();
  if (busy||!files.kraken||!files.koinly||!$('confirm').checked) return;
  const own=generation;
  busy=true; clearReport(); errorState(); fileState('Comparing records…');
  try {await compare(own);}
  catch (error) {if (own===generation) errorState(error.message);}
  finally {if (own===generation) {busy=false;fileState();}}
});
$('demo').addEventListener('click',async ()=>{
  reset(); const own=generation;
  busy=true; isDemo=true; fileState('Loading fictional sample…');
  try {
    const list=await Promise.all(['kraken-ledger.csv','koinly-transactions.csv'].map(async name=>{
      const reply=await fetch(new URL('./fixtures/'+name,import.meta.url));
      if (!reply.ok) throw new Error('Could not load the bundled sample.');
      return {name:'Sample · '+name,content:await reply.text()};
    }));
    if (own!==generation) return;
    [files.kraken,files.koinly]=list;
    const inspection=await workerCall('inspect',inputs());
    if (own!==generation) return;
    scopeValues(inspection,true); await compare(own);
  } catch (error) {
    if (own===generation) {
      files.kraken=null; files.koinly=null; isDemo=false; hiddenScope();
      errorState(error.message); $('workspace').scrollIntoView({block:'start'});
    }
  } finally { if (own===generation) {busy=false; fileState();} }
});
$('download').addEventListener('click',async ()=>{
  if (!current) return;
  const report=current; const demo=isDemo;
  const button=$('download');
  button.disabled=true;
  try {
    const csv=await workerCall('download',report);
    if (current!==report) return;
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
    const a=element('a');
    a.href=url;a.download=(demo?'sample-':'')+'import-diff-'+report.dateRange.start+'.csv';
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  } catch (error) {
    if (current===report) $('range-caption').textContent='CSV download failed: '+error.message;
  } finally {button.disabled=false;}
});
$('filter').addEventListener('change',()=>{page=0;renderRows();});
$('prev').addEventListener('click',()=>{page--;renderRows();$('filter').focus();});
$('next').addEventListener('click',()=>{page++;renderRows();$('filter').focus();});
fileState();
