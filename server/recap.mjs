const normalize=value=>value.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();
const oneToTwentyNine='uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte veintiuno veintidos veintitres veinticuatro veinticinco veintiseis veintisiete veintiocho veintinueve'.split(' ');
const countWords=new Map(oneToTwentyNine.map((word,index)=>[word,index+1]));
countWords.set('una',1);
countWords.set('un',1);
for(const [prefix,base] of [['treinta',30],['cuarenta',40],['cincuenta',50],['sesenta',60],['setenta',70],['ochenta',80],['noventa',90]]){
  countWords.set(prefix,base);
  for(const [i,unit] of oneToTwentyNine.slice(0,9).entries()) countWords.set(prefix+' y '+unit,base+i+1);
}
const counts='(?:[1-9]\\d{0,2}|'+[...countWords.keys()].reverse().join('|')+')';
const count=value=>/^\d+$/.test(value)?Number(value):countWords.get(value);
const letters=new Map(Object.entries({a:'a',b:'b',be:'b',ve:'b',c:'c',ce:'c',d:'d',de:'d',dededo:'d',e:'e',f:'f',efe:'f',g:'g',ge:'g',h:'h',hache:'h',i:'i',j:'j',jota:'j'}));

export function findRecap(chunks,questions) {
  const options=new Map(questions.map(q=>[q.number,q.options]));
  const pattern=new RegExp('(?:^|[\\s;,.:])(?:(pregunta|clave|numero)\\s+|(?:en\\s+)?la\\s+)?('+counts+')[\\s,.:)–—-]+(?:(?:la\\s+)?(respuesta(?:\\s+correcta)?)(?:\\s+(?:es|en|seria))?\\s*[:–—-]?\\s*|(es|seria|letra|marca)\\s*[:–—-]?\\s*)?(?:la\\s+)?(dededo|hache|jota|efe|be|ve|ce|de|ge|[a-j])\\b','g');
  const found=[];
  for(const [i,chunk] of chunks.entries()){
    const next=chunks[i+1];
    const body=normalize(chunk.text);
    const appended=next&&next.start-chunk.end<=4?body+' '+normalize(next.text):body;
    for(const match of appended.matchAll(pattern)){
      if(match.index>=body.length) continue;
      const number=count(match[2]), answer=letters.get(match[5]);
      if(!Object.hasOwn(options.get(number)||{},answer)) continue;
      const tail=appended.slice(match.index+match[0].length);
      // In continuous speech, “dos de los ...” is a quantity.
      if(!match[1]&&!match[3]&&!match[4]&&match[5]==='de'&&/^\s+(?:la|el|los|las|un)\b/.test(tail)) continue;
      found.push({number,answer,start:chunk.start,end:chunk.end,explicit:Boolean(match[1]||match[3]||match[4])});
    }
  }

  // Un repaso anunciado en voz alta («repasemos las claves», «vamos con las respuestas») vuelve explícitos
  // los pares número-letra que siguen dentro de los dos minutos posteriores.
  const announced=chunks.filter(chunk=>/\b(?:repas(?:o|emos|amos|ar)|vamos (?:a ver|con) las|ahora las)\s+(?:de\s+)?(?:las\s+)?(?:claves|respuestas(?: correctas)?)\b|\bclaves del (?:simulacro|examen)\b/.test(normalize(chunk.text)));
  for(const item of found){
    if(!item.explicit&&announced.some(chunk=>item.start>=chunk.start&&item.start-chunk.start<=120)) item.explicit=true;
  }
  const keys=new Map(), conflicts=new Set();
  for(let offset=0;offset<found.length;){
    const group=[found[offset++]];
    while(offset<found.length){
      const last=group.at(-1), next=found[offset];
      if(next.start-last.end>19||next.number<last.number||next.number>last.number+2) break;
      group.push(next);
      offset++;
    }
    const distinct=new Set(group.map(item=>item.number)).size;
    if(distinct<Math.min(4,questions.length)||distinct<2||
      distinct<5&&!group.some(item=>item.explicit)) continue;
    for(const item of group){
      const former=keys.get(item.number);
      if(former&&former.answer!==item.answer){conflicts.add(item.number);keys.delete(item.number);}
      else if(!conflicts.has(item.number)) keys.set(item.number,item);
    }
  }
  return {keys,conflicts};
}

const placeWords='uno|una|dos|tres|cuatro|cinco';
const rankMarkers='primer(?:o|a)?|segund[oa]|tercer(?:o|a)?|cuart[oa]|quint[oa]';
const rankOf=marker=>['primer','segund','tercer','cuart','quint'].findIndex(start=>marker.startsWith(start))+1;

export function findRanking(chunks,questionCount) {
  const introduction=/\b(?:ranking|cuadro de merito|resultados? (?:del |de la )|cual ha sido el resultado|cinco primeros|primeros cinco|primeros puestos|puntajes?|[0-9]+ participantes)\b/;
  const marker=new RegExp('\\b(?:('+rankMarkers+')\\s+(?:lugar|puesto)|(?:lugar|puesto)\\s+(?:numero\\s+)?([1-5]|'+placeWords+')\\b)','gi');
  const moments=chunks.flatMap((chunk,i)=>introduction.test(normalize(chunk.text))||[...chunk.text.matchAll(marker)].length?[i]:[]);
  const plainPoints=new RegExp('(?:^|\\s)(?:con|tiene|obtuvo|saco)\\s+('+counts+')(?![.,]\\d)\\b(?!\\s+(?:aciertos|respuestas?|preguntas?|correctas?|buenas?|de)\\b)');
  const subject=/\b(?:doctor(?:a)?|dr\.?|dra\.?)\s+/gi;
  const denominator=[String(questionCount),...[...countWords].filter(([,number])=>number===questionCount).map(([word])=>word)].join('|');
  const denominatorPattern=new RegExp('\\b('+counts+')\\s+de(?:\\s+las)?\\s+(?:'+denominator+')\\b');
  const spokenPointsPattern=new RegExp('\\b('+counts+')\\s+(?:punto|coma)\\s+('+counts+'|cero)\\b');
  let best=null;
  for(const index of moments){
    const at=chunks[index].start;
    const window=chunks.filter(chunk=>chunk.end>=at-35&&chunk.start<=at+95);
    const pieces=[];
    let body='';
    for(const chunk of window){
      pieces.push({index:body.length,at:chunk.start});
      body+=chunk.text.trim()+' ';
    }
    body=body.replace(/\*\*|__|`/g,mark=>' '.repeat(mark.length));
    const positions=[...body.matchAll(marker)];
    if(!positions.length) continue;
    const byPlace=new Map();
    for(const [i,entry] of positions.entries()){
      const place=entry[2]?count(normalize(entry[2])):rankOf(normalize(entry[1]));
      const end=entry.index+entry[0].length;
      const before=body.slice(Math.max(positions[i-1]?.index??0,entry.index-140),entry.index)
        .split(/[?!;]|(?<!\d)\.|\.(?!\d)/).at(-1);
      const after=body.slice(end,Math.min(end+130,positions[i+1]?.index??Infinity));
      const prevTitle=[...before.matchAll(subject)].at(-1);
      const explicitAfter=/^\s*(?:(?:es\s+)?para|corresponde a|es|fue|queda para|va para|lo ocupa)\b/iu.test(after)||
        /^\s*[:–—·]\s*\p{L}/u.test(after);
      const nameBefore=prevTitle&&!explicitAfter&&/\b(?:tiene|es|fue|ocupa|qued[oó]|obtuvo|sac[oó]|en)\b/iu.test(before.slice(prevTitle.index));
      const continuation=after.replace(/^\s*[:,–—·-]*\s*(?:el|la)\s+(?=doctor(?:a)?\b)/i,' ').split(/[?!;]|(?<!\d)\.|\.(?!\d)|\b(?:el|la)\s+doctor(?:a)?\s+/i)[0];
      const neighborhood=nameBefore?before.slice(prevTitle.index)+' '+continuation:continuation;
      const text=normalize(neighborhood);
      const achievement=text.match(new RegExp('\\b('+counts+')\\s*(?:aciertos|(?:respuestas?|preguntas?)\\s+correctas?|correctas?|buenas?)\\b'))||
        text.match(denominatorPattern);
      const pointMatch=text.match(/\b(\d{1,3}[.,]\d{1,2})\b/);
      const spokenOrInteger=text.match(new RegExp('\\b(?:(?:nota|calificacion|puntaje|obtuvo)(?:\\s+(?:de|es|final))?\\s*[:=]?\\s*)('+counts+')\\b'))||
        text.match(new RegExp('\\b('+counts+')\\s+puntos?\\b(?!\\s+(?:'+counts+'|cero)\\b)'));
      const spokenPoints=text.match(spokenPointsPattern);
      const score=achievement?count(achievement[1]):null;
      const points=pointMatch?Number(pointMatch[1].replace(',','.')):spokenPoints?
        Number(count(spokenPoints[1])+'.'+(count(spokenPoints[2])||0)):spokenOrInteger?count(spokenOrInteger[1]):
        !achievement&&plainPoints.test(text)?count(text.match(plainPoints)[1]):null;
      const given=(nameBefore?before.slice(prevTitle.index+prevTitle[0].length):continuation
        .replace(/^\s*[:,–—·-]*\s*(?:(?:es\s+)?para|corresponde a|es|fue|queda para|va para|lo ocupa)?\s*(?:el\s+|la\s+)?(?:doctor(?:a)?\s+)?/i,''))
        .split(/\b(?:ha|ha obtenido|presenta|obtuvo|con|y luego|nos|tiene|figura|ocupa|qued[oó]|sac[oó]|es|fue|nota|puntaje|calificaci[oó]n)\b|[,.;:·|\d]/i)[0].trim();
      const name=/^[\p{L}.'’ -]{3,75}$/u.test(given)?given:'';
      const part=pieces.findLast(part=>part.index<=entry.index);
      const row={place,score:score<=questionCount?score:null,points,name,at:part?.at??at};
      if(!name||!Number.isFinite(row.score)&&!Number.isFinite(points)) continue;
      const previous=byPlace.get(place);
      if(!previous||Number(row.score!=null)*2+Number(row.points!=null)>Number(previous.score!=null)*2+Number(previous.points!=null)) byPlace.set(place,row);
    }
    const entries=[...byPlace.values()].sort((a,b)=>a.place-b.place);
    const successes=entries.filter(entry=>Number.isFinite(entry.score));
    if(!entries.length||entries.length===1&&!introduction.test(normalize(body))) continue;
    const paired=successes.filter(entry=>entry.score>0&&Number.isFinite(entry.points));
    const scale=paired[0]?.points/paired[0]?.score;
    const pointsPerCorrect=paired.length>=2&&scale>0&&paired.every(entry=>Math.abs(entry.points-entry.score*scale)<.011)?scale:null;
    const result={entries,at:Math.min(...entries.map(entry=>entry.at)),end:Math.max(...entries.map(entry=>entry.at))+12,basis:successes.length?'aciertos':'nota',max:questionCount,pointsPerCorrect};
    if(!best||entries.length>best.entries.length||
      entries.length===best.entries.length&&successes.length>best.entries.filter(row=>Number.isFinite(row.score)).length) best=result;
  }
  return best;
}

