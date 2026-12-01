import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchFinalizedPayroll} from '../src/lib/finalizedPayroll.js';

test('web does not treat permission or transport failures as a legacy draft', async () => {
 const args={organizationId:'test',month:'2026-11',sessionClient:{auth:{getSession:async()=>({data:{session:{access_token:'test-only'}}})}}};
 const req=(status,body)=>async(path,config)=>{
   assert.equal(path,'/api/payroll/finalized?organizationId=test&month=2026-11');
   assert.equal(config.headers.Authorization,'Bearer test-only');
   assert.equal(config.cache,'no-store');
   return Response.json(body,{status});
 };
 assert.equal(await fetchFinalizedPayroll({...args,request:req(404,{ok:false,error:'DOCUMENT_SOURCE_NOT_FOUND'})}),null);
 await assert.rejects(fetchFinalizedPayroll({...args,request:req(403,{ok:false,error:'FORBIDDEN'})}),/PAYROLL_READ_FAILED/);
 await assert.rejects(fetchFinalizedPayroll({...args,request:req(200,{ok:true,data:{schemaVersion:1,state:'FINALIZED',organizationId:'different',periodStart:'2026-11-01'}})}),/PAYROLL_READ_FAILED/);
});
