// Informes derivados del repositorio: calidad diaria, repaso de errores,
// estadísticas por tema y ranking del grupo. Funciones puras sobre los registros
// y el avance guardado, para poder probarlas sin servidor.
import {grade,scaleFor} from '../public/quiz.js';
import {normalizeMeta,inferMeta,reviewSummary} from './review.mjs';

const metaOf=row=>normalizeMeta(row.meta||inferMeta(row.exam?.titulo_simulacro||''));
const scaleOf=row=>scaleFor(row.group,row.exam.preguntas.length);
const dayOf=row=>metaOf(row).fecha||String(row.created||row.updated||'').slice(0,10);

// 3 · Calidad diaria: qué simulacros importados tienen evidencia pendiente.
export function qualityReport(rows){
  const items=rows.filter(row=>!row.deleted&&row.exam).map(row=>{
    const summary=reviewSummary(row);
    const meta=metaOf(row);
    const keys=summary.total-summary.key.length;
    const pending=summary.key.length+summary.text.length+summary.audio.length;
    return {id:row.id,title:row.exam.titulo_simulacro,group:row.group,fecha:meta.fecha,tema:meta.tema,
      imported:String(row.created||row.updated||'').slice(0,10),total:summary.total,keys,
      pendingKeys:summary.key,pendingText:summary.text,pendingAudio:summary.audio,verified:summary.verified,
      ranking:summary.ranking,seconds:row.processing?.timings?.total??null,
      status:summary.total===0?'vacio':pending===0?'completo':summary.key.length?'claves':'evidencia',
      firstPending:summary.key[0]??summary.text[0]??summary.audio[0]??null};
  }).sort((a,b)=>b.imported.localeCompare(a.imported)||(b.fecha||'').localeCompare(a.fecha||''));
  const today=new Date().toISOString().slice(0,10);
  const todays=items.filter(item=>item.imported===today);
  return {items,today:{date:today,imported:todays.length,complete:todays.filter(item=>item.status==='completo').length},
    totals:{exams:items.length,complete:items.filter(item=>item.status==='completo').length,
      questions:items.reduce((sum,item)=>sum+item.total,0),verified:items.reduce((sum,item)=>sum+item.verified,0)}};
}

// Último intento terminado de cada simulacro (o el primero, para el ranking).
const pick=(attempts,which)=>attempts?.length?(which==='first'?attempts[0]:attempts.at(-1)):null;

// 4 · Repaso de errores: preguntas falladas u omitidas en el último intento y aún no dominadas.
export function mistakeDeck(rows,progress,mastered=new Set()){
  const deck=[];
  for(const row of rows){
    if(row.deleted||!row.exam) continue;
    const attempt=pick(progress.get(row.id)?.attempts,'last');
    if(!attempt) continue;
    const report=grade(row.exam.preguntas,attempt.answers,{scale:scaleOf(row)});
    for(const {question,chosen,correct} of report.items){
      if(correct!==false) continue;
      if(mastered.has(row.id+':'+question.id)) continue;
      const source=row.sources?.[question.id]||null;
      deck.push({examId:row.id,title:row.exam.titulo_simulacro,group:row.group,fecha:metaOf(row).fecha,tema:metaOf(row).tema,
        question:{id:question.id,enunciado:question.enunciado,alternativas:question.alternativas,respuesta_correcta:question.respuesta_correcta,
          audio_inicio_segundos:question.audio_inicio_segundos,audio_fin_segundos:question.audio_fin_segundos},
        chosen:chosen||'',source:source?{kind:source.kind,transcript:source.transcript||'',quote:source.quote||'',clip:source.clip||null}:null,
        audio:row.assets?.includes('audio')?'/api/exams/'+row.id+'/audio':null});
    }
  }
  return deck.sort((a,b)=>(b.fecha||'').localeCompare(a.fecha||'')||a.question.id-b.question.id);
}

// 5 · Estadísticas por tema y por mes (último intento de cada simulacro).
export function topicStats(rows,progress){
  const topics=new Map(),months=new Map();
  let exams=0,correct=0,graded=0;
  for(const row of rows){
    if(row.deleted||!row.exam) continue;
    const attempt=pick(progress.get(row.id)?.attempts,'last');
    if(!attempt) continue;
    const report=grade(row.exam.preguntas,attempt.answers,{scale:scaleOf(row)});
    if(!report.graded) continue;
    const meta=metaOf(row),tema=meta.tema||'Sin tema',month=(meta.fecha||dayOf(row)).slice(0,7);
    exams++;correct+=report.correct;graded+=report.graded;
    for(const [map,key] of [[topics,tema],[months,month]]){
      const entry=map.get(key)||{key,exams:0,correct:0,graded:0};
      entry.exams++;entry.correct+=report.correct;entry.graded+=report.graded;
      map.set(key,entry);
    }
  }
  const finish=entry=>({...entry,percent:entry.graded?Math.round(entry.correct/entry.graded*100):null});
  const byTopic=[...topics.values()].map(finish).sort((a,b)=>a.percent-b.percent||a.key.localeCompare(b.key,'es'));
  return {exams,correct,graded,percent:graded?Math.round(correct/graded*100):null,
    topics:byTopic,months:[...months.values()].map(finish).sort((a,b)=>a.key.localeCompare(b.key)),
    weakest:byTopic.filter(entry=>entry.graded>=5).slice(0,3).map(entry=>entry.key)};
}

// 6 · Ranking del grupo: primer intento de cada integrante (el que mide sin repetir).
export function groupRanking(rows,members){
  const perExam=[],totals=new Map(members.map(({profile})=>[profile.id,{id:profile.id,name:profile.name,exams:0,correct:0,graded:0,points:0}]));
  for(const row of rows){
    if(row.deleted||!row.exam) continue;
    const scale=scaleOf(row),places=[];
    for(const {profile,progress} of members){
      const attempt=pick(progress.get(row.id)?.attempts,'first');
      if(!attempt) continue;
      const report=grade(row.exam.preguntas,attempt.answers,{scale});
      if(!report.graded) continue;
      places.push({id:profile.id,name:profile.name,correct:report.correct,graded:report.graded,percent:report.percent,
        points:report.points});
      const total=totals.get(profile.id);
      total.exams++;total.correct+=report.correct;total.graded+=report.graded;
    }
    if(!places.length) continue;
    places.sort((a,b)=>b.percent-a.percent||b.correct-a.correct||a.name.localeCompare(b.name,'es'));
    places.forEach((entry,index)=>{entry.place=index&&places[index-1].percent===entry.percent&&places[index-1].correct===entry.correct?places[index-1].place:index+1;});
    perExam.push({id:row.id,title:row.exam.titulo_simulacro,group:row.group,fecha:metaOf(row).fecha,places});
  }
  const overall=[...totals.values()].filter(entry=>entry.exams).map(entry=>({...entry,percent:Math.round(entry.correct/entry.graded*100)}))
    .sort((a,b)=>b.percent-a.percent||b.exams-a.exams||a.name.localeCompare(b.name,'es'));
  overall.forEach((entry,index)=>{entry.place=index&&overall[index-1].percent===entry.percent?overall[index-1].place:index+1;});
  return {overall,exams:perExam.sort((a,b)=>(b.fecha||'').localeCompare(a.fecha||''))};
}
