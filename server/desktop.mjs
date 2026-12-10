import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {makeServer} from './index.mjs';
import {desktopNetwork} from './network.mjs';

const [root,statePath,instance,version]=process.argv.slice(2);
if(!root||!statePath||!/^[a-f0-9]{32}$/.test(instance||'')){
  console.error('El lanzador no pudo identificar la instalación.');
  process.exit(1);
}
const port=Number(process.env.PORT||4173);
if(!Number.isInteger(port)||port<1||port>65535){
  console.error('El puerto configurado en .env no es válido.');
  process.exit(1);
}
const network=desktopNetwork(process.env,port);
const server=makeServer({env:{...process.env,DATA_DIR:process.env.DATA_DIR||join(root,'data'),SAA_INSTANCE:instance},network});
server.once('error',error=>{
  if(error.code==='EADDRINUSE'){
    console.error('El puerto '+port+' está ocupado. Si la versión anterior está abierta, ciérrala y vuelve a abrir SIMULA-GO.');
  }else{
    console.error('Servidor local: '+(error.code||error.message));
  }
  process.exitCode=1;
});
server.listen(port,network.host,async()=>{
  try{
    await writeFile(statePath,JSON.stringify({port,instance,version}),{mode:0o600});
    console.log('Servidor disponible en http://localhost:'+port);
  }catch{
    console.error('No se pudo guardar el estado de inicio.');
    server.close(()=>{process.exitCode=1;});
  }
});
