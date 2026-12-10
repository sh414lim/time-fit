import { useCallback,useEffect,useRef,useState } from 'react';
import { readAdminCache,loadAdminCache,clearAdminCache } from './adminCache.js';
import { normalizeAdminCommand } from '../../../shared/costing/adminContracts.js';

export default function useAdminWorkspace(api,organizationId,onStockRefresh,cacheKey,locationId=null){
  const [state,setState]=useState(()=>{const data=readAdminCache(cacheKey);return data?{kind:'ready',data}:{kind:'idle'};}),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const generation=useRef(0),alive=useRef(true),writing=useRef(false),retries=useRef(new Map()),scope=useRef(organizationId);scope.current=organizationId;
  const refresh=useCallback(async()=>{
    if(scope.current!==organizationId)return;const current=++generation.current;setState(prev=>({kind:'loading',...(prev.data?.organizationId===organizationId?{data:prev.data}:{})}));
    try{const data=await loadAdminCache(cacheKey,async()=>{const result=await api.getAdminWorkspace(organizationId,locationId);if(result.data?.organizationId!==organizationId)throw new Error('사업장 자료를 확인할 수 없습니다.');return result.data;});if(data?.organizationId!==organizationId)throw new Error('사업장 자료를 확인할 수 없습니다.');if(alive.current&&current===generation.current)setState({kind:'ready',data});}
    catch(error){if(['SESSION_REQUIRED','SCOPE_FORBIDDEN'].includes(error.code))clearAdminCache();if(alive.current&&current===generation.current&&scope.current===organizationId)setState(prev=>({kind:error.code==='SESSION_REQUIRED'?'signed_out':error.code==='SCOPE_FORBIDDEN'?'forbidden':'error',error:error.message,...(prev.data?.organizationId===organizationId?{data:prev.data}:{})}));}
  },[api,organizationId,cacheKey,locationId]);
  useEffect(()=>{alive.current=true;retries.current.clear();const data=readAdminCache(cacheKey);setState(data?{kind:'ready',data}:{kind:'idle'});return()=>{alive.current=false;generation.current+=1;};},[refresh,cacheKey]);
  const submit=async(action,payload)=>{
    if(writing.current)throw new Error('이전 작업을 처리하고 있습니다.');
    const normalized=normalizeAdminCommand({action,payload,requestId:globalThis.crypto.randomUUID()});
    const signature=JSON.stringify({action,payload:normalized.payload});const requestId=retries.current.get(signature)||normalized.requestId;retries.current.set(signature,requestId);
    writing.current=true;setBusy(true);setMessage('');generation.current+=1;
    try{
      const result=await api.adminCommand(organizationId,{...normalized,requestId});
      if(result.data?.organizationId!==organizationId)throw new Error('저장 결과의 사업장을 확인할 수 없습니다.');
      retries.current.delete(signature);clearAdminCache();
      if(alive.current&&scope.current===organizationId){setMessage(action==='toss.import'?`${result.data.added}개 메뉴를 가져왔습니다. 기존 ${result.data.skipped}개 메뉴는 유지했습니다.`:'변경사항을 저장했습니다.');await refresh();onStockRefresh?.();}
      return result.data;
    }catch(error){if(alive.current&&scope.current===organizationId)setMessage(error.message||'저장하지 못했습니다.');throw error;}
    finally{writing.current=false;if(alive.current)setBusy(false);}
  };
  return {state,busy,message,refresh,submit,setMessage};
}
