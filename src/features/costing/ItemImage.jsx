import React,{useEffect,useRef,useState} from 'react';
import { MAX_IMAGE_BYTES,normalizeItemImage } from '../../../shared/costing/itemMedia.js';
import s from './AdminWorkspace.module.css';

const previews=new Map();
export function clearImagePreviews(){previews.clear();}
function remember(key,value){previews.delete(key);previews.set(key,value);if(previews.size>64)previews.delete(previews.keys().next().value);}
async function prepare(file){
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>10*1024*1024)throw new Error('JPG·PNG·WebP 이미지 10MB 이하를 선택해 주세요.');
  const bitmap=await createImageBitmap(file);
  try{
    if(!bitmap.width||!bitmap.height||bitmap.width*bitmap.height>50000000)throw new Error('이미지 크기를 확인해 주세요.');
    const scale=Math.min(1,1200/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    const context=canvas.getContext('2d');context.fillStyle='#ffffff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(bitmap,0,0,canvas.width,canvas.height);
    let blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.84));
    if(blob?.size>MAX_IMAGE_BYTES)blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.6));
    if(!blob||blob.size>MAX_IMAGE_BYTES)throw new Error('이미지가 너무 복잡합니다. 크기를 줄여 다시 선택해 주세요.');
    const bytes=new Uint8Array(await blob.arrayBuffer());let binary='';for(let n=0;n<bytes.length;n+=32768)binary+=String.fromCharCode(...bytes.subarray(n,n+32768));
    return {mimeType:blob.type,base64:btoa(binary)};
  }finally{bitmap.close();}
}
export function ItemImage({image,name,api,organizationId,cacheKey}){
  const ref=useRef(null),[state,setState]=useState({}),[retry,setRetry]=useState(0);const path=image?.source==='upload'?image.path:null;
  const key=cacheKey+':'+path,remote=image?.source==='url'?image.url:null;
  useEffect(()=>{
    let active=true;setState({});if(!path)return;
    const cached=previews.get(key);if(cached&&Date.parse(cached.expiresAt)>Date.now()){setState(cached);return;}
    const load=async()=>{try{const result=await api.signImage(organizationId,path);if(active){remember(key,result.data);setState(result.data);}}catch{if(active)setState({failed:true});}};
    const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){observer.disconnect();load();}},{rootMargin:'100px'});if(ref.current)observer.observe(ref.current);
    return()=>{active=false;observer.disconnect();};
  },[key,path,remote,api,organizationId,retry]);
  if(!image)return null;
  const url=image.source==='url'?image.url:state.url;
  return <div ref={ref} className={s.itemImage}>{url&&!state.failed?<img src={url} alt={name+' 이미지'} loading="lazy" referrerPolicy="no-referrer" onError={()=>setState({failed:true})}/>:state.failed?<button type="button" className={s.textButton} aria-label={name+' 이미지 다시 불러오기'} onClick={()=>{previews.delete(key);setRetry(v=>v+1);}}>이미지 재조회</button>:<span aria-label="이미지 준비 중">◇</span>}</div>;
}
export function ImageField({value,onChange,api,organizationId,cacheKey,onBusy}){
  const [url,setUrl]=useState(value?.source==='url'?value.url:''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  return <section className={s.formSection} aria-label="메뉴·재료 이미지"><h3>이미지</h3><p className={s.help}>사진을 업로드하거나 HTTPS 이미지 주소를 연결하세요. 사진은 가볍게 최적화해 비공개로 저장합니다.</p>
    <div className={s.imageEditor}><ItemImage image={value} name="등록" api={api} organizationId={organizationId} cacheKey={cacheKey}/><div><label className={s.fileButton}>{busy?'이미지 저장 중…':'사진 선택'}<input type="file" accept="image/jpeg,image/png,image/webp" aria-label="이미지 파일 선택" disabled={busy} onChange={async e=>{const file=e.target.files?.[0];e.target.value='';if(!file)return;setError('');setBusy(true);onBusy(true);try{const prepared=await prepare(file),result=await api.uploadImage(organizationId,prepared);remember(cacheKey+':'+result.data.image.path,result.data);onChange(result.data.image);setUrl('');}catch(err){setError(err.message||'사진을 저장하지 못했습니다.');}finally{setBusy(false);onBusy(false);}}}/></label>{value&&<button type="button" className={s.textButton} disabled={busy} onClick={()=>{onChange(null);setUrl('');setError('');}}>연결 해제</button>}</div></div>
    <div className={s.inlineControls}><label className={s.field}><span>이미지 URL</span><input type="url" value={url} maxLength={2048} placeholder="https://…" onChange={e=>setUrl(e.target.value)} disabled={busy}/></label><button type="button" className={s.secondary} disabled={busy||!url.trim()} onClick={()=>{try{onChange(normalizeItemImage({source:'url',url:url.trim()}));setError('');}catch(err){setError(err.message);}}}>주소 적용</button></div>
    {error&&<p className={s.alert} role="alert">{error}</p>}
  </section>;
}
