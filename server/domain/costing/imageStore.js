import { randomUUID } from 'node:crypto';
import { CostingError } from '../../../shared/costing/decimal.js';
import { imagePath,MAX_IMAGE_BYTES } from '../../../shared/costing/itemMedia.js';

const bucket='timefit-food-images';
const invalid=()=>{throw new CostingError('INVALID_INPUT','이미지 파일을 확인해 주세요.');};
export function decodeImage(input){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['mimeType','base64'].includes(k)))invalid();
  const {mimeType,base64}=input;
  if(!['image/jpeg','image/png','image/webp'].includes(mimeType)||typeof base64!=='string'||base64.length>Math.ceil(MAX_IMAGE_BYTES/3)*4||!base64.length||base64.length%4!==0||!/^[A-Za-z0-9+/]*={0,2}$/.test(base64))invalid();
  const bytes=Buffer.from(base64,'base64');if(bytes.length<24||bytes.length>MAX_IMAGE_BYTES||bytes.toString('base64')!==base64)invalid();
  const png=bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&bytes.toString('ascii',12,16)==='IHDR';
  const jpg=bytes[0]===255&&bytes[1]===216&&bytes[2]===255&&bytes.at(-2)===255&&bytes.at(-1)===217;
  const webp=bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP'&&bytes.readUInt32LE(4)+8===bytes.length;
  if(!(mimeType==='image/png'&&png||mimeType==='image/jpeg'&&jpg||mimeType==='image/webp'&&webp))invalid();
  return {bytes,mimeType,extension:png?'png':jpg?'jpg':'webp'};
}
export function createImageStore({url=process.env.SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY,fetchImpl=globalThis.fetch}={}){
  const unavailable=()=>{throw new CostingError('SERVICE_UNAVAILABLE','이미지를 저장하거나 열 수 없습니다.');};
  const call=async(path,body,contentType='application/json')=>{
    if(!url||!key)unavailable();
    let result;try{result=await fetchImpl(new URL('/storage/v1/'+path,url),{method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':contentType,'x-upsert':'false'},body:contentType==='application/json'?JSON.stringify(body):body,signal:AbortSignal.timeout(15000)});}catch{unavailable();}
    const data=await result.json().catch(()=>null);if(!result.ok)unavailable();return data;
  };
  const sign=async(path,org)=>{
    imagePath(path,org);const data=await call('object/sign/'+bucket+'/'+path,{expiresIn:3600});const signed=data?.signedURL||data?.signedUrl;
    if(typeof signed!=='string')unavailable();
    const href=new URL(signed.startsWith('/object/')?'/storage/v1'+signed:signed,url);
    if(href.origin!==new URL(url).origin||!href.pathname.startsWith('/storage/v1/object/sign/'+bucket+'/'))unavailable();
    return {url:href.href,expiresAt:new Date(Date.now()+3600000).toISOString()};
  };
  return {sign,async upload(org,actor,input){const file=decodeImage(input),path=org+'/'+actor+'/'+randomUUID()+'.'+file.extension;imagePath(path,org);await call('object/'+bucket+'/'+path,file.bytes,file.mimeType);return {image:{source:'upload',path},...await sign(path,org)};}};
}
