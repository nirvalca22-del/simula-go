import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {makeServer} from '../server/index.mjs';
import {grade,scaleFor,placement,JNJ_RULE} from '../public/quiz.js';
import {inferMeta,normalizeMeta,applyQuestionReview,applyRankingReview,preserveManual} from '../server/review.mjs';
import {JobError} from '../server/schema.mjs';

const letters=['A','B','C','D'];
const makeQuestions=(count,keyed=true)=>Array.from({length:count},(_,i)=>({
  id:i+1,enunciado:'Pregunta número '+(i+1)+' sobre un tema jurídico concreto.',
  alternativas:letters.map(letra=>({letra,texto:'Alternativa '+letra+' de la pregunta '+(i+1)})),
  respuesta_correcta:keyed?'A':'',explicacion_detallada:'',audio_inicio_segundos:null,audio_fin_segundos:null
}));
const answersFor=(questions,right)=>Object.fromEntries(questions.map((q,i)=>[q.id,i<right?'A':'B']));

test('quiz: escala JNJ con 50 preguntas vale 2 puntos por acierto y aplica la regla de veredicto',()=>{
  const qs=makeQuestions(50);
  assert.equal(grade(qs,answersFor(qs,50),{scale:'jnj'}).points,100);
  const expect={33:[66,'Desaprobaste'],34:[68,'Aprobaste'],39:[78,'Aprobaste'],40:[80,JNJ_RULE.at80],41:[82,'Aprobaste sobresaliente']};
  assert.equal(JNJ_RULE.at80,'Aprobaste');
  for(const [right,[points,label]] of Object.entries(expect)){
    const report=grade(qs,answersFor(qs,Number(right)),{scale:'jnj'});
    assert.equal(report.points,points,right+' aciertos');
    assert.equal(report.verdict.label,label,right+' aciertos');
    assert.equal(report.provisional,false);
    assert.equal(report.max,100);
    assert.equal(report.perCorrect,2);
  }
});

test('quiz: sin todas las claves el resultado es provisional y sin veredicto',()=>{
  const qs=makeQuestions(50);
  qs[0].respuesta_correcta='';qs[1].respuesta_correcta='';
  const report=grade(qs,answersFor(qs,50),{scale:'jnj'});
  assert.equal(report.provisional,true);
  assert.equal(report.verdict,null);
  assert.equal(report.graded,48);
});

test('quiz: escala vigesimal por defecto calcula sobre las preguntas con clave y scaleFor decide la escala',()=>{
  const qs=makeQuestions(4);
  qs[3].respuesta_correcta='';
  const report=grade(qs,{1:'A',2:'A',3:'B'});
  assert.equal(report.scale,'vigesimal');
  assert.equal(report.max,20);
  assert.equal(report.graded,3);
  assert.equal(report.points,13.3);
  assert.equal(report.provisional,true);
  assert.equal(scaleFor('examen-jnj',50),'jnj');
  assert.equal(scaleFor('simulacro-jnj',50),'jnj');
  assert.equal(scaleFor('diario',20),'vigesimal');
  assert.equal(scaleFor('examen-jnj',0),'vigesimal');
});

test('quiz: placement acepta la firma nueva y la antigua y solo compara notas con la misma escala',()=>{
  const ranking={basis:'aciertos',max:3,scaleMax:null,entries:[{place:1,score:3},{place:2,score:2},{place:3,score:1}]};
  const qs=makeQuestions(3);
  const report=grade(qs,{1:'A',2:'A',3:'B'});
  assert.deepEqual(placement(ranking,report),{first:2,last:2,tie:true});
  assert.deepEqual(placement(ranking,2,3,3),{first:2,last:2,tie:true});
  assert.equal(placement(ranking,2,3,2),null);
  const byNote={basis:'nota',max:3,scaleMax:20,entries:[{place:1,points:19},{place:2,points:15}]};
  const mine=grade(qs,{1:'A',2:'A',3:'A'});
  assert.equal(mine.max,20);
  assert.deepEqual(placement(byNote,mine),{first:1,last:1,tie:false});
  assert.equal(placement({...byNote,scaleMax:100},mine),null);
  const jnj=grade(makeQuestions(50),answersFor(makeQuestions(50),50),{scale:'jnj'});
  assert.equal(placement(byNote,jnj),null);
  assert.equal(placement({...byNote,scaleMax:100,entries:[{place:1,points:100}]},jnj).last,1);
});

test('review: inferMeta y normalizeMeta',()=>{
  assert.deepEqual(inferMeta('Simulacro 20/02/2024 — Derecho Penal'),{fecha:'2024-02-20',tema:'Derecho Penal'});
  assert.equal(inferMeta('Simulacro 31/02/2024 — Derecho Penal').fecha,'');
  assert.equal(inferMeta('Sin fecha ni tema').fecha,'');
  assert.equal(inferMeta('Sin fecha ni tema').tema,'');
  assert.deepEqual(normalizeMeta({fecha:'2024-13-01',tema:'  Derecho   Civil '}),{fecha:'',tema:'Derecho Civil'});
  assert.throws(()=>normalizeMeta({fecha:'2024-13-01'},true),JobError);
  assert.throws(()=>normalizeMeta({tema:'x'.repeat(81)},true),JobError);
  assert.deepEqual(normalizeMeta({fecha:'2024-02-29',tema:'Varios'},true),{fecha:'2024-02-29',tema:'Varios'});
});

const baseRow=(assets=['audio','markdown'])=>({id:randomUUID(),group:'diario',duration:100,assets,
  exam:{titulo_simulacro:'Clase',preguntas:makeQuestions(3,false)},sources:{},history:[]});
const stamp={by:'creador',at:'2025-01-01T00:00:00.000Z'};

test('review: applyQuestionReview fija clave, pasaje, audio y verificación con historial',()=>{
  const row=baseRow();
  const updated=applyQuestionReview(row,1,{respuesta_correcta:'c',keySource:'pdf',transcript:'Pasaje literal.',
    audio:{start:10,end:20.456},verified:{key:true,text:true,audio:true}},stamp);
  const question=updated.exam.preguntas[0];
  assert.equal(question.respuesta_correcta,'C');
  assert.deepEqual([question.audio_inicio_segundos,question.audio_fin_segundos],[10,20.46]);
  const source=updated.sources[1];
  assert.equal(source.transcript,'Pasaje literal.');
  assert.equal(source.keySource,'pdf');
  assert.deepEqual(source.audioRange,{start:10,end:20.46});
  assert.deepEqual(source.verified,{key:true,text:true,audio:true});
  assert.deepEqual(source.manual.fields.sort(),['audio','keySource','respuesta_correcta','transcript']);
  assert.equal(source.manual.by,'creador');
  assert.equal(updated.history.length,1);
  assert.deepEqual(updated.history[0].before,{respuesta_correcta:'',audio:[null,null]});
  assert.equal(row.exam.preguntas[0].respuesta_correcta,'','no muta la fila original');
  assert.equal(applyQuestionReview(updated,1,{respuesta_correcta:'C'},stamp),updated,'sin cambios devuelve la misma fila');
});

test('review: verificar solo marca flags sin registrar edición manual y audio null quita el recorte',()=>{
  const row=baseRow();
  const v=applyQuestionReview(row,2,{verified:{key:true}},stamp);
  assert.equal(v.sources[2].manual,undefined);
  assert.equal(v.history.length,1);
  const clip=applyQuestionReview(row,2,{audio:{start:1,end:5}},stamp);
  const cleared=applyQuestionReview(clip,2,{audio:null},stamp);
  assert.equal(cleared.exam.preguntas[1].audio_inicio_segundos,null);
  assert.equal(cleared.sources[2].noClip,true);
  assert.equal(cleared.sources[2].audioRange,undefined);
});

test('review: applyQuestionReview rechaza letras, audio y preguntas inválidas',()=>{
  const row=baseRow();
  assert.throws(()=>applyQuestionReview(row,1,{respuesta_correcta:'Z'},stamp),JobError);
  assert.throws(()=>applyQuestionReview(row,1,{keySource:'inventada'},stamp),JobError);
  assert.throws(()=>applyQuestionReview(row,99,{respuesta_correcta:'A'},stamp),/No se encontró/);
  assert.throws(()=>applyQuestionReview(row,1,{audio:{start:5,end:5.2}},stamp),JobError);
  assert.throws(()=>applyQuestionReview(row,1,{audio:{start:90,end:120}},stamp),JobError,'fuera de la duración');
  assert.throws(()=>applyQuestionReview(row,1,{audio:{start:-1,end:5}},stamp),JobError);
  assert.throws(()=>applyQuestionReview(row,1,[],stamp),JobError);
  const noAudio=baseRow(['markdown']);
  assert.throws(()=>applyQuestionReview(noAudio,1,{audio:{start:1,end:5}},stamp),e=>e instanceof JobError&&e.status===409);
  assert.equal(applyQuestionReview(noAudio,1,{audio:null},stamp).sources[1].noClip,true);
});

test('review: preserveManual conserva campos editados a mano al reprocesar',()=>{
  const row=baseRow();
  const edited=applyQuestionReview(row,1,{respuesta_correcta:'B',audio:{start:10,end:20},transcript:'Mi pasaje',
    verified:{key:true}},stamp);
  const fresh=makeQuestions(3,false).map(q=>({...q,respuesta_correcta:'D',audio_inicio_segundos:50,audio_fin_segundos:60}));
  const {preguntas,sources}=preserveManual(edited,{preguntas:fresh,sources:{1:{transcript:'auto',origin:'recording'},2:{transcript:'otro'}}});
  assert.equal(preguntas[0].respuesta_correcta,'B');
  assert.deepEqual([preguntas[0].audio_inicio_segundos,preguntas[0].audio_fin_segundos],[10,20]);
  assert.equal(sources[1].transcript,'Mi pasaje');
  assert.deepEqual(sources[1].audioRange,{start:10,end:20});
  assert.deepEqual(sources[1].verified,{key:true});
  assert.equal(preguntas[1].respuesta_correcta,'D','lo no editado se actualiza');
  assert.equal(sources[2].transcript,'otro');
});

test('review: applyRankingReview valida hasta cinco puestos del 1 al 5',()=>{
  const row=baseRow();
  const ok=applyRankingReview(row,{basis:'aciertos',entries:[{place:2,name:'Jorge',score:1},{place:1,name:'Rosa',score:3,at:100}]},stamp);
  assert.deepEqual(ok.ranking.entries.map(e=>e.place),[1,2]);
  assert.equal(ok.ranking.max,3);
  assert.deepEqual(ok.ranking.manual,stamp);
  assert.equal(ok.ranking.at,100);
  assert.equal(ok.ranking.end,160);
  const entry=place=>({place,name:'N'+place,score:1});
  assert.throws(()=>applyRankingReview(row,{entries:[1,2,3,4,5,6].map(entry)},stamp),JobError);
  assert.throws(()=>applyRankingReview(row,{entries:[entry(0)]},stamp),JobError);
  assert.throws(()=>applyRankingReview(row,{entries:[entry(6)]},stamp),JobError);
  assert.throws(()=>applyRankingReview(row,{entries:[{place:1,name:'X',score:9}]},stamp),JobError);
  assert.throws(()=>applyRankingReview(row,{entries:[{place:1,name:'X',points:101}]},stamp),JobError);
  assert.throws(()=>applyRankingReview(row,{},stamp),JobError);
  assert.equal(applyRankingReview(ok,null,stamp).ranking,null);
});

// ---------- API HTTP ----------
async function withServer(run,{prepare}={}){
  const root=await mkdtemp(join(tmpdir(),'sgo-review-'));
  const server=makeServer({env:{DATA_DIR:root},providers:{ready:false}});
  try{
    await prepare?.(root);
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    await run('http://127.0.0.1:'+server.address().port,root);
  }finally{
    await new Promise(resolve=>server.close(resolve));
    await rm(root,{recursive:true,force:true});
  }
}
async function api(url,path,cookie,method='GET',data){
  return fetch(url+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(data!==undefined?{'Content-Type':'application/json'}:{}),
    Origin:url},body:data!==undefined?JSON.stringify(data):undefined});
}
async function login(url,name){
  const response=await api(url,'/api/login',null,'POST',{login:name,password:'1234'});
  assert.equal(response.status,200);
  return response.headers.get('set-cookie').split(';')[0];
}
async function seed(root,{title='Simulacro 20/02/2024 — Derecho Penal',group='diario',count=3,assets=['audio','markdown']}={}){
  const id=randomUUID(),dir=join(root,'Simulacros',id);
  await mkdir(dir,{recursive:true});
  await writeFile(join(dir,'simulacro.json'),JSON.stringify({id,updated:new Date().toISOString(),created:new Date().toISOString(),
    group,meta:{fecha:'2024-02-20',tema:'Derecho Penal'},exam:{titulo_simulacro:title,preguntas:makeQuestions(count,false)},
    sources:{},ranking:null,duration:100,assets,note:'',processing:null,history:[]}));
  await writeFile(join(dir,'fuentes.md'),'# Fuentes\n\n## Clase transcrita\n\n- **10.00–15.00 s** Primer tramo.\n- **15.00–30.00 s** Segundo tramo.\n\n## Diapositiva 1\n- **40.00–50.00 s** Otro.\n');
  return id;
}

test('API: la revisión solo es accesible al creador y devuelve segmentos del Markdown',async()=>{
  let id;
  await withServer(async(url)=>{
    const creator=await login(url,'creador@example.com'),guest=await login(url,'invitado');
    assert.equal((await api(url,'/api/exams/'+id+'/revision')).status,401);
    assert.equal((await api(url,'/api/exams/'+id+'/revision',guest)).status,403);
    const body=await api(url,'/api/exams/'+id+'/revision',creator).then(r=>r.json());
    assert.equal(body.exam.preguntas.length,3);
    assert.equal(body.summary.total,3);
    assert.deepEqual(body.summary.key,[1,2,3]);
    assert.equal(body.status[1].key,'pendiente');
    assert.deepEqual(body.segments,[{start:10,end:15,text:'Primer tramo.'},{start:15,end:30,text:'Segundo tramo.'}]);
    assert.equal(body.audio,'/api/exams/'+id+'/audio');
  },{prepare:async root=>{id=await seed(root);}});
});

test('API: PATCH de revisión actualiza clave y audio y se refleja en el examen',async()=>{
  let id;
  await withServer(async(url)=>{
    const creator=await login(url,'creador@example.com'),guest=await login(url,'invitado');
    assert.equal((await api(url,'/api/exams/'+id+'/revision/1',guest,'PATCH',{respuesta_correcta:'B'})).status,403);
    const patched=await api(url,'/api/exams/'+id+'/revision/1',creator,'PATCH',
      {respuesta_correcta:'b',keySource:'creador',audio:{start:12,end:25},verified:{key:true}});
    assert.equal(patched.status,200);
    const body=await patched.json();
    assert.equal(body.question.respuesta_correcta,'B');
    assert.equal(body.status.key,'verificado');
    assert.equal(body.status.audio,'automatico');
    assert.deepEqual(body.summary.key,[2,3]);
    const bad=await api(url,'/api/exams/'+id+'/revision/1',creator,'PATCH',{respuesta_correcta:'Z'});
    assert.equal(bad.status,422);
    assert.equal((await api(url,'/api/exams/'+id+'/revision/1',creator,'PATCH',{audio:{start:90,end:500}})).status,422);
    assert.equal((await api(url,'/api/exams/'+id+'/revision/99',creator,'PATCH',{respuesta_correcta:'A'})).status,404);
    const exam=await api(url,'/api/exams/'+id,guest).then(r=>r.json());
    const q=exam.exam.preguntas[0];
    assert.equal(q.respuesta_correcta,'B');
    assert.deepEqual([q.audio_inicio_segundos,q.audio_fin_segundos],[12,25]);
    assert.deepEqual(exam.sources[1].audioRange,{start:12,end:25});
    const review=await api(url,'/api/exams/'+id+'/revision',creator).then(r=>r.json());
    assert.equal(review.history.length,1);
    assert.deepEqual(review.sources[1].manual.fields.sort(),['audio','keySource','respuesta_correcta']);
  },{prepare:async root=>{id=await seed(root);}});
});

test('API: PATCH de audio falla sin grabación original',async()=>{
  let id;
  await withServer(async(url)=>{
    const creator=await login(url,'creador@example.com');
    assert.equal((await api(url,'/api/exams/'+id+'/revision/1',creator,'PATCH',{audio:{start:1,end:5}})).status,409);
  },{prepare:async root=>{id=await seed(root,{assets:['markdown']});}});
});

test('API: PUT del ranking lo guarda con marca manual y valida',async()=>{
  let id;
  await withServer(async(url)=>{
    const creator=await login(url,'creador@example.com'),guest=await login(url,'invitado');
    const path='/api/exams/'+id+'/revision/ranking';
    assert.equal((await api(url,path,guest,'PUT',{ranking:null})).status,403);
    const ranking={basis:'aciertos',entries:[{place:1,name:'Rosa Torres',score:3},{place:2,name:'Jorge León',score:2}]};
    const response=await api(url,path,creator,'PUT',{ranking});
    assert.equal(response.status,200);
    const saved=(await response.json()).ranking;
    assert.equal(saved.entries.length,2);
    assert.equal(saved.manual.by,'creador');
    assert.equal(saved.max,3);
    const exam=await api(url,'/api/exams/'+id,guest).then(r=>r.json());
    assert.equal(exam.ranking.entries[0].name,'Rosa Torres');
    assert.equal(exam.ranking.manual.by,'creador');
    assert.equal((await api(url,path,creator,'PUT',{ranking:{entries:[{place:7,name:'X',score:1}]}})).status,422);
    assert.equal((await api(url,path,creator,'PUT',{ranking:null})).status,200);
    assert.equal((await api(url,'/api/exams/'+id,guest).then(r=>r.json())).ranking,null);
  },{prepare:async root=>{id=await seed(root);}});
});

test('API: PATCH de metadatos y catálogo con fecha, tema, escala y resumen solo para el creador',async()=>{
  let id;
  await withServer(async(url)=>{
    const creator=await login(url,'creador@example.com'),guest=await login(url,'invitado');
    const before=await api(url,'/api/exams',creator).then(r=>r.json());
    assert.equal(before.items[0].fecha,'2024-02-20');
    const patch=await api(url,'/api/exams/'+id,creator,'PATCH',{title:'Nuevo título',group:'intensivo',fecha:'2025-03-04',tema:'Derecho Civil'});
    assert.equal(patch.status,200);
    const items=(await api(url,'/api/exams',creator).then(r=>r.json())).items;
    assert.equal(items.length,1);
    const item=items[0];
    assert.equal(item.title,'Nuevo título');
    assert.equal(item.group,'intensivo','la categoría intensivo es válida');
    assert.equal(item.fecha,'2025-03-04');
    assert.equal(item.tema,'Derecho Civil');
    assert.equal(item.scale,'vigesimal');
    assert.equal(item.review.total,3);
    const visible=(await api(url,'/api/exams',guest).then(r=>r.json())).items[0];
    assert.equal(visible.fecha,'2025-03-04');
    assert.equal(visible.tema,'Derecho Civil');
    assert.equal(visible.scale,'vigesimal');
    assert.equal('review' in visible,false);
    assert.equal((await api(url,'/api/exams/'+id,guest,'PATCH',{title:'x',group:'diario'})).status,403);
    assert.equal((await api(url,'/api/exams/'+id,creator,'PATCH',{title:'x',group:'diario',fecha:'2025-13-40'})).status,422);
    assert.equal((await api(url,'/api/exams/'+id,creator,'PATCH',{title:'x',group:'inexistente'})).status,422);
    const kept=(await api(url,'/api/exams',creator).then(r=>r.json())).items[0];
    assert.equal(kept.title,'Nuevo título');
  },{prepare:async root=>{id=await seed(root);}});
});

test('API: un examen JNJ guarda estadísticas en escala jnj al terminar',async()=>{
  let id;
  await withServer(async(url)=>{
    const guest=await login(url,'invitado');
    const attempt=randomUUID();
    const answers=Object.fromEntries(Array.from({length:50},(_,i)=>[i+1,i<34?'A':'B']));
    const catalogue=await api(url,'/api/exams',guest).then(r=>r.json());
    assert.equal(catalogue.items[0].scale,'jnj');
    const saved=await api(url,'/api/exams/'+id+'/progreso',guest,'PUT',{attempt,answers,done:true});
    assert.equal(saved.status,200);
    // sin claves en la fila de prueba el puntaje queda pendiente; las claves se fijan antes
    const {state}=await saved.json();
    assert.equal(state.attempts.length,1);
    assert.equal(state.attempts[0].stats.scale,'jnj');
    assert.equal(state.attempts[0].stats.max,100);
  },{prepare:async root=>{id=await seed(root,{title:'Examen real',group:'examen-jnj',count:50});}});
});

test('API: examen JNJ con claves puntúa 34 aciertos como 68 Aprobaste',async()=>{
  let id;
  await withServer(async(url)=>{
    const creator=await login(url,'creador@example.com');
    for(let n=1;n<=50;n++) assert.equal((await api(url,'/api/exams/'+id+'/revision/'+n,creator,'PATCH',{respuesta_correcta:'A'})).status,200);
    const attempt=randomUUID();
    const answers=Object.fromEntries(Array.from({length:50},(_,i)=>[i+1,i<34?'A':'B']));
    const {state}=await api(url,'/api/exams/'+id+'/progreso',creator,'PUT',{attempt,answers,done:true}).then(r=>r.json());
    const stats=state.attempts[0].stats;
    assert.deepEqual([stats.scale,stats.points,stats.verdict.label,stats.provisional],['jnj',68,'Aprobaste',false]);
    const last=(await api(url,'/api/exams',creator).then(r=>r.json())).items[0].last;
    assert.equal(last.points,68);
  },{prepare:async root=>{id=await seed(root,{title:'Examen real',group:'examen-jnj',count:50});}});
});
