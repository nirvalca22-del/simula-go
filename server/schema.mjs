const object=(properties)=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const string={type:'string'};
const letter={type:'string',enum:['A','B','C','D']};

export const examSchema=object({
  titulo_simulacro:string,
  preguntas:{type:'array',items:object({
    id:{type:'integer'},
    enunciado:string,
    alternativas:{type:'array',items:object({letra:letter,texto:string})},
    respuesta_correcta:letter,
    explicacion_detallada:string,
    audio_inicio_segundos:{type:'number'},
    audio_fin_segundos:{type:'number'}
  })}
});

export class JobError extends Error {
  constructor(message,status=422){super(message);this.status=status;}
}

export function validateExam(exam,duration){
  const isText=text=>typeof text==='string'&&text.trim();
  const exact=(value,schema)=>value&&typeof value==='object'&&!Array.isArray(value)&&
    Object.keys(value).length===schema.required.length&&schema.required.every(key=>Object.hasOwn(value,key));
  if(!exact(exam,examSchema)||!isText(exam.titulo_simulacro)||!Array.isArray(exam.preguntas)||!exam.preguntas.length||
    exam.preguntas.length>150){
    throw new JobError('No se encontró un simulacro completo. La clase debe incluir enunciados, cuatro alternativas y sus soluciones.');
  }
  const ids=new Set();
  let priorEnd=0;
  for(const q of exam.preguntas){
    const {id,enunciado,alternativas,respuesta_correcta,explicacion_detallada,audio_inicio_segundos:start,audio_fin_segundos:end}=q||{};
    if(!exact(q,examSchema.properties.preguntas.items)||!Number.isSafeInteger(id)||id<1||ids.has(id)||
      !isText(enunciado)||!isText(explicacion_detallada)||!Array.isArray(alternativas)||alternativas.length!==4||
      alternativas.some((option,index)=>!exact(option,examSchema.properties.preguntas.items.properties.alternativas.items)||
        option.letra!==letter.enum[index]||!isText(option.texto))||
      !letter.enum.includes(respuesta_correcta)||!Number.isFinite(start)||!Number.isFinite(end)||
      start<priorEnd-.025||end<=start||end>duration+.05){
      throw new JobError('El análisis produjo una pregunta o un intervalo inválido. Vuelve a procesar la clase.');
    }
    ids.add(id);
    priorEnd=end;
  }
  return exam;
}
