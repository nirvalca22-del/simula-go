import {parentPort,workerData} from 'node:worker_threads';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createOcr,withPdfium} from './pdf-ocr.mjs';

// This isolated worker reads text and never calls the Canvas renderer.
// PDF.js initializes one default matrix when its display module is imported.
globalThis.DOMMatrix??=class TextWorkerMatrix{};

const vendor=new URL('./vendor/pdfjs/',import.meta.url);
const pageLimit=150;
const textLimit=8*1024*1024;
const tooManyPages='El documento supera 150 páginas.';
const tooMuchText='El documento contiene demasiado texto para una sola importación.';
const password='El PDF está protegido con contraseña. Importa una copia desbloqueada.';

export function pageLines(items){
  const lines=[];
  let line, end;
  for(const item of items){
    if(typeof item.str!=='string'||!item.str) continue;
    const [,,,,x,y]=item.transform;
    const tolerance=Math.max(1.8,Math.min(3.5,item.height*.26));
    if(!line||Math.abs(y-line.y)>tolerance||x<line.x-9){
      line={x,y,text:''};
      lines.push(line);
      end=undefined;
    }
    if(line.text&&!/\s$/.test(line.text)&&!/^\s/.test(item.str)&&
      end!==undefined&&x-end>Math.max(.75,item.height*.10)) line.text+=' ';
    line.text+=item.str;
    end=Math.max(end??x,x+item.width);
  }
  const left=Math.min(...lines.map(row=>row.x));
  return lines.map(row=>' '.repeat(Math.max(0,Math.min(72,Math.round((row.x-left)/3))))+row.text.trimEnd()).join('\n');
}

function containsScan({fnArray,argsArray},OPS){
  for(const [index,op] of fnArray.entries()){
    const args=argsArray[index]||[];
    if(op===OPS.paintImageXObject&&args[1]*args[2]>=40000) return true;
    if((op===OPS.paintInlineImageXObject||op===OPS.paintImageMaskXObject)&&args[0]?.width*args[0]?.height>=40000) return true;
  }
  return false;
}

async function readPages(file){
  const {getDocument,GlobalWorkerOptions,OPS}=await import(new URL('pdf.min.mjs',vendor));
  GlobalWorkerOptions.workerSrc=new URL('pdf.worker.min.mjs',vendor).href;
  const task=getDocument({
    data:new Uint8Array(await readFile(file)),
    cMapUrl:fileURLToPath(new URL('cmaps/',vendor)),cMapPacked:true,
    standardFontDataUrl:fileURLToPath(new URL('standard_fonts/',vendor)),
    wasmUrl:fileURLToPath(new URL('wasm/',vendor)),useWorkerFetch:false,verbosity:0,
    useSystemFonts:false,disableFontFace:true,isEvalSupported:false,enableXfa:false
  });
  try{
    const doc=await task.promise;
    if(doc.numPages>pageLimit) return {error:tooManyPages};
    const pages=[],scanned=[];
    let total=0;
    for(let index=1;index<=doc.numPages;index++){
      const page=await doc.getPage(index);
      try{
        const {items}=await page.getTextContent();
        const text=pageLines(items);
        total+=text.length;
        if(total>textLimit) return {error:tooMuchText};
        if(text.trim().length<80){
          const operators=await page.getOperatorList();
          if(containsScan(operators,OPS)||!text.trim()&&operators.fnArray.includes(OPS.constructPath)){
            scanned.push(index-1);
          }
        }
        pages.push(text);
      }finally{page.cleanup();}
    }
    return {pages,scanned};
  }finally{await task.destroy();}
}

function questionnaireMarkers(text){
  return text
    .replace(/^([ \t]*)(\d(?:[ \t]*\d){0,2})[ \t]*[.)»](?=[ \t]+\S)/gm,
      (_,indent,number)=>indent+number.replace(/[ \t]/g,'')+'.')
    .replace(/^([ \t]*)([a-j])\2(?=[.)][ \t]*\S)/gim,'$1$2');
}

async function recoverPages(file,original,progress,questionnaire){
  return withPdfium(file,async document=>{
    const pageCount=document.getPageCount();
    if(pageCount>pageLimit) return {error:tooManyPages};
    const pages=original?.pages??new Array(pageCount);
    const suspect=original?.scanned??Array.from({length:pageCount},(_,index)=>index);
    let ocr;
    try{
      for(const index of suspect){
        const page=document.getPage(index);
        try{
          const text=pages[index]??page.getText().replace(/\r\n?/g,'\n');
          pages[index]=text;
          if(!original&&text.trim().length>=80) continue;
          if(!original&&text.trim()&&![...page.objects()].some(object=>['image','form'].includes(object.type))) continue;
          progress(index+1,pageCount);
          ocr??=await createOcr(questionnaire);
          const recognised=await ocr.text(page);
          if(recognised&&(!text.trim()||recognised.length>text.trim().length+24)){
            pages[index]=questionnaire?questionnaireMarkers(recognised):recognised;
          }
        }catch{
          return {error:'No se pudo recuperar el texto de la página '+(index+1)+' del PDF. Comprueba que esa página se pueda visualizar completa.'};
        }finally{page.close();}
      }
      if(pages.reduce((total,page)=>total+page.length,0)>textLimit) return {error:tooMuchText};
      return {pages};
    }finally{ocr?.close();}
  });
}

async function load(file,progress,questionnaire){
  let original;
  try{original=await readPages(file);}
  catch(error){
    if(error?.name==='PasswordException') return {error:password};
  }
  if(original?.error) return original;
  if(original?.pages.some(page=>page.trim())&&!original.scanned.length) return {pages:original.pages};
  try{
    const result=await recoverPages(file,original?.scanned.length?original:null,progress,questionnaire);
    if(result.error||result.pages.some(page=>page.trim())) return result;
    return {error:'El PDF no contiene texto legible. Si es un escaneo, prueba con una copia más nítida.'};
  }catch(error){
    if(error?.message==='Password required or incorrect password') return {error:password};
    return {error:'Los lectores de PDF no pudieron abrir el archivo. Vuelve a descargarlo o guárdalo como una copia PDF y vuelve a importarlo.'};
  }
}

if(parentPort){
  parentPort.postMessage(await load(workerData.file,(page,total)=>
    parentPort.postMessage({progress:{page,total}}),workerData.questionnaire));
}
