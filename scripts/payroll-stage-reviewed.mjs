import {open} from 'node:fs/promises';
import {stageTimeFitPayroll} from '../server/payroll/source.js';
import {isPayrollPilot,payrollEnabled} from '../server/payroll/releaseGate.js';
import {financeServerConfigured} from '../server/api/_finance-server.js';

const args=process.argv.slice(2);
const execute=args[0]==='--stage';
if(args.length!==2||(!execute&&args[0]!=='--check')){
  console.error('Usage: node scripts/payroll-stage-reviewed.mjs --check|--stage approved-packet.json');
  process.exitCode=2;
}else{
  const MAX=5*1024*1024;
  let errorCode='INVALID_PACKET';
  try{
    const f=await open(args[1],'r');
    let packet;
    try{
      const stat=await f.stat();
      if(!stat.isFile()||stat.size>MAX||(stat.mode&0o077)!==0)throw Error();
      const buffer=Buffer.alloc(MAX+1);
      const {bytesRead}=await f.read(buffer,0,buffer.length,0);
      if(bytesRead!==stat.size)throw Error();
      packet=JSON.parse(buffer.subarray(0,bytesRead).toString('utf8'));
    }finally{await f.close();}
    const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
    if(packet?.schemaVersion!==1||!uuid.test(packet.organizationId||'')||!uuid.test(packet.actorId||'')||
      !Array.isArray(packet.employeeInputs)||packet.employeeInputs.length<1||packet.employeeInputs.length>250)throw Error();
    const staffIds=new Set(packet.employeeInputs.map(e=>e?.employee?.id));
    if(staffIds.size!==packet.employeeInputs.length||![...staffIds].every(id=>typeof id==='string'&&uuid.test(id)))throw Error();
    if(!execute){console.log(JSON.stringify({ok:true,mode:'envelope-only',employees:staffIds.size}));}
    else{
      errorCode='STAGING_NOT_ENABLED';
      if(!payrollEnabled()||!isPayrollPilot(packet.organizationId)||!financeServerConfigured())throw Error();
      errorCode='STAGING_FAILED';
      const result=await stageTimeFitPayroll(packet);
      console.log(JSON.stringify({ok:true,runId:result.runId,lockVersion:result.lockVersion,status:result.status}));
    }
  }catch(e){
    // Never print manifest values, auth headers or untrusted upstream response details.
    console.error(JSON.stringify({ok:false,error:errorCode}));
    process.exitCode=1;
  }
}
