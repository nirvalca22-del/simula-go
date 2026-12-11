import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readdir,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDriveImport,pendingPairs,groupOf} from '../server/drive-import.mjs';

const file=(id,name,folder=null,modifiedTime='2026-12-01T00:00:00Z')=>({id,name,folder,modifiedTime});
const files=[
  file('a1','Clase 20.01.25.mp4'),file('a2','Preguntas 20.01.25.pdf'),
  file('b1','Clase 18.01.25.mp4'),file('b2','Preguntas 18.01.25.pdf'),
  file('c1','Nocturno 19.01.25.mp3','Simulacro nocturno'),file('c2','Nocturno 19.01.25.pdf','Simulacro nocturno'),
  file('d1','Solo audio 21.01.25.mp4'),
  file('e1','Otra 22.01.25.mp4','Carpeta rara'),file('e2','Otra 22.01.25.pdf','Carpeta rara')
];

test('pares pendientes de PARA IMPORTAR: por tipo, completos y del más antiguo al más nuevo', ()=>{
  assert.equal(groupOf(null),'diario');
  assert.equal(groupOf('simulacro NOCTURNO'),'nocturno');
  assert.equal(groupOf('Carpeta rara'),null);
  const pairs=pendingPairs(files);
  assert.deepEqual(pairs.map(pair=>[pair.group,pair.date,pair.files.map(item=>item.id)]),[
    ['diario','2025-01-18',['b1','b2']],['nocturno','2025-01-19',['c1','c2']],['diario','2025-01-20',['a1','a2']]]);
  assert.equal(pendingPairs(files,{b1:{},b2:{}}).length,2);
  // Nombres reales: dos PDF por fecha (cuestionario «Sin marcar» + diapositivas) y fecha con espacio.
  const real=pendingPairs([file('m','(28. 01.25) SIMULACRO PENAL.mp4','Simulacro del día'),file('p','(28. 01.25) SIMULACRO PENAL.pdf','Simulacro del día'),
    file('q','(28.01.25) Simulacro (Sin marcar).pdf','Simulacro del día')]);
  assert.deepEqual(real.map(pair=>[pair.group,pair.date,pair.title,pair.files.map(item=>item.role+':'+item.id)]),
    [['diario','2025-01-28','(28. 01.25) SIMULACRO PENAL',['media:m','questionnaire:q','presentation:p']]]);
});

test('descarga solo en la ventana nocturna, respeta el cupo y pone cada par en la cola', async()=>{
  const root=await mkdtemp(join(tmpdir(),'simulago-drive-'));
  try{
    let clock=new Date(2026,11,11,15,0),busy=false;
    const fetched=[],queued=[];
    const drive={role:async()=>'creador',importFiles:async()=>({url:'https://drive.google.com/drive/folders/x',files}),
      fetchFile:async(id,path)=>{fetched.push(id);await writeFile(path,id);}};
    const intake=async job=>{
      if(busy) throw Object.assign(new Error('ocupado'),{retry:true});
      const roles=Object.fromEntries(await Promise.all(Object.entries(job.files).map(async([role,path])=>[role,await readFile(path,'utf8')])));
      queued.push({group:job.group,date:job.date,title:job.title,roles});
    };
    const importer=createDriveImport({drive,intake,root,now:()=>clock,perDay:2});
    let status=await importer.check();
    assert.equal(status.pending,3);
    assert.equal(fetched.length,0,'fuera de la ventana no descarga');
    assert.equal(status.window,'02:00–08:00');
    assert.equal(status.folder,'SIMULA-GO/PARA IMPORTAR');
    clock=new Date(2026,11,12,2,30);
    status=await importer.check();
    assert.deepEqual(queued,[
      {group:'diario',date:'2025-01-18',title:'Clase 18.01.25',roles:{media:'b1',questionnaire:'b2'}},
      {group:'nocturno',date:'2025-01-19',title:'Nocturno 19.01.25',roles:{media:'c1',questionnaire:'c2'}}]);
    assert.equal(status.today,2);
    assert.equal(status.pending,1);
    assert.equal(status.activity.phase,'idle');
    assert.match(status.events[0].text,/Nocturno 19\.01\.25.*procesando/);
    assert.deepEqual(await readdir(join(root,'.drive-descargas')),[],'las descargas temporales se borran');
    clock=new Date(2026,11,12,5,0);
    status=await importer.check({force:true});
    assert.equal(fetched.length,4,'cupo agotado por hoy');
    assert.match(status.events[0].text,/ya se importaron 2/i);
    // Si la cola está llena, el par queda pendiente para la próxima revisión.
    clock=new Date(2026,11,13,3,0);busy=true;
    status=await importer.check();
    assert.equal(status.pending,1);
    assert.equal(status.today,0);
    busy=false;
    status=await importer.check();
    assert.equal(queued.at(-1).date,'2025-01-20');
    assert.equal(status.pending,0);
    // A cualquier hora, el botón de actualizar (force) trae lo nuevo dentro del cupo.
    files.push(file('f1','Dominical 23.01.25.mp4','Simulacro dominical'),file('f2','Dominical 23.01.25.pdf','Simulacro dominical'));
    clock=new Date(2026,11,14,16,0);
    await importer.check({force:true});
    assert.equal(queued.at(-1).group,'dominical');
  }finally{await rm(root,{recursive:true,force:true});}
});

test('sin vincular Drive como creador no se toca nada', async()=>{
  const root=await mkdtemp(join(tmpdir(),'simulago-drive-'));
  try{
    const drive={role:async()=>'alumno',importFiles:async()=>{throw new Error('no debería listar');},fetchFile:async()=>{}};
    const status=await createDriveImport({drive,intake:async()=>{},root}).check({force:true});
    assert.equal(status.pending,null);
    assert.equal(status.error,'');
  }finally{await rm(root,{recursive:true,force:true});}
});
