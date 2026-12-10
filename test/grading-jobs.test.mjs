import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,mkdir,rm,writeFile,copyFile,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {makeServer} from '../server/index.mjs';

const fixture=join(dirname(fileURLToPath(import.meta.url)),'fixtures','cuestionario-mixto.pdf');
const exam=title=>({titulo_simulacro:title,preguntas:[{id:1,enunciado:'¿Qué es una prueba reanudada?',
  alternativas:['A','B','C','D'].map(letra=>({letra,texto:'Opción '+letra})),respuesta_correcta:'A',
  explicacion_detallada:'',audio_inicio_segundos:null,audio_fin_segundos:null}]});
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const exists=path=>access(path).then(()=>true,()=>false);

async function api(url,path,cookie,method='GET',data){
  return fetch(url+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(data!==undefined?{'Content-Type':'application/json'}:{}),Origin:url},
    body:data!==undefined?JSON.stringify(data):undefined});
}
async function login(url,name='creador@example.com'){
  const response=await api(url,'/api/login',null,'POST',{login:name,password:'1234'});
  return response.headers.get('set-cookie').split(';')[0];
}
async function manifest(root,{id=randomUUID(),title='Examen reanudado',state='queued',copy=true,folder='trabajo-x'}={}){
  const dir=join(root,'trabajos',folder);
  await mkdir(dir,{recursive:true});
  const pdf=join(dir,'questionnaire.pdf');
  if(copy) await copyFile(fixture,pdf);
  await writeFile(join(dir,'trabajo.json'),JSON.stringify({id,title,group:'diario',state,paths:{questionnaire:pdf}}));
  return {id,dir,pdf};
}
async function until(check,tries=100){
  for(let i=0;i<tries;i++){const value=await check();if(value) return value;await pause(50);}
  throw new Error('Tiempo de espera agotado');
}

test('un trabajo en cola se reanuda al abrir el servidor, se procesa y publica el simulacro',async()=>{
  const root=await mkdtemp(join(tmpdir(),'sgo-jobs-'));
  let server,calls=[];
  try{
    const {id,dir,pdf}=await manifest(root);
    server=makeServer({env:{DATA_DIR:root},providers:{ready:false},
      processVideo:async options=>{
        calls.push({questionnaire:options.questionnaire,title:options.title,existsAtCall:await exists(options.questionnaire)});
        return {exam:exam(options.title),sources:{},markdown:'',note:'',duration:0};
      }});
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const url='http://127.0.0.1:'+server.address().port;
    const creator=await login(url),guest=await login(url,'invitado');
    assert.equal((await api(url,'/api/jobs',guest)).status,403);
    const job=await until(async()=>{
      const list=(await api(url,'/api/jobs',creator).then(r=>r.json())).jobs;
      const found=list.find(item=>item.id===id);
      return found?.state==='done'?found:null;
    });
    assert.equal(job.resumed,true);
    assert.equal(job.title,'Examen reanudado');
    assert.equal(job.group,'diario');
    assert.equal(job.examId,id);
    assert.equal(calls.length,1);
    assert.equal(calls[0].questionnaire,pdf);
    assert.equal(calls[0].existsAtCall,true);
    const items=(await api(url,'/api/exams',creator).then(r=>r.json())).items;
    assert.deepEqual(items.map(item=>[item.id,item.title,item.count]),[[id,'Examen reanudado',1]]);
    assert.equal(await exists(join(root,'Simulacros',id,'cuestionario.pdf')),true);
    await until(async()=>!(await exists(dir)));
  }finally{
    if(server) await new Promise(resolve=>server.close(resolve));
    await rm(root,{recursive:true,force:true});
  }
});

test('un manifiesto con archivos faltantes o ya terminado se descarta y no se procesa',async()=>{
  const root=await mkdtemp(join(tmpdir(),'sgo-jobs-'));
  let server,calls=0;
  try{
    const missing=await manifest(root,{folder:'trabajo-faltante',copy:false});
    const finished=await manifest(root,{folder:'trabajo-listo',state:'done'});
    server=makeServer({env:{DATA_DIR:root},providers:{ready:false},
      processVideo:async options=>{calls++;return {exam:exam(options.title),sources:{},markdown:'',note:'',duration:0};}});
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const url='http://127.0.0.1:'+server.address().port;
    const creator=await login(url);
    await until(async()=>!(await exists(missing.dir))&&!(await exists(finished.dir)));
    assert.equal(calls,0);
    assert.deepEqual((await api(url,'/api/jobs',creator).then(r=>r.json())).jobs,[]);
    assert.deepEqual((await api(url,'/api/exams',creator).then(r=>r.json())).items,[]);
  }finally{
    if(server) await new Promise(resolve=>server.close(resolve));
    await rm(root,{recursive:true,force:true});
  }
});

test('un trabajo cuyo procesamiento falla queda en estado failed tras reanudarse',async()=>{
  const root=await mkdtemp(join(tmpdir(),'sgo-jobs-'));
  let server;
  try{
    const {id}=await manifest(root);
    server=makeServer({env:{DATA_DIR:root},providers:{ready:false},processVideo:async()=>{throw new Error('fallo interno');}});
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const url='http://127.0.0.1:'+server.address().port;
    const creator=await login(url);
    const job=await until(async()=>(await api(url,'/api/jobs',creator).then(r=>r.json())).jobs.find(item=>item.id===id&&item.state==='failed'));
    assert.equal(job.resumed,true);
    assert.match(job.detail,/no pudo completar/);
    assert.deepEqual((await api(url,'/api/exams',creator).then(r=>r.json())).items,[]);
  }finally{
    if(server) await new Promise(resolve=>server.close(resolve));
    await rm(root,{recursive:true,force:true});
  }
});
