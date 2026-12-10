// Alineación secuencial de preguntas sobre la clase.
// Las preguntas se resuelven en orden: cada una empieza después de que la docente
// cierra la anterior y antes de que anuncie su propia clave. Dentro de esa ventana
// la búsqueda del enunciado es mucho más fiable que en toda la grabación.
import {signature,compare} from './audio-evidence.mjs';

const fold=value=>String(value||'').normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();
const words=text=>fold(text).match(/[a-z0-9]+/g)||[];

const UNITS='uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte veintiuno veintidos veintitres veinticuatro veinticinco veintiseis veintisiete veintiocho veintinueve'.split(' ');
const NUMBERS=new Map(UNITS.map((word,index)=>[word,index+1]));
NUMBERS.set('una',1);
for(const [index,tens] of ['treinta','cuarenta','cincuenta','sesenta','setenta','ochenta','noventa'].entries()){
  const base=(index+3)*10;
  NUMBERS.set(tens,base);
  for(const [i,unit] of UNITS.slice(0,9).entries()) NUMBERS.set(tens+' y '+unit,base+i+1);
}
const NUMBER=`(\\d{1,3}|${[...NUMBERS.keys()].sort((a,b)=>b.length-a.length).join('|')})`;
const toNumber=value=>/^\d+$/.test(value)?Number(value):NUMBERS.get(value)||0;

// Ruido típico de Whisper en silencios, música o cortinas.
export function isJunk(row){
  const text=String(row?.text||'').trim();
  return !/\p{L}{2,}/u.test(text)||
    /^(?:\[[^\]]*\]|\([^)]*\)|>+|subt[ií]tulos?\b.*|gracias(?: por ver)?\.?|m[uú]sica\.?)$/iu.test(text);
}

// Texto plegado que conserva los finales de oración como « . ».
const plain=text=>fold(text).replace(/[.!?]+/g,' . ').replace(/[^a-z0-9.]+/g,' ').replace(/\s+/g,' ').trim();

const keyStatement=new RegExp(
  `\\b(?:en|para) (?:la|el) (?:pregunta (?:numero )?)?${NUMBER} (?:\\. )?(?:doctores? |doctora )?(?:entonces )?(?:(?:marcamos|matamos|tenemos|ponemos|consideramos|damos) (?:como )?)?(?:la )?`+
  `(?:respuesta|clave|alternativa|incorrecta|correcta|que no corresponde)(?: correcta| incorrecta)?(?: (?:es|era|seria|vendria a ser))? `+
  `(?:la )?(?:alternativa |letra |opcion )?([a-e])\\b`,'g');
// «Marcamos como respuesta correcta en la cinco la B.»
const markedKey=new RegExp(`\\b(?:marcamos|matamos|tenemos|damos|ponemos) como (?:respuesta|clave)(?: correcta)? (?:en|para) (?:la|el) (?:pregunta (?:numero )?)?${NUMBER} (?:la )?(?:alternativa |letra )?([a-e])\\b`,'g');
// «en la catorce entonces la B.» o «en la 20, la B de bebé».
const bareKey=new RegExp(`\\b(?:en|para) (?:la|el) (?:pregunta (?:numero )?)?${NUMBER} (?:doctores? |doctora )?(?:entonces )?la ([a-e])(?= \\.| de | y |$)`,'g');
const closingMark=new RegExp(
  `\\beso (?:es |seria |fue )?(?:en|para) (?:la|el) (?:pregunta (?:numero )?)?${NUMBER}\\b|`+
  `\\ben la ${NUMBER} (?:doctores? )?(?:entonces )?la (?:respuesta|clave|incorrecta|correcta)\\b`,'g');

// Frases como «en la 14, la respuesta correcta es la B» o «eso en la pregunta número 3».
// Indican que la pregunta N se está cerrando: nunca son su inicio.
export function answerStatements(rows,count){
  const found=[];
  for(let index=0;index<rows.length;index++){
    const row=rows[index], next=rows[index+1];
    const own=plain(row.text);
    const text=next&&next.start-row.end<3?own+' '+plain(next.text):own;
    for(const [pattern,keyed] of [[keyStatement,true],[markedKey,true],[bareKey,true],[closingMark,false]]){
      for(const match of text.matchAll(pattern)){
        if(match.index>=own.length) continue; // la siguiente fila lo reportará
        const number=toNumber(match[1]||match[2]||'');
        if(number<1||number>count) continue;
        const key=keyed?match[2].toUpperCase():'';
        const at=timeAt(row,match.index/Math.max(1,own.length));
        const previous=found.find(item=>item.number===number&&(item.row===index||Math.abs(item.start-at)<2));
        if(previous){if(!previous.key) previous.key=key;continue;}
        found.push({row:index,number,key,start:at,end:match.index+match[0].length>own.length&&next?next.end:row.end});
      }
    }
  }
  return found.map(({row,...item})=>item).sort((a,b)=>a.start-b.start);
}

function timeAt(row,ratio,words=[],token=''){
  const estimate=row.start+(row.end-row.start)*Math.min(1,Math.max(0,ratio));
  if(!token||ratio<=0) return ratio<=0?row.start:estimate;
  const near=words.filter(word=>word.start>=row.start-.2&&word.start<=row.end&&plain(word.text)===token)
    .sort((a,b)=>Math.abs(a.start-estimate)-Math.abs(b.start-estimate))[0];
  return near&&Math.abs(near.start-estimate)<6?near.start:estimate;
}

const announcePattern=new RegExp(
  `^(?:(?:muy bien|bien|bueno|ya|y|entonces|ahora|ok|listo|doctores?)\\s+)*`+
  `(?:(?:pasamos|vamos|seguimos|continuamos)(?: ahora)? (?:a|con) (?:la|las|el) (?:pregunta )?(?:numero )?|`+
  `(?:seguimos avanzando|avanzamos|continuamos)(?: y)?(?: dice)? (?:con )?(?:la|el) (?:pregunta )?(?:numero )?|`+
  `(?:en )?la (?:pregunta )?(?:numero )?|pregunta (?:numero )?)?${NUMBER}(?: doctores?| doctora| dice| bien)?\\b(.*)$`);

// Anuncios hablados al inicio de una oración, también a mitad de un tramo:
// «4, doctores.», «pasamos ahora a la 5», «Vamos a las 11», «… la B. Quince sobre el error…».
export function spokenAnnouncements(rows,count,{bank,words=[]}={}){
  const found=[];
  const questions=new Map((bank?.questions||[]).map(q=>[q.number,q]));
  for(const [rowIndex,row] of rows.entries()){
    const text=plain(row.text);
    const sentences=text.split(' . ');
    let offset=0;
    for(const raw of sentences){
      const sentence=raw.replace(/ \.$/,'').trim();
      const position=offset;
      offset+=raw.length+3;
      const match=sentence.match(announcePattern);
      if(!match) continue;
      const number=toNumber(match[1]);
      if(number<1||number>count) continue;
      const rest=match[2].trim();
      // «la 4 la respuesta es…» es un cierre, y «13 años…» no es un anuncio.
      if(/^(?:la )?(?:respuesta|clave|correcta|incorrecta|alternativa correcta)\b|^(?:entonces )?la [a-e](?: de \w+)?$/.test(rest)) continue;
      if(/^(?:anos|dias|meses|horas|minutos|soles|por ciento|veces|de (?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|setiembre|septiembre|octubre|noviembre|diciembre))\b/.test(rest)) continue;
      const lead=sentence.slice(0,sentence.length-match[2].length);
      const explicit=/\b(?:pasamos|vamos|seguimos|continuamos|avanzamos|avanzando|pregunta)\b/.test(lead);
      const short=rest.split(' ').filter(Boolean).length<=4;
      let related=false;
      const question=questions.get(number);
      if(question&&!explicit&&!short){
        const following=[rest,...rows.slice(rowIndex+1).filter(next=>next.start<row.end+30).map(next=>next.text)].join(' ');
        const reference=signature([question.prompt,...Object.values(question.options)].join(' '));
        related=compare(reference,signature(following)).hits>=2;
      }
      if(!explicit&&!short&&!related) continue;
      const token=plain(match[1]).split(' ')[0];
      const start=timeAt(row,position/Math.max(1,text.length),words,token);
      found.push({number,start,end:row.end,source:'anuncio',strong:explicit,short});
    }
  }
  return found;
}

function promptStart(question){
  return signature(words(question.prompt).slice(0,40).join(' '));
}

// Busca la lectura del enunciado dentro de [from,to).
function readingWithin(question,rows,from,to){
  const reference=promptStart(question);
  let best=null;
  for(let index=0;index<rows.length;index++){
    const row=rows[index];
    if(row.start<from) continue;
    if(row.start>=to) break;
    const window=[];
    for(let j=index;j<rows.length&&rows[j].start<Math.min(to,row.start+30);j++) window.push(rows[j].text);
    const score=compare(reference,signature(window.join(' ')));
    if(!(score.hits>=3||score.quoted&&score.hits>=2)) continue;
    // La primera fila debe aportar algo del enunciado (no solo el contexto previo).
    const own=compare(reference,signature(row.text));
    if(own.hits<1&&!own.quoted) continue;
    if(!best||score.strength>best.strength) best={start:row.start,strength:score.strength};
  }
  return best;
}

/**
 * Devuelve un inicio por pregunta, en orden y sin solapes.
 * candidates: [{number,start,strong?}] de los detectores existentes (anuncios y enunciados).
 */
export function alignQuestions(bank,rows,{candidates=[],statements=[],closingStart=Infinity,duration=Infinity,words=[]}={}){
  const questions=bank.questions;
  const count=Math.max(0,...questions.map(q=>q.number));
  const speech=rows.filter(row=>!isJunk(row)&&row.start<closingStart);
  const firstSpeech=speech[0]?.start??0;
  const closes=new Map(),allCloses=new Map();
  for(const item of statements){
    if(item.start>=closingStart) continue;
    if(!closes.has(item.number)) closes.set(item.number,item);
    allCloses.set(item.number,[...(allCloses.get(item.number)||[]),item]);
  }
  const spoken=spokenAnnouncements(speech,count,{bank,words})
    .filter(item=>!candidates.some(other=>other.number===item.number&&Math.abs(other.start-item.start)<8));
  const pool=[...candidates,...spoken]
    .filter(item=>item.number>=1&&item.number<=count&&item.start<closingStart)
    .filter(item=>!statements.some(s=>s.number===item.number&&item.start>=s.start-8&&item.start<=s.end+1))
    .sort((a,b)=>a.start-b.start);

  const result=new Map();
  let previous=-Infinity;
  for(const [index,question] of questions.entries()){
    const number=question.number;
    const closedBefore=closes.get(questions[index-1]?.number);
    const from=Math.max(previous+5,closedBefore?closedBefore.start:-Infinity,index===0?firstSpeech-1:-Infinity);
    // Límite superior: la clave anunciada de esta pregunta o cualquier ancla de las siguientes.
    let to=Math.min(closingStart,duration);
    const own=closes.get(number);
    if(own&&own.start>from) to=Math.min(to,own.start+1);
    for(const later of questions.slice(index+1)){
      const close=closes.get(later.number);
      if(close&&close.start>from) to=Math.min(to,close.start);
      const strong=pool.find(item=>item.number===later.number&&item.strong&&item.start>from);
      if(strong) to=Math.min(to,strong.start);
    }
    const options=pool.filter(item=>item.number===number&&item.start>=from&&item.start<to);
    let chosen=options.find(item=>item.strong)||options[0];
    let source=chosen?.source||(chosen?'anuncio':'');
    if(closedBefore){
      // Un anuncio breve justo después de cerrar la pregunta anterior manda sobre
      // menciones posteriores («a este error se refiere la pregunta número 13»).
      const sounds=item=>item.number===number||number>=10&&item.number<10&&(number-item.number)%10===0;
      const right=spoken.find(item=>item.short&&sounds(item)&&item.start>=closedBefore.start&&
        item.start<=closedBefore.end+20&&item.start<to&&(!chosen||item.start<chosen.start));
      if(right){chosen=right;source='anuncio';}
    }
    if(!chosen){
      // Whisper confunde «trece» con «tres» o «diecinueve» con «nueve»: un anuncio breve
      // («Tres, doctores.») dentro de la ventana de la pregunta 13 es su inicio.
      const alike=spoken.find(item=>item.short&&item.start>=from&&item.start<to&&number>=10&&
        item.number<10&&(number-item.number)%10===0);
      if(alike){chosen=alike;source='anuncio';}
    }
    if(!chosen&&closedBefore){
      // Sin anuncio propio, la pregunta empieza con la oración que sigue al último
      // cierre de la anterior («… en la cinco la B.» → «Así como hay criterios…»).
      const last=(allCloses.get(questions[index-1].number)||[]).filter(item=>item.start<to).at(-1)||closedBefore;
      const after=speech.find(row=>row.start>=last.end-.05&&row.start<to);
      if(after){chosen={start:after.start};source='tras-cierre';}
    }
    if(!chosen){
      const reading=readingWithin(question,speech,from,to);
      if(reading){chosen=reading;source='enunciado';}
    }
    if(!chosen&&index===0){chosen={start:firstSpeech};source='inicio';}
    if(!chosen) continue;
    result.set(number,{number,start:chosen.start,source,estimated:source==='inicio'});
    previous=chosen.start;
  }
  const ordered=[...result.values()].sort((a,b)=>a.start-b.start);
  for(const [index,item] of ordered.entries()){
    const next=ordered[index+1];
    item.end=Math.min(next?.start??Infinity,closingStart,duration,next?Infinity:item.start+900);
  }
  return ordered;
}

export function statedKeys(statements){
  const keys=new Map();
  for(const item of statements){
    if(!item.key) continue;
    const current=keys.get(item.number);
    keys.set(item.number,current===undefined||current===item.key?item.key:null);
  }
  return keys;
}
