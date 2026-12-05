import {resolve,relative,isAbsolute,sep} from 'node:path';

export function redactLocalAppData(value,local){
  if(!local)return value;
  const base=resolve(local),absolute=resolve(value),rel=relative(base,absolute);
  if(rel==='')return '$LOCALAPPDATA';
  if(rel!=='..'&&!rel.startsWith('..'+sep)&&!isAbsolute(rel))return '$LOCALAPPDATA/'+rel.split(sep).join('/');
  return value;
}
