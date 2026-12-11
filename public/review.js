// Editor de revisión de evidencia (solo creador).
// Muestra juntos el cuestionario, la transcripción con marcas de tiempo y el reproductor de la grabación,
// y permite fijar la clave comprobada, el pasaje literal y el inicio y fin del recorte.
import {timeLabel} from './quiz.js';

const LETTERS=['A','B','C','D','E','F','G','H','I','J'];
const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const fold=text=>String(text||'').normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();

export function parseClock(value){
  const text=String(value??'').trim().replace(',','.');
  if(!text) return null;
  if(!/^\d+(?::\d{1,2}){0,2}(?:\.\d+)?$/.test(text)) return NaN;
  return text.split(':').reduce((total,part)=>total*60+Number(part),0);
}
export function clockLabel(seconds){
  if(!Number.isFinite(seconds)) return '';
  const tenths=Math.round(seconds*10)/10;
  const whole=Math.floor(tenths),fraction=Math.round((tenths-whole)*10);
  return timeLabel(whole)+(fraction?'.'+fraction:'');
}
const statusLabel={verificado:'Verificado',automatico:'Automático',pendiente:'Pendiente'};
const chip=(label,state)=>`<span class="chip chip-${state}" title="${label}: ${statusLabel[state]}">${label}</span>`;

export async function showReview(ctx,id,{focus}={}){
  const {app,request,icon,display,notice,onBack}=ctx;
  display('review');
  app.innerHTML='<p class="muted">Cargando la revisión…</p>';
  let data;
  try{data=await request('/api/exams/'+id+'/revision');}
  catch(error){onBack(error.message);return;}
  let selected=focus??data.exam.preguntas.find(q=>data.status[q.id].key==='pendiente'||data.status[q.id].audio==='pendiente'||data.status[q.id].text==='pendiente')?.id??data.exam.preguntas[0]?.id;
  let onlyPending=false,dirty=false;
  const audio=data.audio?new Audio(data.audio):null;
  if(audio) audio.preload='metadata';
  let stopAt=null;
  if(audio) audio.addEventListener('timeupdate',()=>{
    if(stopAt!==null&&audio.currentTime>=stopAt){audio.pause();stopAt=null;}
    const now=app.querySelector('#rv-now');
    if(now) now.textContent=clockLabel(audio.currentTime);
  });
  ctx.setRelease(()=>{audio?.pause();if(audio){audio.removeAttribute('src');audio.load();}});
  const play=(from,to)=>{
    if(!audio) return;
    stopAt=Number.isFinite(to)?to:null;
    audio.currentTime=Math.max(0,from);
    audio.playbackRate=Number(app.querySelector('#rv-speed')?.value||1);
    audio.play().catch(()=>notice('No se pudo reproducir la grabación.'));
  };

  function summaryLine(){
    const s=data.summary;
    const list=(label,ids)=>ids.length?`<li><strong>${label}:</strong> ${ids.join(', ')}</li>`:`<li><strong>${label}:</strong> completo</li>`;
    return `<ul class="plain-list review-summary">${list('Claves pendientes',s.key)}${list('Texto pendiente',s.text)}${list('Audio pendiente',s.audio)}
      <li><strong>Preguntas con las tres evidencias verificadas:</strong> ${s.verified} de ${s.total}</li>
      ${s.conflicts?.length?`<li><strong>Claves en conflicto entre fuentes:</strong> ${s.conflicts.join(', ')}</li>`:''}
      <li><strong>Ranking:</strong> ${s.ranking?s.ranking+' puestos':'pendiente'}</li></ul>
      ${s.key.length||s.text.length||s.audio.length||s.conflicts?.length?`<div class="actions"><button class="secondary" type="button" id="rv-deep">${icon('refresh',16)} Revisión minuciosa para completar al 100%</button></div>
      <p class="muted">Vuelve a analizar la clase: busca entre preguntas vecinas y en toda la clase, contrasta cada clave con dos fuentes independientes (clave escrita, explicación de la docente y repaso final) y, si está configurado, consulta al agente. Lo que confirme se marca como verificado.</p>`:''}`;
  }
  function processingLine(){
    const p=data.processing;
    if(!p) return '';
    const t=p.timings||{},g=p.segments||{};
    return `<details class="processing"><summary>Último procesamiento · ${new Date(p.at).toLocaleString('es-PE')}</summary>
      <p class="muted">Lectura ${t.lectura??'—'} s · Extracción ${t.extraccion??'—'} s · Transcripción ${t.transcripcion??'—'} s · Análisis ${t.analisis??'—'} s · Total ${t.total??'—'} s</p>
      <p class="muted">Tramos: ${g.total??0} con texto · ${g.reused??0} reutilizados de caché · ${g.fresh??0} nuevos · ${g.failed??0} fallidos · ${g.gaps??0} intervalos sin texto · motor ${esc(p.engine||'')}</p></details>`;
  }
  function render(){
    const questions=data.exam.preguntas;
    const visible=questions.filter(q=>!onlyPending||Object.values(data.status[q.id]).some(value=>value==='pendiente'));
    app.innerHTML=`<div class="question-top"><div><button class="text-button" id="rv-back">${icon('back',17)} Volver</button>
      <p class="muted">Revisión de evidencia · solo creador</p><h1>${esc(data.title)}</h1></div>
      <div class="actions"><button class="secondary" id="rv-open">Abrir simulacro</button></div></div>
      <p class="notice" role="alert" data-notice hidden></p>
      <section class="surface review-head">${summaryLine()}${processingLine()}</section>
      <div class="review-layout">
        <aside class="surface review-index"><label class="inline-check"><input type="checkbox" id="rv-pending" ${onlyPending?'checked':''}> Solo pendientes</label>
          <ol class="plain-list">${visible.map(q=>{const st=data.status[q.id];return `<li><button class="review-pick ${q.id===selected?'active':''}" data-pick="${q.id}">
            <span>Pregunta ${q.id}</span><span class="chips">${chip('Clave',st.key)}${chip('Texto',st.text)}${chip('Audio',st.audio)}</span></button></li>`;}).join('')}
            <li><button class="review-pick ${selected==='ranking'?'active':''}" data-pick="ranking"><span>Ranking</span></button></li></ol></aside>
        <section class="surface review-editor" id="rv-editor">${selected==='ranking'?rankingForm():questionForm(questions.find(q=>q.id===selected))}</section>
      </div>
      ${data.history?.length?`<details class="surface"><summary>Historial de correcciones (${data.history.length})</summary><ul class="plain-list">${data.history.slice().reverse().map(item=>
        `<li class="muted">${new Date(item.at).toLocaleString('es-PE')} · ${esc(item.by)} · ${item.question?'Pregunta '+item.question+' · '+esc((item.fields||[]).join(', ')):'Ranking '+esc(item.ranking)}</li>`).join('')}</ul></details>`:''}`;
    bind();
  }
  function neighbours(q){
    const start=q?.audio_inicio_segundos,end=q?.audio_fin_segundos;
    if(Number.isFinite(start)&&Number.isFinite(end)) return data.segments.filter(row=>row.end>=start-45&&row.start<=end+45);
    return [];
  }
  function segmentRows(rows,q){
    const inside=row=>Number.isFinite(q?.audio_inicio_segundos)&&row.start<q.audio_fin_segundos&&row.end>q.audio_inicio_segundos;
    return rows.map(row=>`<li class="segment ${inside(row)?'inside':''}"><button type="button" class="text-button mono" data-seg-play="${row.start}">${clockLabel(row.start)}</button>
      <span>${esc(row.text)}</span><span class="segment-actions"><button type="button" class="text-button" data-seg-start="${row.start}">Inicio</button>
      <button type="button" class="text-button" data-seg-end="${row.end}">Fin</button><button type="button" class="text-button" data-seg-add="${esc(row.text)}">+ pasaje</button></span></li>`).join('');
  }
  function questionForm(q){
    if(!q) return '<p class="muted">Selecciona una pregunta.</p>';
    const source=data.sources?.[q.id]||{},st=data.status[q.id],verified=source.verified||{};
    const clip=source.clip;
    return `<form id="rv-form" class="fields">
      <h2>Pregunta ${q.id}</h2>
      ${source.manual?`<p class="muted">Corregida a mano por ${esc(source.manual.by)} · ${new Date(source.manual.at).toLocaleString('es-PE')} · ${esc(source.manual.fields.join(', '))}</p>`:''}
      <label>Enunciado<textarea name="enunciado" rows="3">${esc(q.enunciado)}</textarea></label>
      ${q.alternativas.map(option=>`<label class="alt-edit"><span class="letter">${option.letra}</span><input name="alt-${option.letra}" value="${esc(option.texto)}"></label>`).join('')}
      ${source.estimated?.length?`<p class="notice">Segunda revisión: ${esc(source.estimated.map(part=>({key:'clave',text:'texto',audio:'audio'})[part]).join(', '))} completado${source.estimated.length>1?'s':''} por estimación${source.agent?' (agente, confianza '+esc(source.agent)+')':''}. Confírmalo marcando las casillas.</p>`:''}
      ${st.conflict?`<p class="notice">Las fuentes no coinciden en la clave: ${esc((st.conflict.key||[]).join(' / '))}. Escucha el tramo y fija la correcta.</p>`:''}
      ${st.auto&&Object.values(st.auto).some(Boolean)?`<p class="muted">Confirmado por verificación cruzada (dos fuentes coinciden): ${esc(Object.entries(st.auto).filter(([,on])=>on).map(([part])=>({key:'clave',text:'texto',audio:'audio'})[part]).join(', '))}.</p>`:''}
      <fieldset class="review-block"><legend>Clave ${chip(statusLabel[st.key],st.key)}</legend>
        <div class="import-fields"><label>Alternativa correcta<select name="respuesta_correcta"><option value="">Pendiente</option>
          ${q.alternativas.map(option=>`<option ${option.letra===q.respuesta_correcta?'selected':''}>${option.letra}</option>`).join('')}</select></label>
        <label>Fuente de la clave<select name="keySource"><option value="">Sin indicar</option>${Object.entries(data.keySources).map(([key,label])=>
          `<option value="${key}" ${source.keySource===key?'selected':''}>${esc(label)}</option>`).join('')}</select></label></div>
        <label class="inline-check"><input type="checkbox" name="v-key" ${verified.key?'checked':''}> Clave cotejada con la fuente</label></fieldset>
      <fieldset class="review-block"><legend>Texto de la clase ${chip(statusLabel[st.text],st.text)}</legend>
        <label>Pasaje literal (palabras de la docente)<textarea name="transcript" rows="6">${esc(source.transcript||'')}</textarea></label>
        ${source.pdfNote?`<details><summary>Sustento de la diapositiva (separado de la alternativa)</summary><blockquote>${esc(source.pdfNote)}</blockquote></details>`:''}
        <label>Resumen del sustento (opcional)<textarea name="explicacion_detallada" rows="3">${esc(q.explicacion_detallada||'')}</textarea></label>
        <label class="inline-check"><input type="checkbox" name="v-text" ${verified.text?'checked':''}> El texto coincide con el audio</label></fieldset>
      <fieldset class="review-block"><legend>Recorte de voz ${chip(statusLabel[st.audio],st.audio)}</legend>
        ${data.audio?`<div class="import-fields"><label>Inicio (mm:ss)<input name="start" value="${clockLabel(q.audio_inicio_segundos)}" inputmode="decimal"></label>
          <label>Fin (mm:ss)<input name="end" value="${clockLabel(q.audio_fin_segundos)}" inputmode="decimal"></label></div>
          <div class="actions nudges">
            <button type="button" class="secondary" data-nudge="start:-1">Inicio −1 s</button><button type="button" class="secondary" data-nudge="start:1">Inicio +1 s</button>
            <button type="button" class="secondary" data-nudge="end:-1">Fin −1 s</button><button type="button" class="secondary" data-nudge="end:1">Fin +1 s</button>
            <button type="button" class="secondary" data-now="start">Inicio = posición actual</button><button type="button" class="secondary" data-now="end">Fin = posición actual</button></div>
          <div class="actions"><button type="button" data-listen="range">${icon('play',16)} Escuchar recorte</button>
            <button type="button" class="secondary" data-listen="start">Primeros 6 s</button><button type="button" class="secondary" data-listen="end">Últimos 6 s</button>
            <button type="button" class="secondary" data-listen="pause">Pausar</button>
            <span class="muted">Posición <span id="rv-now" class="mono">0:00</span></span>
            <label class="speed">Velocidad<select id="rv-speed">${[1,1.25,1.5,2,2.5].map(rate=>`<option value="${rate}">${rate}×</option>`).join('')}</select></label></div>
          <label class="inline-check"><input type="checkbox" name="clear-audio"> Quitar el recorte de esta pregunta</label>`:
          clip?'<p class="muted">Usa el extracto verificado incluido en la aplicación. Adjunta la grabación original para editar los límites.</p>':
          '<p class="muted">Este simulacro no conserva la grabación. Adjúntala desde «Abrir simulacro» para fijar recortes.</p>'}
        <label class="inline-check"><input type="checkbox" name="v-audio" ${verified.audio?'checked':''}> El recorte empieza en la pregunta e incluye toda la explicación</label></fieldset>
      <div class="actions"><button type="submit">Guardar corrección</button><button type="button" class="secondary" id="rv-next">Siguiente pendiente</button></div>
      ${data.segments.length?`<fieldset class="review-block"><legend>Transcripción con marcas de tiempo</legend>
        <label>Buscar en la clase<input id="rv-search" placeholder="Palabras del enunciado, número o nombre"></label>
        <ol class="plain-list segments" id="rv-segments">${segmentRows(neighbours(q),q)||'<li class="muted">Busca un texto para ubicar la explicación.</li>'}</ol></fieldset>`:
        '<p class="muted">No hay transcripción guardada para esta clase.</p>'}
    </form>`;
  }
  function rankingForm(){
    const r=data.ranking||{entries:[],basis:'aciertos'};
    const rows=[1,2,3,4,5].map(place=>r.entries.find(row=>row.place===place)||{place,name:'',score:null,points:null});
    return `<form id="rv-rank" class="fields"><h2>Ranking anunciado por la docente</h2>
      ${r.manual?`<p class="muted">Corregido a mano · ${new Date(r.manual.at).toLocaleString('es-PE')}</p>`:''}
      <p class="muted">Registra solo lo que la docente anunció. Deja vacío lo que no se escuche con claridad.</p>
      <div class="import-fields"><label>Unidad anunciada<select name="basis"><option value="aciertos" ${r.basis!=='nota'?'selected':''}>Aciertos</option>
        <option value="nota" ${r.basis==='nota'?'selected':''}>Nota</option></select></label>
        <label>Escala de la nota<select name="scaleMax"><option value="">Desconocida</option><option value="20" ${r.scaleMax===20?'selected':''}>/20</option>
        <option value="100" ${r.scaleMax===100?'selected':''}>/100</option></select></label></div>
      <table class="rank-table"><thead><tr><th>Puesto</th><th>Nombre</th><th>Aciertos</th><th>Nota</th></tr></thead><tbody>
        ${rows.map(row=>`<tr><td>${row.place}</td><td><input name="name-${row.place}" value="${esc(row.name)}" maxlength="80"></td>
          <td><input name="score-${row.place}" value="${row.score??''}" inputmode="numeric" size="4"></td>
          <td><input name="points-${row.place}" value="${row.points??''}" inputmode="decimal" size="5"></td></tr>`).join('')}</tbody></table>
      ${data.audio?`<div class="import-fields"><label>Inicio del ranking (mm:ss)<input name="start" value="${clockLabel(r.at)}"></label>
        <label>Fin (mm:ss)<input name="end" value="${clockLabel(r.end)}"></label></div>
        <div class="actions"><button type="button" class="secondary" data-rank-listen>${icon('play',16)} Escuchar intervalo</button>
        <button type="button" class="secondary" data-listen="pause">Pausar</button><span class="muted">Posición <span id="rv-now" class="mono">0:00</span></span></div>`:''}
      <div class="actions"><button type="submit">Guardar ranking</button></div>
      ${data.segments.length?`<label>Buscar en la clase<input id="rv-search" placeholder="ranking, primer puesto, nombre…"></label>
        <ol class="plain-list segments" id="rv-segments">${segmentRows(data.segments.filter(row=>Number.isFinite(r.at)?row.end>=r.at-30&&row.start<=(r.end??r.at+60)+30:row.start>=(data.duration||0)-600),null)}</ol>`:''}
    </form>`;
  }
  function field(name){return app.querySelector('[name="'+name+'"]');}
  function bindSegments(q){
    const list=app.querySelector('#rv-segments');
    if(!list) return;
    list.onclick=event=>{
      const button=event.target.closest('button');
      if(!button) return;
      if(button.dataset.segPlay) play(Number(button.dataset.segPlay));
      if(button.dataset.segStart&&field('start')){field('start').value=clockLabel(Number(button.dataset.segStart));dirty=true;}
      if(button.dataset.segEnd&&field('end')){field('end').value=clockLabel(Number(button.dataset.segEnd));dirty=true;}
      if(button.dataset.segAdd&&field('transcript')){
        const area=field('transcript');
        area.value=(area.value?area.value+' ':'')+button.dataset.segAdd;dirty=true;
      }
    };
    const search=app.querySelector('#rv-search');
    if(search) search.oninput=()=>{
      const words=fold(search.value).split(/\s+/).filter(word=>word.length>2);
      if(!words.length){list.innerHTML=segmentRows(q?neighbours(q):[],q);return;}
      const found=data.segments.filter(row=>{const text=fold(row.text);return words.every(word=>text.includes(word));}).slice(0,60);
      list.innerHTML=segmentRows(found,q)||'<li class="muted">Sin coincidencias.</li>';
    };
  }
  function bind(){
    app.querySelector('#rv-back').onclick=()=>{if(!dirty||confirm('Hay cambios sin guardar. ¿Salir?')) onBack();};
    app.querySelector('#rv-open').onclick=()=>ctx.openBank(id);
    const deep=app.querySelector('#rv-deep');
    if(deep) deep.onclick=()=>{if(!dirty||confirm('Hay cambios sin guardar. ¿Continuar?')) ctx.deepReview?.(data.title);};
    app.querySelector('#rv-pending').onchange=event=>{onlyPending=event.target.checked;render();};
    app.querySelectorAll('[data-pick]').forEach(button=>button.onclick=()=>{
      if(dirty&&!confirm('Hay cambios sin guardar. ¿Cambiar de pregunta?')) return;
      dirty=false;
      selected=button.dataset.pick==='ranking'?'ranking':Number(button.dataset.pick);render();
    });
    app.querySelectorAll('[data-listen="pause"]').forEach(button=>button.onclick=()=>{audio?.pause();stopAt=null;});
    const editor=app.querySelector('#rv-editor');
    editor.addEventListener('input',event=>{if(event.target.id!=='rv-search') dirty=true;});
    if(selected==='ranking') return bindRanking();
    const q=data.exam.preguntas.find(item=>item.id===selected);
    bindSegments(q);
    const times=()=>({start:parseClock(field('start')?.value),end:parseClock(field('end')?.value)});
    app.querySelectorAll('[data-nudge]').forEach(button=>button.onclick=()=>{
      const [which,delta]=button.dataset.nudge.split(':');
      const value=times()[which];
      if(!Number.isFinite(value)) return;
      const next=Math.max(0,value+Number(delta));
      field(which).value=clockLabel(next);dirty=true;
      play(which==='start'?next:Math.max(0,next-4),which==='start'?next+5:next);
    });
    app.querySelectorAll('[data-now]').forEach(button=>button.onclick=()=>{if(audio){field(button.dataset.now).value=clockLabel(audio.currentTime);dirty=true;}});
    app.querySelectorAll('[data-listen]').forEach(button=>{
      if(button.dataset.listen==='pause') return;
      button.onclick=()=>{
        const {start,end}=times();
        if(!Number.isFinite(start)||!Number.isFinite(end)) return notice('Indica inicio y fin en formato mm:ss.');
        if(button.dataset.listen==='range') play(start,end);
        if(button.dataset.listen==='start') play(start,Math.min(end,start+6));
        if(button.dataset.listen==='end') play(Math.max(start,end-6),end);
      };
    });
    app.querySelector('#rv-next').onclick=()=>{
      const list=data.exam.preguntas;
      const index=list.findIndex(item=>item.id===selected);
      const next=[...list.slice(index+1),...list.slice(0,index)].find(item=>Object.values(data.status[item.id]).some(value=>value==='pendiente'));
      if(next&&(!dirty||confirm('Hay cambios sin guardar. ¿Continuar?'))){dirty=false;selected=next.id;render();}
    };
    app.querySelector('#rv-form').onsubmit=async event=>{
      event.preventDefault();
      const changes={enunciado:field('enunciado').value,
        alternativas:q.alternativas.map(option=>({letra:option.letra,texto:field('alt-'+option.letra).value})),
        respuesta_correcta:field('respuesta_correcta').value,keySource:field('keySource').value,
        transcript:field('transcript').value,explicacion_detallada:field('explicacion_detallada').value,
        verified:{key:field('v-key').checked,text:field('v-text').checked,audio:field('v-audio').checked}};
      if(field('clear-audio')?.checked) changes.audio=null;
      else if(field('start')){
        const {start,end}=times();
        if(start!==null||end!==null){
          if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start) return notice('Revisa el inicio y el fin del recorte.');
          if(start!==q.audio_inicio_segundos||end!==q.audio_fin_segundos) changes.audio={start,end};
        }
      }
      const button=event.submitter;
      if(button) button.disabled=true;
      try{
        const result=await request('/api/exams/'+id+'/revision/'+q.id,{method:'PATCH',data:changes});
        const index=data.exam.preguntas.findIndex(item=>item.id===q.id);
        data.exam.preguntas[index]=result.question;
        data.sources={...data.sources,[q.id]:result.source};
        data.status[q.id]=result.status;
        data.summary=result.summary;
        data.history=[...(data.history||[]),{at:new Date().toISOString(),by:'creador',question:q.id,fields:Object.keys(changes)}];
        dirty=false;
        render();
        notice('Corrección guardada en la pregunta '+q.id+'.');
      }catch(error){notice(error.message);}
      finally{if(button?.isConnected) button.disabled=false;}
    };
  }
  function bindRanking(){
    bindSegments(null);
    const rank=app.querySelector('#rv-rank');
    const listen=app.querySelector('[data-rank-listen]');
    if(listen) listen.onclick=()=>{
      const start=parseClock(field('start').value),end=parseClock(field('end').value);
      if(Number.isFinite(start)) play(start,Number.isFinite(end)?end:start+60);
    };
    rank.onsubmit=async event=>{
      event.preventDefault();
      const entries=[1,2,3,4,5].map(place=>({place,name:field('name-'+place).value.trim(),
        score:field('score-'+place).value.trim(),points:field('points-'+place).value.trim().replace(',','.')}))
        .filter(row=>row.name||row.score||row.points);
      const start=field('start')?parseClock(field('start').value):null,end=field('end')?parseClock(field('end').value):null;
      if(Number.isNaN(start)||Number.isNaN(end)) return notice('Revisa el formato de los tiempos del ranking.');
      try{
        const {ranking}=await request('/api/exams/'+id+'/revision/ranking',{method:'PUT',
          data:{ranking:entries.length?{entries,basis:field('basis').value,scaleMax:field('scaleMax').value,start,end}:null}});
        data.ranking=ranking;
        data.summary={...data.summary,ranking:ranking?.entries?.length||0};
        dirty=false;
        render();
        notice('Ranking guardado.');
      }catch(error){notice(error.message);}
    };
  }
  render();
}
