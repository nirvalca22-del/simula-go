// 2 · Importación automática desde «SIMULA-GO/PARA IMPORTAR» en el Drive del creador.
// Entre las 02:00 y las 08:00 (hora de la PC) descarga hasta 4 pares nuevos por día (MP4/MP3 + PDF con
// la misma fecha) y los pone en la cola de procesamiento, en segundo plano. El botón de actualizar lo
// adelanta a cualquier hora (dentro del cupo). Si la carpeta está vacía, todo sigue manual.
import {mkdir,rm} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {extname,join} from 'node:path';
import {categories} from '../public/categories.js';
import {pairFiles,pairTitle} from './inbox.mjs';
import {readJson,atomicJson} from './repository.mjs';

const fold=text=>String(text||'').normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim();
const localDate=date=>date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0')+'-'+String(date.getDate()).padStart(2,'0');
const hourLabel=hour=>String(hour).padStart(2,'0')+':00';
// Subcarpeta de Drive → tipo de simulacro (por su nombre visible o su clave). Sin subcarpeta: del día.
export function groupOf(folder){
  if(!folder) return 'diario';
  const name=fold(folder);
  return Object.entries(categories).find(([key,label])=>fold(label)===name||key===name)?.[0]||null;
}

// Pares listos para descargar: excluye lo ya importado y ordena del más antiguo al más reciente.
export function pendingPairs(files,done={}){
  const byGroup=new Map();
  for(const file of files){
    if(done[file.id]) continue;
    const group=groupOf(file.folder);
    if(!group) continue;
    const list=byGroup.get(group)||new Map();
    const previous=list.get(file.name);
    if(!previous||String(file.modifiedTime)>String(previous.modifiedTime)) list.set(file.name,file);
    byGroup.set(group,list);
  }
  const pairs=[];
  for(const [group,list] of byGroup){
    const {pairs:found}=pairFiles([...list.keys()]);
    for(const pair of found){
      pairs.push({group,date:pair.date,title:pairTitle(pair),
        files:['media','questionnaire','presentation','transcript'].filter(role=>pair[role]).map(role=>({...list.get(pair[role]),role}))});
    }
  }
  return pairs.sort((a,b)=>(a.date||'9999').localeCompare(b.date||'9999')||a.title.localeCompare(b.title));
}

export function createDriveImport({drive,intake,root,now=()=>new Date(),perDay=4,fromHour=2,toHour=8,interval=10*60*1000,enabled=true}){
  const stateFile=join(root,'drive-importacion.json');
  const events=[];
  let timer=null,running=null,info={pending:null,url:'',lastCheck:null,error:''},activity={phase:'idle'};
  const log=(text,level='info')=>{events.unshift({at:now().toISOString(),text,level});events.length=Math.min(events.length,20);};
  const load=()=>readJson(stateFile,{done:{},days:{}});
  const inWindow=date=>date.getHours()>=fromHour&&date.getHours()<toHour;

  async function checkOnce({force=false}={}){
    if(!enabled) return status();
    if(await drive.role().catch(()=>'')!=='creador'){info={...info,pending:null,error:''};return status();}
    const date=now();
    activity={phase:'revisando'};
    const listing=await drive.importFiles();
    if(!listing) return status();
    const state=await load();
    const pairs=pendingPairs(listing.files,state.done);
    info={...info,url:listing.url,pending:pairs.length,lastCheck:date.toISOString(),error:''};
    if(!pairs.length||!(force||inWindow(date))) return status();
    const today=localDate(date);
    const remaining=Math.max(0,perDay-(state.days[today]||0));
    if(!remaining){
      if(force) log('Ya se importaron '+perDay+' simulacros hoy desde Drive. El resto queda para mañana.');
      return status();
    }
    const batch=pairs.slice(0,remaining);
    for(const [index,pair] of batch.entries()){
      activity={phase:'descargando',title:pair.title,index:index+1,total:batch.length};
      const staging=join(root,'.drive-descargas',randomBytes(6).toString('hex'));
      await mkdir(staging,{recursive:true});
      try{
        const files={};
        for(const file of pair.files){
          const path=join(staging,file.role+extname(file.name).toLowerCase());
          await drive.fetchFile(file.id,path);
          files[file.role]=path;
        }
        await intake({group:pair.group,title:pair.title,date:pair.date,files});
      }catch(error){
        if(error?.retry){log('Hay importaciones en curso; «'+pair.title+'» se descargará en la próxima revisión.');break;}
        log('No se pudo importar «'+pair.title+'» desde Drive: '+error.message,'error');
        break;
      }finally{await rm(staging,{recursive:true,force:true}).catch(()=>{});}
      for(const file of pair.files) state.done[file.id]={name:file.name,at:date.toISOString()};
      state.days[today]=(state.days[today]||0)+1;
      // Conserva solo los últimos 60 días del contador.
      state.days=Object.fromEntries(Object.entries(state.days).sort().slice(-60));
      await atomicJson(stateFile,state);
      info.pending--;
      log('«'+pair.title+'» llegó desde Drive ('+categories[pair.group]+') y se está procesando.');
    }
    return status();
  }
  function check(options){
    if(!running) running=checkOnce(options).catch(error=>{info={...info,error:error.message};})
      .finally(()=>{running=null;activity={phase:'idle'};}).then(()=>status());
    return running;
  }
  async function status(){
    const state=await load().catch(()=>({days:{}}));
    return {enabled,folder:'SIMULA-GO/PARA IMPORTAR',url:info.url,perDay,window:hourLabel(fromHour)+'–'+hourLabel(toHour),
      today:state.days?.[localDate(now())]||0,pending:info.pending,lastCheck:info.lastCheck,error:info.error,
      active:inWindow(now()),activity:{...activity},events:events.slice(0,8)};
  }
  function start(){
    if(!enabled||timer) return;
    setTimeout(()=>void check(),8000).unref?.();
    timer=setInterval(()=>void check(),interval);
    timer.unref?.();
  }
  function stop(){clearInterval(timer);timer=null;}
  return {start,stop,check,status,busy:()=>Boolean(running)};
}
