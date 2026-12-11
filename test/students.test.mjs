import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {makeServer} from '../server/index.mjs';
import {encodeInvitation,readInvitation,decodeInvitation} from '../server/drive.mjs';
import {profiles} from '../server/repository.mjs';

const keys={clientId:'123-abc.apps.googleusercontent.com',clientSecret:'GOCSPX-abcdefghijkl'};
async function api(url,path,cookie,method='GET',data){
  return fetch(url+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(data!==undefined?{'Content-Type':'application/json'}:{}),Origin:url},
    body:data!==undefined?JSON.stringify(data):undefined});
}
async function login(url,name){
  const response=await api(url,'/api/login',null,'POST',{login:name,password:'1234'});
  return response.ok?response.headers.get('set-cookie').split(';')[0]:null;
}
async function withServer(run){
  const root=await mkdtemp(join(tmpdir(),'sgo-alumnos-'));
  const server=makeServer({env:{DATA_DIR:root},providers:{ready:false}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{await run('http://127.0.0.1:'+server.address().port,root);}
  finally{
    await new Promise(resolve=>server.close(resolve));
    await rm(root,{recursive:true,force:true});
  }
}

test('el código personal lleva el perfil del alumno y sigue sirviendo como código general',()=>{
  const code=encodeInvitation(keys,{id:'usuario-04',login:'nuevo@example.com',name:'Ana'});
  assert.deepEqual(readInvitation(code),{client:keys,user:{id:'usuario-04',login:'nuevo@example.com',name:'Ana'}});
  assert.deepEqual(decodeInvitation(code),keys);
  assert.equal(readInvitation(encodeInvitation(keys)).user,null);
});

test('el creador agrega, renombra y quita alumnos desde la app',async()=>{
  await withServer(async(url,root)=>{
    const creator=await login(url,'creador@example.com'),student=await login(url,'usuario02@example.com');
    assert.equal((await api(url,'/api/alumnos',student)).status,403);
    let list=await api(url,'/api/alumnos',creator).then(r=>r.json());
    assert.deepEqual(list.items.map(item=>item.login),['usuario02@example.com','usuario03@example.com']);
    assert.equal(list.driveLinked,false);

    assert.equal((await api(url,'/api/alumnos',creator,'POST',{name:'Ana',login:'correo-malo'})).status,422);
    assert.equal((await api(url,'/api/alumnos',creator,'POST',{name:'Repetido',login:'USUARIO02@example.com'})).status,409);
    const added=await api(url,'/api/alumnos',creator,'POST',{name:'Ana Pérez',login:' Ana@Example.com '});
    assert.equal(added.status,201);
    const ana=await added.json();
    assert.deepEqual([ana.login,ana.name,ana.id],['ana@example.com','Ana Pérez','usuario-04']);
    const saved=JSON.parse(await readFile(join(root,'perfiles.json'),'utf8'));
    assert.deepEqual(saved.map(item=>item.login),['creador@example.com','usuario02@example.com','usuario03@example.com','ana@example.com','invitado']);

    const anaSession=await login(url,'ana@example.com');
    assert.ok(anaSession,'el alumno nuevo puede ingresar');
    assert.equal((await api(url,'/api/alumnos/usuario-04',creator,'PATCH',{name:'Ana P.'})).status,200);
    const config=await api(url,'/api/config',anaSession).then(r=>r.json());
    assert.equal(config.profile.name,'Ana P.');

    assert.equal((await api(url,'/api/alumnos/creador',creator,'DELETE')).status,404);
    const removed=await api(url,'/api/alumnos/usuario-04',creator,'DELETE').then(r=>r.json());
    assert.match(removed.message,/ya no puede ingresar/);
    assert.equal((await api(url,'/api/exams',anaSession)).status,401,'su sesión deja de valer');
    assert.equal(await login(url,'ana@example.com'),null);
  });
  assert.equal(profiles.some(item=>item.login==='ana@example.com'),false);
});

test('el alumno activa su acceso en su PC con el código personal',async()=>{
  await withServer(async url=>{
    const code=encodeInvitation(keys,{id:'usuario-07',login:'luis@example.com',name:'Luis'});
    assert.equal(await login(url,'luis@example.com'),null);
    assert.equal((await api(url,'/api/alta',null,'POST',{code:encodeInvitation(keys)})).status,422,'el código general no da de alta');
    const enrolled=await api(url,'/api/alta',null,'POST',{code});
    assert.equal(enrolled.status,200);
    assert.deepEqual(await enrolled.json(),{login:'luis@example.com',name:'Luis'});
    const session=await login(url,'luis@example.com');
    assert.ok(session);
    const drive=await api(url,'/api/drive',session).then(r=>r.json());
    assert.equal(drive.configured,true,'el código también deja configurado el cliente de Drive');
    assert.equal((await api(url,'/api/alta',null,'POST',{code})).status,200,'repetir el alta no duplica el perfil');
    assert.equal(profiles.filter(item=>item.login==='luis@example.com').length,1);
  });
});
