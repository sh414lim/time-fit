import { CostingError } from './decimal.js';

const bad=()=>{throw new CostingError('INVALID_INPUT','이미지 주소 또는 파일을 확인해 주세요.');};
const UUID='[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
export const MAX_IMAGE_BYTES=512*1024;
export function imagePath(value,organizationId){
  if(typeof value!=='string'||!new RegExp('^'+UUID+'/'+UUID+'/'+UUID+'\\.(?:png|jpg|webp)$').test(value)||organizationId&&value.split('/')[0]!==organizationId)bad();
  return value;
}
export function imageUrl(value){
  if(typeof value!=='string'||value.length>2048||/[\u0000-\u0020\u007f]/.test(value))bad();
  let u;try{u=new URL(value);}catch{bad();}
  if(u.protocol!=='https:'||u.username||u.password||u.hash||u.port&&!['443'].includes(u.port)||!/^([a-z0-9-]+\.)+[a-z]{2,63}$/.test(u.hostname)||/^[\d.]+$/.test(u.hostname)||u.hostname.includes(':')||/(?:^|\.)(?:localhost|local|internal|test|invalid)$/.test(u.hostname))bad();
  return u.href;
}
export function normalizeItemImage(value,organizationId){
  if(value==null)return null;
  if(typeof value!=='object'||Array.isArray(value))bad();
  const keys=Object.keys(value);
  if(value.source==='upload'&&keys.length===2&&keys.includes('path'))return {source:'upload',path:imagePath(value.path,organizationId)};
  if(value.source==='url'&&keys.length===2&&keys.includes('url'))return {source:'url',url:imageUrl(value.url)};
  return bad();
}
