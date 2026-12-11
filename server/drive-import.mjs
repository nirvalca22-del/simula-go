// 2 · Importación nocturna desde la carpeta «PARA IMPORTAR» del Drive del creador.
// Entre las 02:00 y las 08:00 (hora de la PC) descarga hasta 4 pares nuevos por día (MP4/MP3 + PDF con
// la misma fecha) a la Bandeja local; la Bandeja los procesa y guarda como cualquier importación.
// Fuera de esa ventana solo revisa cuántos pares esperan. Si la carpeta está vacía, todo sigue manual.
import {mkdir,rename,rm,stat} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {extname,basename,join} from 'node:path';
import {categories} from '../public/categories.js';
import {pairFiles,titleFrom} from './inbox.mjs';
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
      pairs.push({group,date:pair.date,title:titleFrom(pair.questionnaire),
        files:[pair.media,pair.questionnaire,pair.transcript].filter(Boolean).map(name=>list.get(name))});
    }
  }
  return pairs.sort((a,b)=>(a.date||'9999').localeCompare(b.date||'9999')||a.title.localeCompare(b.title));
}

export function createDriveImport({drive,inbox,root,now=()=>new Date(),perDay=4,fromHour=2,toHour=8,interval=10*60*1000,enabled=true}){
  const stateFile=join(root,'drive-importacion.json');
  let timer=null,running=null,info={pending:null,url:'',lastCheck:null,error:''};
  const load=()=>readJson(stateFile,{done:{},days:{}});
  const inWindow=date=>date.getHours()>=fromHour&&date.getHours()<toHour;

  async function place(file,group,staging){
    const label=group==='diario'?null:categories[group];
    const folder=label?join(inbox.folder,label):inbox.folder;
    await mkdir(folder,{recursive:true});
    const temporary=join(staging,randomBytes(6).toString('hex')+extname(file.name).toLowerCase());
    await drive.fetchFile(file.id,temporary);
    let target=join(folder,basename(file.name));
    for(let n=2;await stat(target).then(()=>true,()=>false);n++){
      target=join(folder,basename(file.name,extname(file.name))+' ('+n+')'+extname(file.name));
    }
    await rename(temporary,target);
  }

  async function checkOnce({force=false}={}){
    if(!enabled) return status();
    if(await drive.role().catch(()=>'')!=='creador'){info={...info,pending:null,error:''};return status();}
    const date=now();
    const listing=await drive.importFiles();
    if(!listing) return status();
    const state=await load();
    const pairs=pendingPairs(listing.files,state.done);
    info={...info,url:listing.url,pending:pairs.length,lastCheck:date.toISOString(),error:''};
    if(!pairs.length||!(force||inWindow(date))) return status();
    const today=localDate(date);
    const remaining=Math.max(0,perDay-(state.days[today]||0));
    if(!remaining){
      if(force) inbox.log('Drive: ya se importaron '+perDay+' simulacros hoy. El resto queda para mañana.');
      return status();
    }
    const staging=join(root,'.drive-descargas');
    await mkdir(staging,{recursive:true});
    try{
      for(const pair of pairs.slice(0,remaining)){
        try{
          for(const file of pair.files) await place(file,pair.group,staging);
        }catch(error){
          inbox.log('Drive: no se pudo descargar «'+pair.title+'»: '+error.message,'error');
          break;
        }
        for(const file of pair.files) state.done[file.id]={name:file.name,at:date.toISOString()};
        state.days[today]=(state.days[today]||0)+1;
        // Conserva solo los últimos 60 días del contador.
        state.days=Object.fromEntries(Object.entries(state.days).sort().slice(-60));
        await atomicJson(stateFile,state);
        info.pending--;
        inbox.log('Drive: «'+pair.title+'» descargado de PARA IMPORTAR ('+categories[pair.group]+'). Se importará en la bandeja.');
      }
    }finally{await rm(staging,{recursive:true,force:true}).catch(()=>{});}
    void inbox.scan();
    return status();
  }
  function check(options){
    if(!running) running=checkOnce(options).catch(error=>{info={...info,error:error.message};return status();}).finally(()=>{running=null;});
    return running;
  }
  async function status(){
    const state=await load().catch(()=>({days:{}}));
    return {enabled,folder:'PARA IMPORTAR',url:info.url,perDay,window:hourLabel(fromHour)+'–'+hourLabel(toHour),
      today:state.days?.[localDate(now())]||0,pending:info.pending,lastCheck:info.lastCheck,error:info.error,
      active:inWindow(now())};
  }
  function start(){
    if(!enabled||timer) return;
    void check();
    timer=setInterval(()=>void check(),interval);
    timer.unref?.();
  }
  function stop(){clearInterval(timer);timer=null;}
  return {start,stop,check,status};
}
