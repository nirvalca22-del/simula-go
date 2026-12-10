import {readFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';

const folder=new URL('./vendor/',import.meta.url);
const readAsset=name=>readFile(new URL(name,folder));

export async function withPdfium(file,read){
  const {PDFiumLibrary}=await import(new URL('pdfium/pdfium.mjs',folder));
  const engine=await PDFiumLibrary.init({wasmBinary:await readAsset('pdfium/pdfium.wasm')});
  let document;
  try{
    document=await engine.loadDocument(await readFile(file));
    return await read(document);
  }finally{
    try{document?.destroy();}
    finally{engine.destroy();}
  }
}

export async function createOcr(questionnaire){
  const {default:createCore}=await import(new URL('tesseract/core.cjs',folder));
  const core=await createCore({
    wasmBinary:await readAsset('tesseract/tesseract-core-lstm.wasm'),
    print:()=>{},printErr:()=>{}
  });
  core.FS.writeFile('/spa.traineddata',gunzipSync(await readAsset('tesseract/spa.traineddata.gz')));
  const api=new core.TessBaseAPI();
  if(api.Init(null,'spa',1,null)!==0){
    core.destroy(api);
    throw new Error('No se pudo iniciar el reconocimiento en español.');
  }
  api.SetPageSegMode(questionnaire?6:3);

  return {
    async text(page){
      const {originalWidth,originalHeight}=page.getOriginalSize();
      const longest=Math.max(originalWidth,originalHeight);
      if(!Number.isFinite(longest)||longest<=0) return '';
      const {width,height,data}=await page.render({
        scale:Math.min(4,2800/longest),
        colorSpace:'Gray',renderFormFields:false
      });
      if(!data.some(pixel=>pixel<190)) return '';
      if(questionnaire){
        // Remove pale row shading and rules that separate a question number from its text.
        for(let i=0;i<data.length;i++) if(data[i]>187) data[i]=255;
      }
      core.FS.writeFile('/input',Buffer.concat([Buffer.from('P5\n'+width+' '+height+'\n255\n'),data]));
      try{
        if(api.SetImageFile(1,0)!==0) throw new Error('No se pudo abrir la imagen de la página.');
        api.SetSourceResolution(250);
        if(api.Recognize(null)!==0) throw new Error('No se pudo reconocer el texto de la página.');
        return api.GetUTF8Text().trim();
      }finally{
        api.Clear();
        core.FS.unlink('/input');
      }
    },
    close(){
      api.End();
      core.destroy(api);
    }
  };
}
