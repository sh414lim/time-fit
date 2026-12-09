// One current account/workplace snapshot. Navigation never starts a network read.
let snapshot=null,inflight=null,epoch=0;
export function readAdminCache(key){return snapshot?.key===key?snapshot.data:null;}
export function writeAdminCache(key,data){if(key)snapshot={key,data};}
export function clearAdminCache(){epoch+=1;snapshot=null;inflight=null;}
export async function loadAdminCache(key,loader){
  if(inflight&&inflight.key!==key||snapshot&&snapshot.key!==key)clearAdminCache();
  if(inflight?.key===key)return inflight.promise;
  const current=epoch;
  const promise=Promise.resolve().then(loader).then(data=>{if(current===epoch)writeAdminCache(key,data);return data;});
  inflight={key,promise};
  try{return await promise;}finally{if(inflight?.promise===promise)inflight=null;}
}
