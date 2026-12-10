import {randomBytes,timingSafeEqual,createHash} from 'node:crypto';
import {profiles} from './repository.mjs';
import {JobError} from './schema.mjs';

const hash=value=>createHash('sha256').update(value).digest();
const lifetime=24*60*60*1000;
const cookie='saa_session';

export function createAccounts(password='1234'){
  const sessions=new Map(),failures=new Map();
  const verifier=hash(password);
  const key=req=>/(?:^|;\s*)saa_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie||'')?.[1];
  function verify(req,res,{login,password:provided},secure){
    const peer=req.socket.remoteAddress;
    const prior=failures.get(peer)||{count:0,until:0};
    if(prior.count>=12&&prior.until>Date.now()) throw new JobError('Demasiados intentos. Espera un minuto.',429);
    const account=typeof login==='string'&&profiles.find(profile=>profile.login===login.trim().toLowerCase());
    const authorized=typeof provided==='string'&&provided.length<=100&&timingSafeEqual(hash(provided),verifier);
    if(!account||!authorized){
      const count=prior.until>Date.now()?prior.count+1:1;
      failures.set(peer,{count,until:Date.now()+60000});
      throw new JobError('Revisa tu correo y contraseña.',401);
    }
    failures.delete(peer);
    sessions.delete(key(req));
    const token=randomBytes(32).toString('hex');
    sessions.set(token,{account,expires:Date.now()+lifetime});
    res.setHeader('Set-Cookie',cookie+'='+token+'; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400'+(secure?'; Secure':''));
    return account;
  }
  function active(req){
    const token=key(req),session=sessions.get(token);
    if(session&&session.expires>Date.now()) return session.account;
    sessions.delete(token);
    return null;
  }
  function logout(req,res,secure){
    sessions.delete(key(req));
    res.setHeader('Set-Cookie',cookie+'=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'+(secure?'; Secure':''));
  }
  return {verify,active,logout};
}
