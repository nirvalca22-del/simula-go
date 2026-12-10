export function createLive(){
  const streams=new Set();
  function write(stream,frame){
    if(stream.response.destroyed||!stream.response.write(frame)) stream.response.destroy();
  }
  function open(response,profile,active){
    response.writeHead(200,{
      'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache, no-transform',
      'X-Accel-Buffering':'no'
    });
    const stream={response,profile,active};
    streams.add(stream);
    response.on('close',()=>streams.delete(stream));
    write(stream,'retry: 2500\n\nevent: ready\ndata: {}\n\n');
  }
  function change(profile){
    for(const stream of streams){
      if(!stream.active()){
        stream.response.end();
        continue;
      }
      if(!profile||stream.profile===profile) write(stream,'event: catalogue\ndata: {}\n\n');
    }
  }
  const heartbeat=setInterval(()=>{
    for(const stream of streams){
      if(stream.active()) write(stream,': heartbeat\n\n');
      else stream.response.end();
    }
  },12000);
  heartbeat.unref();
  return {open,change,close:()=>{
    clearInterval(heartbeat);
    for(const stream of streams) stream.response.end();
    streams.clear();
  }};
}
