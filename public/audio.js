export function boundedTime(time,start,end){
  return Math.min(end,Math.max(start,time));
}

export function clipAudio(audio,{update,onError}){
  let selected=null, frame=0, request=0;
  const publish=()=>{
    if(selected) update({...selected,time:boundedTime(audio.currentTime,selected.start,selected.end),playing:!audio.paused});
  };
  function tick(){
    if(!selected) return;
    if(audio.currentTime>=selected.end){
      if(!audio.paused) audio.pause();
      if(audio.currentTime>selected.end+.001) audio.currentTime=selected.end;
    }
    publish();
  }
  function monitor(){
    cancelAnimationFrame(frame);
    tick();
    if(!audio.paused) frame=requestAnimationFrame(monitor);
  }
  function enforceSeek(){
    if(selected&&(audio.currentTime<selected.start||audio.currentTime>selected.end)){
      audio.currentTime=boundedTime(audio.currentTime,selected.start,selected.end);
    }
    publish();
  }
  audio.addEventListener('timeupdate',tick);
  audio.addEventListener('seeking',enforceSeek);
  audio.addEventListener('play',monitor);
  audio.addEventListener('pause',publish);
  audio.addEventListener('error',()=>onError('No se pudo cargar el audio original de esta sesión.'));

  return {
    async play({id,start,end},speed){
      const sequence=++request;
      try{
        if(selected?.id===id&&!audio.paused){audio.pause();return;}
        if(audio.readyState===0){
          if(audio.error) throw audio.error;
          await new Promise((resolve,reject)=>{
            const onReady=()=>{clearTimeout(timeout);audio.removeEventListener('error',onFail);resolve();};
            const onFail=()=>{clearTimeout(timeout);audio.removeEventListener('loadedmetadata',onReady);reject(new Error('Audio no disponible'));};
            const timeout=setTimeout(()=>{
              audio.removeEventListener('loadedmetadata',onReady);
              audio.removeEventListener('error',onFail);
              reject(new Error('Tiempo de carga de audio agotado'));
            },15000);
            audio.addEventListener('loadedmetadata',onReady,{once:true});
            audio.addEventListener('error',onFail,{once:true});
          });
        }
        if(sequence!==request) return;
        if(!Number.isFinite(audio.duration)||start>=audio.duration) throw new Error('Intervalo fuera del audio');
        end=Math.min(end,audio.duration);
        if(selected?.id!==id||audio.currentTime<start||audio.currentTime>=end-.02){
          selected={id,start,end};
          audio.currentTime=start;
        }
        audio.playbackRate=speed;
        await audio.play();
      }catch{
        if(sequence===request) onError('No se pudo reproducir este fragmento. Pulsa el botón para volver a intentar.');
      }
    },
    seek(id,offset){
      if(selected?.id!==id) return;
      audio.currentTime=boundedTime(selected.start+offset,selected.start,selected.end);
      tick();
    },
    speed(id,value){
      if(selected?.id===id) audio.playbackRate=value;
    },
    stop(){
      request++;
      audio.pause();
      cancelAnimationFrame(frame);
      selected=null;
      audio.removeEventListener('timeupdate',tick);
      audio.removeEventListener('seeking',enforceSeek);
      audio.removeEventListener('play',monitor);
      audio.removeEventListener('pause',publish);
    }
  };
}
