// Pantallas de seguimiento: repaso de errores, estadísticas por tema, ranking del grupo,
// calidad diaria de importaciones y bandeja automática.
import {categories} from './categories.js';

let ctx;
export function setupInsights(context){ctx=context;}
const esc=value=>ctx.escapeText(value);
const pct=value=>value===null||value===undefined?'—':value+'%';
const bar=value=>`<span class="meter" aria-hidden="true"><span style="width:${Math.max(0,Math.min(100,Number(value)||0))}%"></span></span>`;
const shell=(title,body,lead='')=>`<section class="surface insight-view">
  <button class="text-button" id="back">${ctx.icon('back',17)} Volver al inicio</button>
  <h1>${title}</h1>${lead?`<p class="muted">${lead}</p>`:''}
  <p class="notice" role="alert" data-notice hidden></p><div id="insight-body">${body}</div></section>`;
function open(name,title,lead){
  ctx.display(name);
  ctx.app.innerHTML=shell(title,'<p class="muted">Cargando…</p>',lead);
  ctx.app.querySelector('#back').onclick=()=>ctx.showHome();
  return ctx.app.querySelector('#insight-body');
}
const dateText=value=>value?ctx.examDate(value):'Sin fecha';

// Botones de acceso que se muestran en el inicio.
export function toolsNav(profile){
  return `<nav class="tools" aria-label="Seguimiento">
    <button class="secondary" type="button" data-tool="repaso">${ctx.icon('list',17)} Repaso de errores</button>
    <button class="secondary" type="button" data-tool="estadisticas">${ctx.icon('audio',17)} Mis estadísticas</button>
    <button class="secondary" type="button" data-tool="ranking">${ctx.icon('check',17)} Ranking del grupo</button>
    ${profile.admin?`<button class="secondary" type="button" data-tool="calidad">${ctx.icon('file',17)} Calidad diaria</button>`:''}</nav>`;
}
export function bindTools(root){
  const actions={repaso:showMistakes,estadisticas:showStats,ranking:showGroupRanking,calidad:showQuality};
  root.querySelectorAll('[data-tool]').forEach(button=>button.onclick=()=>void actions[button.dataset.tool]());
}

// 4 · Repaso de errores ----------------------------------------------------------
function clipFor(item){
  const clip=item.source?.clip;
  if(clip?.url) return {...clip,path:clip.url,from:0,to:clip.duration};
  const from=item.question.audio_inicio_segundos,to=item.question.audio_fin_segundos;
  if(item.audio&&Number.isFinite(from)&&Number.isFinite(to)) return {path:item.audio,from,to,start:from,end:to};
  return null;
}
export async function showMistakes(){
  const body=open('repaso','Repaso de errores','Las preguntas que fallaste en tu último intento. Si la respondes bien aquí, sale del mazo.');
  let deck,index=0,score={right:0,wrong:0};
  try{({items:deck}=await ctx.request('/api/repaso'));}
  catch(error){body.innerHTML=`<p class="muted">${esc(error.message)}</p>`;return;}
  const topics=[...new Set(deck.map(item=>item.tema).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'es'));
  let filter='';
  const visible=()=>deck.filter(item=>!filter||item.tema===filter);
  function card(){
    const list=visible();
    if(!list.length){
      body.innerHTML=`<p class="muted">${deck.length?'No quedan preguntas con ese filtro.':'¡No tienes errores pendientes! Resuelve un simulacro y vuelve aquí.'}</p>
        ${score.right+score.wrong?`<p>Sesión de repaso · ${score.right} bien · ${score.wrong} por reforzar.</p>`:''}
        <div class="actions"><button class="secondary" id="reset-deck">Volver a incluir las dominadas</button></div>`;
      body.querySelector('#reset-deck').onclick=async()=>{
        try{await ctx.request('/api/repaso/reiniciar',{method:'POST'});await showMistakes();}catch(error){ctx.notice(error.message);}
      };
      return;
    }
    index=Math.min(index,list.length-1);
    const item=list[index],q=item.question;
    body.innerHTML=`<div class="deck-head">
        ${topics.length?`<label>Tema<select id="deck-topic"><option value="">Todos</option>${topics.map(topic=>`<option ${topic===filter?'selected':''}>${esc(topic)}</option>`).join('')}</select></label>`:''}
        <p class="muted">Pregunta ${index+1} de ${list.length} · ${score.right} bien · ${score.wrong} por reforzar</p></div>
      <article class="surface review-card">
        <p class="muted">${esc(item.title)} · ${dateText(item.fecha)}${item.tema?' · '+esc(item.tema):''} · Pregunta ${q.id}</p>
        <h2>${esc(q.enunciado)}</h2>
        <div class="options deck-options">${q.alternativas.map(option=>`<button class="secondary option" data-letter="${esc(option.letra)}">
          <b>${esc(option.letra)}</b> ${esc(option.texto)}</button>`).join('')}</div>
        <div id="deck-answer" hidden></div>
      </article>
      <div class="actions"><button class="secondary" id="deck-prev" ${index?'':'disabled'}>Anterior</button>
        <button class="secondary" id="deck-skip">Saltar</button>
        <button class="secondary" id="deck-open">Abrir el simulacro</button></div>`;
    const select=body.querySelector('#deck-topic');
    if(select) select.onchange=()=>{filter=select.value;index=0;card();};
    body.querySelector('#deck-prev').onclick=()=>{index=Math.max(0,index-1);card();};
    body.querySelector('#deck-skip').onclick=()=>{index=(index+1)%list.length;card();};
    body.querySelector('#deck-open').onclick=()=>void ctx.openBank(item.examId);
    body.querySelectorAll('[data-letter]').forEach(button=>button.onclick=async()=>{
      const letter=button.dataset.letter,right=letter===q.respuesta_correcta;
      body.querySelectorAll('[data-letter]').forEach(other=>{
        other.disabled=true;
        if(other.dataset.letter===q.respuesta_correcta) other.classList.add('is-correct');
        else if(other===button) other.classList.add('is-wrong');
      });
      score[right?'right':'wrong']++;
      const clip=clipFor(item);
      const answer=body.querySelector('#deck-answer');
      answer.hidden=false;
      answer.innerHTML=`<p class="${right?'deck-right':'deck-wrong'}">${right?'¡Correcto! Sale del mazo.':'Respuesta correcta: '+esc(q.respuesta_correcta)}</p>
        ${item.chosen?`<p class="muted">En el simulacro marcaste ${esc(item.chosen)}.</p>`:''}
        ${item.source?.transcript||item.source?.quote?`<details open><summary>Explicación de la clase</summary><blockquote>${esc(item.source.transcript||item.source.quote)}</blockquote></details>`:''}
        ${ctx.audioPanel('deck',clip,'Escuchar la explicación')}
        <div class="actions"><button id="deck-next">${right?'Siguiente':'Seguir repasando'}</button></div>`;
      if(clip) ctx.bindPlayers([['deck',clip]]);
      answer.querySelector('#deck-next').onclick=()=>{
        if(right){deck=deck.filter(entry=>entry!==item);}
        else index=(index+1)%visible().length;
        card();
      };
      try{await ctx.request('/api/repaso',{method:'POST',data:{examId:item.examId,questionId:q.id,correct:right}});}
      catch(error){ctx.notice(error.message);}
    });
  }
  card();
}

// 5 · Estadísticas por tema ---------------------------------------------------------
export async function showStats(){
  const body=open('estadisticas','Mis estadísticas','Calculadas con tu último intento de cada simulacro.');
  let data;
  try{data=await ctx.request('/api/estadisticas');}
  catch(error){body.innerHTML=`<p class="muted">${esc(error.message)}</p>`;return;}
  if(!data.exams){body.innerHTML='<p class="muted">Todavía no terminaste ningún simulacro con claves. Resuelve uno para ver tus estadísticas.</p>';return;}
  const monthName=key=>{const [y,m]=key.split('-');return new Date(Number(y),Number(m)-1,1).toLocaleDateString('es-PE',{month:'long',year:'numeric'});};
  const table=(rows,label,name=value=>esc(value))=>`<table class="stats-table"><thead><tr><th>${label}</th><th>Simulacros</th><th>Aciertos</th><th>Rendimiento</th></tr></thead>
    <tbody>${rows.map(row=>`<tr><td>${name(row.key)}</td><td>${row.exams}</td><td>${row.correct} / ${row.graded}</td><td>${bar(row.percent)} ${pct(row.percent)}</td></tr>`).join('')}</tbody></table>`;
  body.innerHTML=`<div class="result-counts"><span><b>${data.exams}</b> Simulacros</span><span><b>${data.correct}</b> Aciertos</span>
      <span><b>${pct(data.percent)}</b> Rendimiento global</span></div>
    ${data.weakest.length?`<p class="configuration">Temas para reforzar: <strong>${data.weakest.map(esc).join(', ')}</strong>. Usa «Repaso de errores» con el filtro de tema.</p>`:''}
    <h2>Por tema</h2>${table(data.topics,'Tema')}
    <h2>Por mes</h2>${table(data.months,'Mes',monthName)}`;
}

// 6 · Ranking del grupo -------------------------------------------------------------
export async function showGroupRanking(){
  const body=open('ranking','Ranking del grupo','Primer intento de cada integrante en cada simulacro.');
  let data;
  try{data=await ctx.request('/api/ranking-grupo');}
  catch(error){body.innerHTML=`<p class="muted">${esc(error.message)}</p>`;return;}
  if(!data.overall.length){body.innerHTML='<p class="muted">Aún no hay intentos terminados para comparar.</p>';return;}
  const row=entry=>`<li class="${entry.id===data.me?'me':''}"><strong>Puesto ${entry.place}</strong><span>${esc(entry.name)}${entry.id===data.me?' (tú)':''}</span>
    <span>${pct(entry.percent)}${entry.exams!==undefined?' · '+entry.exams+' simulacros':' · '+entry.correct+' / '+entry.graded}</span></li>`;
  body.innerHTML=`${data.complete?'':'<p class="configuration">En esta PC solo aparecen los intentos sincronizados en ella. El ranking completo se ve en la PC del creador.</p>'}
    <section class="surface rank"><h2>Ranking general</h2><ol>${data.overall.map(row).join('')}</ol></section>
    <h2>Por simulacro</h2>
    ${data.exams.slice(0,30).map(exam=>`<details class="surface rank"><summary>${esc(exam.title)} · ${dateText(exam.fecha)} · ${esc(categories[exam.group]||'')}</summary>
      <ol>${exam.places.map(row).join('')}</ol></details>`).join('')}`;
}

// 3 · Calidad diaria -----------------------------------------------------------------
const statusText={completo:'Completo',claves:'Faltan claves',evidencia:'Falta evidencia',vacio:'Sin preguntas'};
export async function showQuality(){
  const body=open('calidad','Calidad diaria de importaciones','Qué simulacros quedaron al 100% y cuáles necesitan revisión.');
  let data;
  try{data=await ctx.request('/api/calidad');}
  catch(error){body.innerHTML=`<p class="muted">${esc(error.message)}</p>`;return;}
  const chips=item=>[
    item.pendingKeys.length?`Claves pendientes: ${item.pendingKeys.join(', ')}`:'',
    item.pendingText.length?`Texto pendiente: ${item.pendingText.join(', ')}`:'',
    item.pendingAudio.length?`Audio pendiente: ${item.pendingAudio.join(', ')}`:''].filter(Boolean);
  body.innerHTML=`<div class="result-counts"><span><b>${data.today.imported}</b> Importados hoy</span><span><b>${data.today.complete}</b> Completos hoy</span>
      <span><b>${data.totals.complete} / ${data.totals.exams}</b> Simulacros completos</span>
      <span><b>${data.totals.verified} / ${data.totals.questions}</b> Preguntas verificadas</span></div>
    <div class="quality-list">${data.items.map(item=>`<article class="surface quality-card status-${item.status}">
      <div><h2>${esc(item.title)}</h2>
        <p class="muted">${esc(categories[item.group]||'')} · Examen ${dateText(item.fecha)} · Importado ${dateText(item.imported)}${item.seconds?' · Procesado en '+Math.round(item.seconds/60)+' min':''}</p>
        <p><span class="status-tag">${statusText[item.status]}</span> Claves ${item.keys}/${item.total} · Verificadas ${item.verified}/${item.total} · Ranking ${item.ranking?item.ranking+' puestos':'no detectado'}</p>
        ${chips(item).map(text=>`<p class="muted">${esc(text)}</p>`).join('')}</div>
      <div class="actions">${item.status==='completo'?'':`<button data-fix="${item.id}" data-focus="${item.firstPending??''}">Revisar</button>`}
        <button class="secondary" data-open="${item.id}">Abrir</button></div></article>`).join('')||'<p class="muted">Todavía no hay simulacros importados.</p>'}</div>`;
  body.querySelectorAll('[data-fix]').forEach(button=>button.onclick=()=>void ctx.openReview(button.dataset.fix,button.dataset.focus?Number(button.dataset.focus):undefined));
  body.querySelectorAll('[data-open]').forEach(button=>button.onclick=()=>void ctx.openBank(button.dataset.open));
}

// 1 · Bandeja automática (panel del creador en el inicio) ----------------------------
export function inboxSection(){
  return `<section class="surface flow inbox-panel" id="inbox-panel"><h2>Bandeja automática</h2>
    <p class="configuration" id="inbox-status">Comprobando la bandeja…</p>
    <ul class="plain-list" id="inbox-waiting"></ul><ul class="plain-list inbox-events" id="inbox-events"></ul>
    <div class="actions"><button class="secondary" type="button" id="inbox-scan">Revisar ahora</button>
      <button class="secondary" type="button" id="inbox-copy">Copiar ruta de la carpeta</button></div></section>`;
}
let inboxTimer;
export function setupInbox(onActivity){
  clearInterval(inboxTimer);
  const panel=ctx.app.querySelector('#inbox-panel');
  if(!panel) return;
  let lastEvent='';
  const render=data=>{
    const status=panel.querySelector('#inbox-status');
    if(!status) return;
    status.innerHTML=data.enabled?`Deja el MP4 y el PDF del día en <code>${esc(data.folder)}</code>. Para otros tipos usa sus carpetas: ${data.folders.map(folder=>esc(folder.label)).join(', ')}. Si dejas varias clases a la vez, pon la fecha en los nombres (por ejemplo 20.02.24).`:
      'La bandeja automática funciona en la aplicación de escritorio del creador.';
    panel.querySelector('#inbox-scan').hidden=!data.enabled;
    panel.querySelector('#inbox-waiting').innerHTML=data.waiting.map(name=>`<li>En espera · ${esc(name)}</li>`).join('');
    panel.querySelector('#inbox-events').innerHTML=data.events.slice(0,5).map(event=>`<li class="${event.level==='error'?'danger-text':''}">${new Date(event.at).toLocaleString('es-PE')} · ${esc(event.text)}</li>`).join('');
    if(data.events[0]?.at&&data.events[0].at!==lastEvent){
      if(lastEvent) onActivity?.();
      lastEvent=data.events[0].at;
    }
    panel.querySelector('#inbox-copy').onclick=async()=>{
      try{await navigator.clipboard.writeText(data.folder);ctx.notice('Ruta copiada. Pégala en el Explorador de archivos.');}
      catch{ctx.notice('Ruta de la bandeja: '+data.folder);}
    };
  };
  const refresh=async(method='GET')=>{
    try{render(await ctx.request('/api/bandeja',{method}));}
    catch(error){const status=panel.querySelector('#inbox-status');if(status) status.textContent=error.message;}
  };
  panel.querySelector('#inbox-scan').onclick=()=>void refresh('POST');
  void refresh();
  inboxTimer=setInterval(()=>{if(!panel.isConnected){clearInterval(inboxTimer);return;}void refresh();},20000);
}

// 7 · Avisos de simulacros nuevos ----------------------------------------------------
let announced=null;
export function newBanner(rows){
  const fresh=rows.filter(row=>row.nuevo);
  const box=ctx.app.querySelector('#new-banner');
  if(box){
    box.hidden=!fresh.length;
    const byGroup=Object.entries(Object.groupBy?Object.groupBy(fresh,row=>row.group):fresh.reduce((map,row)=>((map[row.group]||=[]).push(row),map),{}));
    box.innerHTML=fresh.length?`<strong>${fresh.length===1?'Hay un simulacro nuevo':'Hay '+fresh.length+' simulacros nuevos'}</strong>
      <span>${byGroup.map(([group,list])=>esc(categories[group])+' · '+list.length).join(' · ')}</span>
      <span class="actions">${'Notification' in window&&Notification.permission==='default'?'<button class="secondary" type="button" id="notify-on">Activar avisos</button>':''}
      <button class="secondary" type="button" id="seen-all">Marcar como vistos</button></span>`:'';
    const on=box.querySelector('#notify-on');
    if(on) on.onclick=async()=>{await Notification.requestPermission().catch(()=>{});newBanner(rows);};
    const all=box.querySelector('#seen-all');
    if(all) all.onclick=async()=>{
      try{await ctx.request('/api/vistos',{method:'POST',data:{ids:fresh.map(row=>row.id)}});for(const row of fresh) row.nuevo=false;ctx.refresh();}
      catch(error){ctx.notice(error.message);}
    };
  }
  // Aviso del navegador solo para los que aparecen mientras la app está abierta.
  const ids=new Set(fresh.map(row=>row.id));
  if(announced&&'Notification' in window&&Notification.permission==='granted'){
    for(const row of fresh) if(!announced.has(row.id)){
      try{new Notification('SIMULA-GO · simulacro nuevo',{body:row.title+' ('+categories[row.group]+')',icon:'/simula-go-192.png'});}catch{}
    }
  }
  announced=ids;
}
export function markSeen(id){
  return ctx.request('/api/vistos',{method:'POST',data:{ids:[id]}}).catch(()=>{});
}
export function resetAnnouncements(){announced=null;}
