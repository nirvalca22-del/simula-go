// Caso real de referencia: simulacro del día 20/02/2024 (MP4 + PDF sin claves).
// Si un cambio en la vinculación rompe este caso, la importación diaria dejaría de ser fiable.
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {enrichPdf,rankingFromClosing} from '../server/enrichment.mjs';
import {answerStatements,spokenAnnouncements,alignQuestions,isJunk} from '../server/alignment.mjs';
import {explicitAnswer} from '../server/audio-evidence.mjs';

// El caso real vive en test/private/ (no se publica). Sin ese archivo la prueba se omite.
const privateCase=new URL('./private/real-2024-02-20.json.gz',import.meta.url);
const available=existsSync(privateCase);
const fixture=available?JSON.parse(gunzipSync(readFileSync(privateCase))):{preguntas:[],transcripcion:[],esperado:[],ranking:[]};
const realTest=(name,fn)=>test(name,{skip:!available&&'falta test/private/real-2024-02-20.json.gz'},fn);
const segments=fixture.transcripcion.map(([start,end,text])=>({start,end,text}));
const fresh=()=>fixture.preguntas.map(q=>({...q,respuesta_correcta:'',explicacion_detallada:'',audio_inicio_segundos:null,audio_fin_segundos:null}));

realTest('caso real 20/02/2024: las 20 claves, textos y extractos quedan vinculados',async()=>{
  const questions=fresh();
  const {sources,recap}=await enrichPdf(questions,[],segments,fixture.duracion,{ready:false},undefined,{});
  for(const expected of fixture.esperado){
    const question=questions.find(q=>q.id===expected.id), source=sources[expected.id];
    assert.equal(question.respuesta_correcta,expected.clave,'clave de la pregunta '+expected.id);
    assert.ok(source?.transcript?.length>80,'texto de clase de la pregunta '+expected.id);
    assert.equal(source.kind,'explanation','pregunta '+expected.id+' marcada como explicación');
    assert.ok(Math.abs(source.audioRange.start-expected.inicio)<=3,`inicio de la ${expected.id}: ${source.audioRange.start} ≠ ${expected.inicio}`);
    assert.ok(Math.abs(source.audioRange.end-expected.fin)<=3,`fin de la ${expected.id}: ${source.audioRange.end} ≠ ${expected.fin}`);
  }
  // Los extractos van en orden y no se solapan.
  const ranges=fixture.esperado.map(e=>sources[e.id].audioRange);
  for(let i=1;i<ranges.length;i++) assert.ok(ranges[i].start>=ranges[i-1].end-.01);
  // El texto de la pregunta 7 no arrastra el cierre de la 6.
  assert.doesNotMatch(sources[7].transcript,/en la 6, la respuesta correcta es la A/);
  const ranking=rankingFromClosing(segments,20,fixture.duracion,recap);
  assert.deepEqual(ranking.entries.map(e=>[e.place,e.name,e.points]),fixture.ranking);
});

const row=(start,end,text)=>({start,end,text});

test('reconoce los cierres con clave en las formas habladas de la docente',()=>{
  const found=answerStatements([
    row(0,5,'Por lo tanto, en la 4, la respuesta correcta es la A.'),
    row(10,15,'Marcamos como respuesta correcta en la cinco la B.'),
    row(20,25,'Entonces en la 12 matamos como respuesta correcta la A.'),
    row(30,36,'Muy bien, en la catorce entonces la B. Quince sobre el error de comprensión'),
    row(40,45,'Eso en la pregunta número 3.')
  ],20);
  assert.deepEqual(found.map(f=>[f.number,f.key]),[[4,'A'],[5,'B'],[12,'A'],[14,'B'],[3,'']]);
});

test('detecta anuncios a mitad de tramo y descarta números que no anuncian preguntas',()=>{
  const bank={questions:[{number:15,prompt:'Sobre el error de comprensión culturalmente condicionado, señale',options:{a:'x',b:'y'}}]};
  const found=spokenAnnouncements([
    row(0,8,'Muy bien, en la catorce entonces la B. Quince sobre el error de comprensión culturalmente condicionado.'),
    row(10,12,'4, doctores.'),
    row(14,18,'Muy bien, pasamos ahora a la 5.'),
    row(20,24,'Seguimos avanzando y dice la dos.'),
    row(30,34,'13 años tenía la menor cuando ocurrieron los hechos.'),
    row(40,44,'Entonces, en la 17, la respuesta correcta es la A.')
  ],20,{bank});
  assert.deepEqual(found.map(f=>f.number),[15,4,5,2]);
  assert.ok(found[0].start>2,'la hora del anuncio cae dentro del tramo, no en su inicio');
});

test('alinea en orden: el anuncio parecido tras el cierre manda sobre una mención posterior',()=>{
  const bank={questions:[12,13,14].map(number=>({number,prompt:'Señale qué afirmación es incorrecta',options:{a:'uno dos',b:'tres cuatro'}}))};
  const rows=[
    row(0,4,'12, doctores. Dentro de las causas de justificación.'),
    row(30,36,'Entonces en la 12 matamos como respuesta correcta la A.'),
    row(37,39,'Tres, doctores.'),
    row(40,60,'Pues bien, a este error se refiere la pregunta número 13 y buscamos la incorrecta.'),
    row(90,95,'Entonces, en la 13 la incorrecta es la B. 14, doctores.'),
    row(96,120,'Señale en qué reside la diferencia.')
  ];
  const statements=answerStatements(rows,14);
  const aligned=alignQuestions(bank,rows,{statements,candidates:[{number:13,start:40,strong:true}]});
  assert.deepEqual(aligned.map(a=>[a.number,Math.round(a.start)]),[[12,0],[13,37],[14,94]]);
});

test('el ruido de Whisper no cuenta como voz y las letras dichas por su nombre se reconocen',()=>{
  assert.equal(isJunk(row(0,17,'>>')),true);
  assert.equal(isJunk(row(0,3,'[Música]')),true);
  assert.equal(isJunk(row(0,3,'Buenas noches, doctores.')),false);
  const question={prompt:'Señale qué afirmación no corresponde',options:{a:'x',b:'y',c:'z',d:'w'}};
  assert.equal(explicitAnswer('la respuesta correcta sería la de de de.',question),'d');
  assert.equal(explicitAnswer('pero la que no corresponde es la D.',question),'d');
  assert.equal(explicitAnswer('El que no corresponde sería la alternativa A.',question),'a');
});

realTest('lee la fecha de títulos con el formato de los archivos diarios (dd.mm.aa)',async()=>{
  const {inferMeta}=await import('../server/review.mjs');
  assert.deepEqual(inferMeta('(20.02.24) DERECHO PENAL'),{fecha:'2024-02-20',tema:'Derecho Penal'});
  assert.equal(inferMeta('(05-03-24) procesal penal').fecha,'2024-03-05');
  assert.equal(inferMeta('Simulacro 31.02.24').fecha,'');
  assert.deepEqual(inferMeta('20.02.24_DERECHO_PENAL'),{fecha:'2024-02-20',tema:'Derecho Penal'});
});
