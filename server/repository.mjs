import {mkdir,readdir,readFile,writeFile,rename,copyFile,rm} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {categories} from '../public/categories.js';
import {grade,scaleFor} from '../public/quiz.js';
import {normalizeMeta,inferMeta,reviewSummary,applyQuestionReview,applyRankingReview,preserveManual} from './review.mjs';
import {JobError} from './schema.mjs';
import {restoreVerified} from './verified.mjs';
import {withSlideNotes} from './documents.mjs';

// Perfiles por defecto sin datos personales. Los correos reales se cargan desde
// un archivo privado (data/perfiles.json o la variable SIMULA_PERFILES) que no se publica.
const defaultProfiles=[
  {id:'creador',login:'creador@example.com',name:'Creador',admin:true},
  {id:'usuario-02',login:'usuario02@example.com',name:'Usuario 02',admin:false},
  {id:'usuario-03',login:'usuario03@example.com',name:'Usuario 03',admin:false},
  {id:'invitado',login:'invitado',name:'Invitado',admin:false}
];
function loadProfiles(){
  const here=dirname(fileURLToPath(import.meta.url));
  const candidates=[process.env.SIMULA_PERFILES,process.env.DATA_DIR&&join(process.env.DATA_DIR,'perfiles.json'),join(here,'..','data','perfiles.json')].filter(Boolean);
  for(const file of candidates){
    let text;
    try{text=readFileSync(file,'utf8');}
    catch(error){if(error.code==='ENOENT') continue;throw error;}
    const list=JSON.parse(text);
    if(!Array.isArray(list)||!list.length) throw new Error('perfiles.json debe ser una lista no vacía');
    return list.map(profile=>({id:String(profile.id),login:String(profile.login),name:String(profile.name),admin:Boolean(profile.admin)}));
  }
  return defaultProfiles;
}
// Lista viva: se modifica en el mismo arreglo para que cuentas y Drive vean los cambios.
export const profiles=loadProfiles().map(profile=>({...profile}));
const baseline=profiles.map(profile=>({...profile}));
const PROFILES_FILE='perfiles.json';
const emailPattern=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function replaceProfiles(list){
  profiles.splice(0,profiles.length,...list.map(({id,login,name,admin})=>({id,login,name,admin:Boolean(admin)})));
}
// Usa la lista guardada en la carpeta de datos del servidor (la que gestiona el creador desde la app).
export function useProfiles(root){
  let list=null;
  try{list=JSON.parse(readFileSync(join(root,PROFILES_FILE),'utf8'));}
  catch(error){if(error.code!=='ENOENT') throw error;}
  if(Array.isArray(list)&&list.length) replaceProfiles(list.map(profile=>({id:String(profile.id),login:String(profile.login),name:String(profile.name),admin:Boolean(profile.admin)})));
  else replaceProfiles(baseline);
}
export function checkProfiles(list){
  if(!list[0]?.admin) throw new JobError('El creador debe ser el primer perfil.');
  const logins=new Set(),ids=new Set();
  for(const profile of list){
    if(!/^[a-z0-9-]{1,40}$/.test(profile.id)) throw new JobError('Identificador de perfil no válido.');
    if(profile.login!=='invitado'&&!emailPattern.test(profile.login)) throw new JobError('Escribe un correo válido.');
    if(typeof profile.name!=='string'||!profile.name.trim()||profile.name.length>60) throw new JobError('Escribe un nombre de hasta 60 caracteres.');
    if(logins.has(profile.login)) throw new JobError('Ese correo ya está registrado.',409);
    if(ids.has(profile.id)) throw new JobError('Ese perfil ya existe.',409);
    logins.add(profile.login);ids.add(profile.id);
  }
  return list;
}
// La marca de versión permite que otra PC del creador traiga la lista más reciente desde Drive.
export const PROFILES_STAMP='perfiles-version.json';
export async function profilesStamp(root){
  return (await readJson(join(root,PROFILES_STAMP),{}))?.updated||'';
}
export async function saveProfiles(root,list,stamp=version()){
  checkProfiles(list);
  await atomicJson(join(root,PROFILES_FILE),list.map(({id,login,name,admin})=>({id,login,name,admin:Boolean(admin)})));
  await atomicJson(join(root,PROFILES_STAMP),{updated:stamp});
  replaceProfiles(list);
  return profiles;
}
// Alta de un alumno: correo en minúsculas e identificador único estable.
export function newStudent(list,{name,login}){
  const email=String(login||'').trim().toLowerCase(),label=String(name||'').trim();
  if(!emailPattern.test(email)) throw new JobError('Escribe un correo válido.');
  if(!label||label.length>60) throw new JobError('Escribe un nombre de hasta 60 caracteres.');
  if(list.some(profile=>profile.login===email)) throw new JobError('Ese correo ya está registrado.',409);
  let number=Math.max(1,...list.map(profile=>Number(/^usuario-(\d+)$/.exec(profile.id)?.[1])||0))+1,id;
  do{id='usuario-'+String(number++).padStart(2,'0');}while(list.some(profile=>profile.id===id));
  return {id,login:email,name:label,admin:false};
}
export const validId=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
export const recordFiles=Object.freeze({
  audio:'clase.mp3',markdown:'fuentes.md',inputTranscript:'transcripcion-aportada.md',questionnaire:'cuestionario.pdf',
  pdfSlides:'diapositivas.pdf',pptSlides:'diapositivas.ppt',pptxSlides:'diapositivas.pptx'
});
export const userFile=profile=>profile.login==='invitado'?'Invitado':profile.login;
export const version=()=>new Date().toISOString();

export async function readJson(file,fallback){
  try{return JSON.parse(await readFile(file,'utf8'));}
  catch(error){if(error.code==='ENOENT') return fallback;throw error;}
}

export async function atomicJson(file,value){
  await mkdir(dirname(file),{recursive:true});
  const temporary=file+'.'+randomUUID()+'.tmp';
  try{
    await writeFile(temporary,JSON.stringify(value,null,2)+'\n',{mode:0o600});
    await rename(temporary,file);
  }finally{await rm(temporary,{force:true});}
}

export async function directories(path){
  try{return (await readdir(path,{withFileTypes:true})).filter(child=>child.isDirectory()).map(child=>child.name);}
  catch(error){if(error.code==='ENOENT') return [];throw error;}
}

export function createRepository(root){
  const examRoot=join(root,'Simulacros'),userRoot=join(root,'Usuarios');
  const examDir=id=>join(examRoot,id);
  const examFile=id=>join(examDir(id),'simulacro.json');
  const progressFile=(profile,id)=>join(userRoot,userFile(profile),id+'.json');
  const rawRecord=async id=>withSlideNotes(await readJson(examFile(id),null));
  const record=async id=>restoreVerified(await rawRecord(id));
  const locks=new Map();
  function exclusive(key,action){
    const previous=locks.get(key)||Promise.resolve();
    const current=previous.catch(()=>{}).then(action);
    locks.set(key,current);
    void current.finally(()=>{if(locks.get(key)===current) locks.delete(key);}).catch(()=>{});
    return current;
  }

  const getProgress=(profile,id)=>readJson(progressFile(profile,id),{draft:null,attempts:[]});
  // Datos personales que no se sincronizan con Drive (simulacros vistos, repaso de errores).
  const extraFile=(profile,name)=>join(userRoot,userFile(profile),'_'+name+'.json');
  const userData=(profile,name,fallback)=>readJson(extraFile(profile,name),fallback);
  const saveUserData=(profile,name,value)=>exclusive(profile.id+':'+name,()=>atomicJson(extraFile(profile,name),value));
  async function progressMap(profile,rows){
    const entries=await Promise.all(rows.map(async row=>[row.id,await getProgress(profile,row.id)]));
    return new Map(entries);
  }
  // 7 · Avisos: la primera vez se toma lo existente como visto, para no avisar de todo el historial.
  async function seenIds(profile,rows){
    const stored=await userData(profile,'vistos',null);
    if(stored&&Array.isArray(stored.ids)) return new Set(stored.ids);
    const ids=rows.map(row=>row.id);
    await saveUserData(profile,'vistos',{ids,updated:version()});
    return new Set(ids);
  }
  function markSeen(profile,ids){
    return exclusive(profile.id+':vistos',async()=>{
      const stored=await userData(profile,'vistos',{ids:[]});
      const next=[...new Set([...(stored.ids||[]),...ids.filter(validId)])];
      await atomicJson(extraFile(profile,'vistos'),{ids:next,updated:version()});
      return next.length;
    });
  }
  const allExams=async()=>Promise.all((await directories(examRoot)).filter(validId).map(record)).then(rows=>rows.filter(Boolean));
  async function progressList(profile){
    const folder=join(userRoot,userFile(profile));
    try{
      return (await readdir(folder)).filter(name=>name.endsWith('.json')&&validId(name.slice(0,-5))).map(name=>name.slice(0,-5));
    }catch(error){if(error.code==='ENOENT') return [];throw error;}
  }

  async function catalogue(profile){
    const rows=(await allExams()).filter(entry=>!entry.deleted);
    const seen=profile.admin||profile.login==='invitado'?null:await seenIds(profile,rows);
    return Promise.all(rows.map(async row=>{
      const {draft,attempts}=await getProgress(profile,row.id);
      const meta=normalizeMeta(row.meta||inferMeta(row.exam.titulo_simulacro));
      const scale=scaleFor(row.group,row.exam.preguntas.length);
      return {id:row.id,title:row.exam.titulo_simulacro,group:row.group,updated:row.updated,count:row.exam.preguntas.length,
        fecha:meta.fecha,tema:meta.tema,scale,
        ...(profile.admin?{review:reviewSummary(row)}:{}),
        nuevo:Boolean(seen&&!seen.has(row.id)&&!attempts.length&&!draft),
        completed:attempts.length>0,attempts:attempts.length,resumable:Boolean(draft),last:attempts.length?
          (({items,...stats})=>stats)(grade(row.exam.preguntas,attempts.at(-1).answers,{scale})):undefined};
    }));
  }

  async function publish(job,result){
    const dir=examDir(job.id);
    return exclusive(job.id,async()=>{
      await mkdir(dir,{recursive:true});
      const assets=[];
      for(const [key,file] of Object.entries({
        audio:result.audio,questionnaire:job.paths.questionnaire,inputTranscript:job.paths.transcript,
        pdfSlides:job.paths.presentation?.endsWith('.pdf')?job.paths.presentation:null,
        pptSlides:job.paths.presentation?.endsWith('.ppt')?job.paths.presentation:null,
        pptxSlides:job.paths.presentation?.endsWith('.pptx')?job.paths.presentation:null
      })){
        if(!file) continue;
        await copyFile(file,join(dir,recordFiles[key]));
        assets.push(key);
      }
      if(result.markdown){
        await writeFile(join(dir,recordFiles.markdown),result.markdown,{mode:0o600});
        assets.push('markdown');
      }
      const entry={id:job.id,updated:version(),created:version(),group:job.group,
        meta:normalizeMeta({...inferMeta(result.exam.titulo_simulacro),...Object.fromEntries(Object.entries(job.meta||{}).filter(([,value])=>value))}),
        exam:result.exam,sources:result.sources||{},
        ranking:result.ranking||null,duration:result.duration,assets,note:result.note||'',
        processing:result.processing||null,history:[]};
      await atomicJson(examFile(job.id),entry);
      return restoreVerified(entry);
    });
  }

  function repair(id,result){
    return exclusive(id,async()=>{
      const row=await rawRecord(id);
      if(!row||row.deleted) throw new JobError('No se encontró el simulacro.',404);
      const byId=new Map(result.exam.preguntas.map(question=>[question.id,question]));
      const sources={...row.sources};
      const preguntas=row.exam.preguntas.map(old=>{
        const fresh=byId.get(old.id), sameKey=!old.respuesta_correcta||old.respuesta_correcta===fresh?.respuesta_correcta;
        if(!fresh) return old;
        const hasClip=Number.isFinite(old.audio_inicio_segundos)&&Number.isFinite(old.audio_fin_segundos);
        const prior=sources[old.id], detected=result.sources?.[old.id];
        const replaceClip=hasClip&&sameKey&&detected?.kind==='explanation'&&detected.audioRange&&
          !prior?.audioRange&&!prior?.transcript;
        if(detected){
          const source={...detected,...(!sameKey||prior?.kind==='explanation'&&detected.kind!=='explanation'?prior:null)};
          if(!sameKey&&source.kind==='explanation'&&!prior?.transcript) source.kind='discussion';
          if(hasClip&&!replaceClip&&source.audioRange&&
            (source.audioRange.start!==old.audio_inicio_segundos||source.audioRange.end!==old.audio_fin_segundos)){
            delete source.audioRange;
          }
          sources[old.id]={...prior,...source};
        }
        return {...old,respuesta_correcta:sameKey?(fresh.respuesta_correcta||old.respuesta_correcta):old.respuesta_correcta,
          explicacion_detallada:old.explicacion_detallada||(sameKey?fresh.explicacion_detallada:''),
          audio_inicio_segundos:hasClip&&!replaceClip?old.audio_inicio_segundos:fresh.audio_inicio_segundos,
          audio_fin_segundos:hasClip&&!replaceClip?old.audio_fin_segundos:fresh.audio_fin_segundos};
      });
      if(result.inputTranscript&&result.inputTranscript!==join(examDir(id),recordFiles.inputTranscript)){
        await copyFile(result.inputTranscript,join(examDir(id),recordFiles.inputTranscript));
      }
      const addedAssets=[];
      if(result.audio&&!row.assets.includes('audio')){
        await copyFile(result.audio,join(examDir(id),recordFiles.audio));
        addedAssets.push('audio');
      }
      if(result.inputTranscript) addedAssets.push('inputTranscript');
      const kept=preserveManual(row,{preguntas,sources});
      const manualRanking=row.ranking?.manual;
      const entry={...row,exam:{...row.exam,preguntas:kept.preguntas},sources:kept.sources,
        ranking:manualRanking?row.ranking:(result.ranking?.entries?.length||0)>=(row.ranking?.entries?.length||0)?result.ranking||row.ranking:row.ranking,
        duration:result.duration||row.duration,assets:[...new Set([...row.assets,'markdown',...addedAssets])],note:result.note||'',
        processing:result.processing||row.processing||null,updated:version()};
      const file=join(examDir(id),recordFiles.markdown),temporary=file+'.'+randomUUID()+'.tmp';
      try{
        await writeFile(temporary,result.markdown,{mode:0o600});
        await rename(temporary,file);
        await atomicJson(examFile(id),entry);
      }finally{await rm(temporary,{force:true});}
      return restoreVerified(entry);
    });
  }

  function edit(id,changes){
    return exclusive(id,async()=>{
      const row=await rawRecord(id);
      if(!row||row.deleted) throw new JobError('No se encontró el simulacro.',404);
      const updated=changes.delete?{id,deleted:true,updated:version()}:{...row,updated:version()};
      if(!changes.delete){
        const {title,group}=changes;
        if(typeof title!=='string'||!title.trim()||title.trim().length>180||!Object.hasOwn(categories,group)){
          throw new JobError('Indica un título y un tipo de simulacro válidos.');
        }
        updated.exam={...row.exam,titulo_simulacro:title.trim()};
        updated.group=group;
        if('fecha' in changes||'tema' in changes){
          updated.meta=normalizeMeta({...(row.meta||inferMeta(row.exam.titulo_simulacro)),
            ...('fecha' in changes?{fecha:changes.fecha}:{}),...('tema' in changes?{tema:changes.tema}:{})},true);
        }
      }
      await atomicJson(examFile(id),updated);
      return updated;
    });
  }

  function saveProgress(profile,id,body){
    return exclusive(profile.id+id,async()=>{
      const row=await record(id);
      if(!row||row.deleted) throw new JobError('No se encontró el simulacro.',404);
      if(!validId(body.attempt)||typeof body.answers!=='object'||body.answers===null||Array.isArray(body.answers)){
        throw new JobError('El intento no es válido.');
      }
      const state=await getProgress(profile,id);
      if(state.attempts.some(item=>item.attempt===body.attempt)) return state;
      const questions=row.exam.preguntas;
      const answers={};
      const sameDraft=state.draft?.attempt===body.attempt?state.draft:null;
      const locked=new Set(sameDraft?.confirmed||[]);
      for(const question of questions){
        const answer=locked.has(question.id)?sameDraft.answers[question.id]:body.answers[question.id];
        if(question.alternativas.some(item=>item.letra===answer)) answers[question.id]=answer;
      }
      const confirmed=[...new Set([...locked,...(Array.isArray(body.confirmed)?body.confirmed:[])])]
        .filter(id=>Number.isSafeInteger(id)&&Object.hasOwn(answers,id));
      const progress={attempt:body.attempt,answers,updated:version(),
        confirmed,
        current:Math.max(0,Math.min(questions.length-1,Number.isSafeInteger(body.current)?body.current:0)),
        deadline:Number.isSafeInteger(body.deadline)?Math.max(0,body.deadline):0,
        mode:body.mode==='examen'?'examen':'practica'};
      if(body.done===true){
        const result=grade(questions,answers,{scale:scaleFor(row.group,questions.length)});
        const {items,...stats}=result;
        state.attempts.push({...progress,stats});
        if(state.draft?.attempt===body.attempt) state.draft=null;
      }else state.draft=progress;
      state.updated=progress.updated;
      await atomicJson(progressFile(profile,id),state);
      return state;
    });
  }

  function review(id,questionId,changes,profile){
    return exclusive(id,async()=>{
      const row=await rawRecord(id);
      if(!row||row.deleted) throw new JobError('No se encontró el simulacro.',404);
      const updated=applyQuestionReview(row,questionId,changes,{by:profile.id,at:version()});
      updated.updated=version();
      await atomicJson(examFile(id),updated);
      return restoreVerified(updated);
    });
  }

  function reviewRanking(id,ranking,profile){
    return exclusive(id,async()=>{
      const row=await rawRecord(id);
      if(!row||row.deleted) throw new JobError('No se encontró el simulacro.',404);
      const updated=applyRankingReview(row,ranking,{by:profile.id,at:version()});
      updated.updated=version();
      await atomicJson(examFile(id),updated);
      return restoreVerified(updated);
    });
  }

  return {review,reviewRanking,root,examDir,examFile,record,publish,repair,edit,allExams,getProgress,progressFile,progressList,saveProgress,catalogue,exclusive,
    userData,saveUserData,progressMap,markSeen};
}
