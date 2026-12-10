const fold=value=>String(value).normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();
const words=text=>fold(text).match(/[a-z0-9]+/g)||[];
const common=new Set('para porque quien quienes como cuando todos todas dicho cosa caso casos cual cuales este esta estos estas sobre solo debe puede pueden cada derecho penal delito hechos siguiente senale indique afirma afirmacion correcta incorrecta entre mismo donde respecto unos unas tiene tener existe propio pues dice seria hace hecho esa ese aqui eso que por con del las los una uno al es se lo la el de'.split(' '));
const tokens=text=>words(text).filter(word=>word.length>=4&&!common.has(word));
const phrases=parts=>new Set(parts.slice(3).map((_,i)=>parts.slice(i,i+4).join(' ')));
const SPANISH_NUMBERS='primera segunda tercera cuarta quinta sexta septima octava novena decima once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte veintiuno veintidos veintitres veinticuatro veinticinco veintiseis veintisiete veintiocho veintinueve treinta'.split(' ');
const numbers=new Map(SPANISH_NUMBERS.map((name,index)=>[name,index+1]));
['uno','dos','tres','cuatro','cinco','seis','siete','ocho','nueve','diez'].forEach((name,i)=>numbers.set(name,i+1));
for(const [i,tens] of ['treinta','cuarenta','cincuenta','sesenta','setenta','ochenta','noventa'].entries()){
  numbers.set(tens,(i+3)*10);
}

function questionLabel(text){
  const normalized=fold(text);
  const match=normalized.match(/\b(?:pregunta|ejercicio)\s+(?:numero\s+)?(\d{1,3}|[a-z]+)(?:\s+y\s+(uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve))?\b/)||
    normalized.match(/\b(primera|segunda|tercera|cuarta|quinta|sexta|septima|octava|novena|decima)\s+pregunta\b/);
  if(!match) return 0;
  const number=Number(match[1])||numbers.get(match[1])||0;
  return number>=30&&number%10===0&&match[2]?number+numbers.get(match[2]):number;
}

export function explicitAnswer(text,question){
  const normalized=fold(text).replace(/[«»“”"'()]/g,' ')
    // Letras dichas por su nombre: «la respuesta correcta sería la de» → la d.
    .replace(/\b((?:respuesta(?: correcta)?|clave|correcta|incorrecta|alternativa)(?: (?:es|seria|era))?,? la) (de|be|ve|ce)\b/g,
      (all,head,name)=>head+' '+({de:'d',be:'b',ve:'b',ce:'c'})[name]);
  const answers=new Set();
  const pattern=/\b(?:respuesta(?: correcta)?\s+(?:es|seria)|respuesta correcta|(?:la )?clave(?: correcta)?(?:\s+es)?|correcta\s+es|marcamos|(?:es|seria)\s+la\s+(?:alternativa|opcion))\s*[: ,–-]*\s*(?:(?:la|letra|opcion|alternativa)\s+){0,3}([a-j])\b/g;
  for(const match of normalized.matchAll(pattern)){
    const before=normalized.slice(Math.max(0,match.index-30),match.index).replace(/\b(?:que|cual) no (?:corresponde|es correcta|es valida)\b|\bno corresponde\b/g,' ');
    if(/\b(?:no|si|cual|creen|podria)\b/.test(before.slice(-22))) continue;
    answers.add(match[1]);
  }
  if(question&&/\b(?:no corresponde|incorrecta|no es correcta|es falsa|excepcion)\b/.test(fold(question.prompt))){
    const ordinal=normalized.match(/\b(?:la que|el que|lo que) no corresponde (?:es|seria) (?:el|la) (primer[oa]?|segund[oa]|tercer[oa]?|cuart[oa])\b/);
    const negative=normalized.match(/\b(?:la|el|lo) (?:que no corresponde|incorrecta|falsa|excepcion)(?: (?:aqui|entonces|doctores?))? (?:es|seria|vendria a ser) (?:la |el )?(?:alternativa |opcion |letra )?([a-j])\b/);
    if(negative) answers.add(negative[1]);
    if(ordinal){
      const position=['primer','segund','tercer','cuart'].findIndex(prefix=>ordinal[1].startsWith(prefix));
      if(position>=0) answers.add('abcd'[position]);
    }
  }
  if(answers.size>1) return null;
  return answers.values().next().value;
}

export function statedOption(question,text){
  const normalized=words(text).join(' ');
  const matches=[];
  for(const [letter,answer] of Object.entries(question.options)){
    const label=words(answer).join(' ');
    const length=words(answer).length;
    if(length<2||length>7) continue;
    const found=new RegExp('\\b(?:es|ser|seria|responde como|se califica como) (?:un |una |el |la )?'+label+'\\b').exec(normalized);
    if(!found||/\b(?:no|ni|seria que|puede|cree)\b/.test(normalized.slice(Math.max(0,found.index-17),found.index))) continue;
    matches.push(letter);
  }
  return matches.length===1?matches[0]:undefined;
}

const why=/\b(?:el motivo|la raz[oó]n|por lo tanto|por eso|por consiguiente|en consecuencia|de ahi que|porque|ya que|puesto que|debido a|toda vez que|por cuanto|ello se debe|en efecto|ello determina|nos permiten|por ejemplo|de modo que)\b/i;
export const signature=text=>({distinct:new Set(tokens(text)),phrases:phrases(words(text))});
export function compare(reference,text){
  const hits=[...text.distinct].filter(word=>reference.distinct.has(word)).length;
  const quoted=[...text.phrases].some(phrase=>reference.phrases.has(phrase));
  return {hits,quoted,strength:hits+(quoted?5:0)};
}

function questionAnchor(questions,text){
  const title=questionLabel(text), evidence=signature(text);
  const rankings=questions.map(item=>({...item,...compare(item.prompt,evidence)}))
    .sort((a,b)=>b.strength-a.strength);
  const [top,second]=rankings;
  if(!top||title&&title!==top.number) return null;
  const margin=top.strength-(second?.strength||0);
  // Number alone never identifies a question. Long shared wording must also agree.
  if(title&&top.hits>=2&&margin>=2) return top.number;
  if(top.quoted&&top.hits>=3&&margin>=3||top.hits>=6&&margin>=4) return top.number;
  return null;
}

function optionAgrees(question,letter,passage){
  const text=signature(passage);
  const reference=signature(question.options[letter]);
  const match=compare(reference,text);
  const other=Math.max(0,...Object.entries(question.options).filter(([key])=>key!==letter)
    .map(([,option])=>compare(signature(option),text).strength));
  // Very short alternatives need confirmation from the PDF or a numbered cue.
  return match.hits>=Math.min(3,reference.distinct.size)&&match.hits>0&&match.strength>other;
}

export function questionOpenings(bank,chunks,words=[]){
  const refs=bank.questions.map(q=>({number:q.number,prompt:signature(q.prompt)}));
  const found=[];
  for(const [index,chunk] of chunks.entries()){
    const opening=chunk.text.split(/[?!;]|\.(?!\d)/)[0].trim();
    const reference=signature(opening);
    const scores=refs.map(q=>({number:q.number,...compare(q.prompt,reference)})).sort((a,b)=>b.strength-a.strength);
    const [top,second]=scores;
    if(!top||!top.quoted||top.hits<3||top.strength-(second?.strength||0)<3) continue;
    const heading=/^(?:(?:a ver|entonces|ahora|bueno)\s*[,.:]?\s*)*(?:en (?:la |el )?(?:pregunta )?\d+|(?:la |siguiente )?pregunta|señale|indique|cu[aá]l|qu[eé]|la condici[oó]n|es competente)\b/i.test(opening);
    const prior=chunks[index-1];
    if(!heading&&prior&&chunk.start-prior.end<1) continue;
    const first=words.find(word=>word.start>=chunk.start-.1&&word.start<chunk.end);
    found.push({number:top.number,start:first?.start??chunk.start,end:chunk.end});
  }
  return found;
}

export function hasSpokenSupport(question,rows,confirmed){
  const text=rows.map(row=>row.text).join(' ');
  const unique=new Set(tokens(text));
  const printed=new Set(tokens([question.prompt,...Object.values(question.options)].join(' ')));
  const newTerms=[...unique].filter(word=>!printed.has(word)).length;
  const reason=text.match(why);
  const explanation=reason?new Set(tokens(text.slice(reason.index+reason[0].length))).size:0;
  if(reason&&(confirmed?explanation>=2&&newTerms>=1:explanation>=4&&newTerms>=3)) return true;
  if(newTerms>=7&&(confirmed||compare(signature(question.prompt),signature(text)).hits>=3)){
    return rows.length>=2||/[.!?]\s+\p{L}/u.test(text);
  }
  return false;
}

export function auditTranscript(bank,transcript,documentConflicts=new Set()){
  const references=bank.questions.map(q=>({number:q.number,prompt:signature(q.prompt)}));
  const questions=new Map(bank.questions.map(q=>[q.number,q]));
  const chunks=transcript.filter(c=>c?.text&&c.start>=0&&c.end>c.start&&Number.isFinite(c.end))
    .map(chunk=>{
      const parts=chunk.text.split(/\s+/);
      if(parts.length>40&&new Set(words(chunk.text)).size/parts.length<.25){
        return {...chunk,text:parts.slice(0,24).join(' '),end:Math.min(chunk.end,chunk.start+10)};
      }
      return chunk;
    })
    .sort((a,b)=>a.start-b.start);
  const solutions=new Map(), conflicts=new Set(documentConflicts);
  let anchor=null;
  for(const [index,chunk] of chunks.entries()){
    const previous=chunks[index-1];
    const number=questionAnchor(references,chunk.text)
      ||(previous&&chunk.start-previous.end<4?questionAnchor(references,previous.text+' '+chunk.text):null);
    if(number&&number!==anchor?.number) anchor={number,start:chunk.start,index};
    else if(number&&chunk.start-anchor.start>200) anchor={number,start:chunk.start,index};
    if(!anchor||chunk.start-anchor.start>230) continue;
    const q=questions.get(anchor.number);
    const nextLabel=questionLabel(chunk.text);
    if(nextLabel&&nextLabel!==q.number){anchor=null;continue;}
    const spoken=explicitAnswer(chunk.text,q);
    const key=spoken===undefined?statedOption(q,chunk.text):spoken;
    if(key===null){conflicts.add(q.number);continue;}
    if(!key||!Object.hasOwn(q.options,key)||q.source?.optionConflict) continue;
    if(q.answer&&q.answer!==key){conflicts.add(q.number);continue;}

    const following=[];
    let end=chunk.end;
    for(const detail of chunks.slice(index+1,index+6)){
      if(detail.start-end>8||detail.end-chunk.start>72) break;
      const nextNumber=questionAnchor(references,detail.text)||questionLabel(detail.text);
      if(nextNumber&&nextNumber!==q.number) break;
      const nextKey=explicitAnswer(detail.text,q);
      if(nextKey===null||nextKey&&nextKey!==key) break;
      following.push(detail.text);
      end=detail.end;
    }
    const recent=chunks.slice(Math.max(anchor.index,index-12),index).filter(detail=>chunk.start-detail.start<=70);
    const after=[chunk.text,...following].join(' ');
    const passage=[...recent.map(detail=>detail.text),after].join(' ');
    if(!q.answer&&!optionAgrees(q,key,after)&&
      !(nextLabel===q.number&&optionAgrees(q,key,passage))&&statedOption(q,chunk.text)!==key) continue;
    const reason=after.match(why)||passage.match(why);
    const substantive=following.length&&tokens(following.join(' ')).length>=8&&
      (optionAgrees(q,key,after)||compare(signature(q.prompt),signature(following.join(' '))).hits>=3);
    if((!reason||tokens(reason.input.slice(reason.index)).length<4)&&!substantive) continue;
    const usePrevious=!substantive&&!after.match(why)&&recent.length>0;
    const candidate={number:q.number,answer:key,start:usePrevious?recent[0].start:chunk.start,end,
      explanation:usePrevious?passage:after};
    const existing=solutions.get(q.number);
    if(existing?.answer&&existing.answer!==key) conflicts.add(q.number);
    else if(!existing||candidate.end-candidate.start>existing.end-existing.start) solutions.set(q.number,candidate);
  }
  for(const number of conflicts) solutions.delete(number);
  return {solutions,conflicts};
}

export function matchesQuestionOpening(question,text){
  const spoken=signature(text);
  const matches=[question.prompt,...Object.values(question.options)].map(value=>compare(signature(value),spoken));
  return matches.some(({hits,quoted})=>quoted&&hits>=1||hits>=3);
}
