import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readdir,rm,writeFile} from 'node:fs/promises';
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
});

test('descarga solo en la ventana nocturna y respeta el cupo diario', async()=>{
  const root=await mkdtemp(join(tmpdir(),'simulago-drive-'));
  try{
    let clock=new Date(2026,11,11,15,0);
    const logs=[],fetched=[];
    const drive={role:async()=>'creador',importFiles:async()=>({url:'https://drive.google.com/drive/folders/x',files}),
      fetchFile:async(id,path)=>{fetched.push(id);await writeFile(path,id);}};
    const inbox={folder:join(root,'Bandeja'),log:text=>logs.push(text),scan:async()=>{}};
    const importer=createDriveImport({drive,inbox,root,now:()=>clock,perDay:2});
    let status=await importer.check();
    assert.equal(status.pending,3);
    assert.equal(fetched.length,0,'fuera de la ventana no descarga');
    assert.equal(status.window,'02:00–08:00');
    clock=new Date(2026,11,12,2,30);
    status=await importer.check();
    assert.deepEqual(fetched,['b1','b2','c1','c2']);
    assert.equal(status.today,2);
    assert.equal(status.pending,1);
    assert.deepEqual((await readdir(inbox.folder)).sort(),['Clase 18.01.25.mp4','Preguntas 18.01.25.pdf','Simulacro nocturno']);
    assert.deepEqual((await readdir(join(inbox.folder,'Simulacro nocturno'))).sort(),['Nocturno 19.01.25.mp3','Nocturno 19.01.25.pdf']);
    clock=new Date(2026,11,12,5,0);
    await importer.check({force:true});
    assert.equal(fetched.length,4,'cupo agotado por hoy');
    assert.match(logs.at(-1),/ya se importaron 2/);
    clock=new Date(2026,11,13,3,0);
    status=await importer.check();
    assert.deepEqual(fetched.slice(4),['a1','a2']);
    assert.equal(status.pending,0);
    // Fuera de la ventana, «Traer ahora» sí descarga (si queda cupo y hay pares).
    files.push(file('f1','Dominical 23.01.25.mp4','Simulacro dominical'),file('f2','Dominical 23.01.25.pdf','Simulacro dominical'));
    clock=new Date(2026,11,14,16,0);
    await importer.check({force:true});
    assert.deepEqual(fetched.slice(6),['f1','f2']);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('sin vincular Drive como creador no se toca nada', async()=>{
  const root=await mkdtemp(join(tmpdir(),'simulago-drive-'));
  try{
    const drive={role:async()=>'alumno',importFiles:async()=>{throw new Error('no debería listar');},fetchFile:async()=>{}};
    const status=await createDriveImport({drive,inbox:{folder:join(root,'Bandeja'),log(){},scan:async()=>{}},root}).check({force:true});
    assert.equal(status.pending,null);
    assert.equal(status.error,'');
  }finally{await rm(root,{recursive:true,force:true});}
});
