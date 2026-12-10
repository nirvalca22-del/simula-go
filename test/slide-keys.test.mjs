import assert from 'node:assert/strict';
import {test} from 'node:test';
import {explicitSlideKeys} from '../server/documents.mjs';
import {enrichPdf} from '../server/enrichment.mjs';

const sample=[1,2,3,4,5].map(id=>({
  id,enunciado:'Pregunta '+id,alternativas:['A','B','C','D'].map(letra=>({letra,texto:letra})),respuesta_correcta:''
}));

test('asocia filas de una tabla de claves y conserva su diapositiva',async()=>{
  const slides=[
    'Notas de la clase\n1 - B\n2 - C',
    'CLAVES\n1 - D 3–A\n2: B | 4) (C)\n5 - J\nEjemplo 5 - B\nTabla de respuestas'
  ];
  const questions=structuredClone(sample);
  const {sources}=await enrichPdf(questions,slides,[],0,{ready:false});
  assert.deepEqual(questions.map(q=>q.respuesta_correcta),['D','B','A','C','']);
  assert.deepEqual(sources,{1:{keySlide:2},2:{keySlide:2},3:{keySlide:2},4:{keySlide:2}});
  assert.equal(questions[0].audio_inicio_segundos,undefined);
});

test('mantiene pendientes las claves discrepantes y conserva las justificaciones explícitas',async()=>{
  const slides=[
    'Pregunta 1\nClave: B\nSustento: Explicación de la fuente.\nPregunta 3\nClave: B\nSustento: Concordancia entre fuentes.',
    'Tabla de respuestas\n1 - A; 2 - B; 3 - B; 4 - A\n4 - D',
    'Pregunta 3\nClave: B'
  ];
  const questions=structuredClone(sample);
  const {conflicts}=explicitSlideKeys(slides,questions);
  assert.deepEqual([...conflicts].sort(),[1,4]);
  const {sources}=await enrichPdf(questions,slides,[],0,{ready:false});
  assert.deepEqual(questions.map(q=>q.respuesta_correcta),['','B','B','','']);
  assert.equal(questions[2].explicacion_detallada,'Concordancia entre fuentes.');
  assert.deepEqual(sources,{2:{keySlide:2},3:{keySlide:2,slide:1}});
});
