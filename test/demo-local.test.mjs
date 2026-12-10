import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createDemoApi,demoExamId,demoProfiles} from '../public/demo-local.js';
import {demo} from '../public/demo.js';

test('la demostración conserva exámenes y avances y aplica los permisos de cada perfil',async()=>{
  const values=new Map();
  const storage={getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value)};
  const transport=createDemoApi(storage,{audio:'audio-de-prueba'});
  const config=await transport('/api/config');
  assert.equal(config.maxMB,600);
  assert.equal(config.profile.admin,true);
  assert.equal(demoProfiles.length,4);

  const {id}=await transport('/api/demo/import',{method:'POST',data:{title:'Ejemplo',group:'nocturno'}});
  const added=await transport('/api/exams/'+id);
  assert.deepEqual(added.exam.preguntas,demo.preguntas);
  assert.equal(added.audio,'audio-de-prueba');
  await transport('/api/exams/'+id,{method:'PATCH',data:{title:'Ejemplo organizado',group:'simulacro-jnj'}});
  const catalogue=await transport('/api/exams');
  assert.equal(catalogue.items.find(item=>item.id===id).group,'simulacro-jnj');

  const choose=id=>transport('/api/demo/profile',{method:'POST',data:{id}});
  await choose('demo-usuario-02');
  await assert.rejects(transport('/api/demo/import',{method:'POST',data:{title:'Ejemplo',group:'diario'}}),/creador/);
  await assert.rejects(transport('/api/exams/'+id,{method:'DELETE'}),/creador/);
  const answers=Object.fromEntries(demo.preguntas.map(question=>[question.id,question.respuesta_correcta]));
  await transport('/api/exams/'+id+'/progreso',{method:'PUT',data:{attempt:'intento',answers,current:2,deadline:0}});
  assert.equal((await transport('/api/exams')).items.find(item=>item.id===id).resumable,true);
  await transport('/api/exams/'+id+'/progreso',{method:'PUT',data:{attempt:'intento',answers,current:2,deadline:0,done:true}});
  const stored=(await transport('/api/exams')).items.find(item=>item.id===id);
  assert.equal(stored.completed,true);
  assert.equal(stored.last.correct,3);
  assert.equal(stored.last.points,20);

  await choose('demo-invitado');
  assert.equal((await transport('/api/exams')).items.find(item=>item.id===id).completed,false);
  assert.equal((await transport('/api/exams')).items.find(item=>item.id===demoExamId).resumable,false);
  await choose('demo-usuario-02');
  const reopened=createDemoApi(storage,{audio:'audio-de-prueba'});
  assert.equal((await reopened('/api/exams')).items.find(item=>item.id===id).completed,true);
});
