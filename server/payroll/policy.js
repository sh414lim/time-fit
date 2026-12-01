import {payrollEnabled,isPayrollPilot} from './releaseGate.js';
import { authenticatedUser, financeRest, financeServerConfigured } from '../api/_finance-server.js';
import {day,ensure,hasText} from './domain.js';
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const actions=new Set(['OT','NIGHT','HOLIDAY']);
function rules(input) {
  ensure(input&&typeof input==='object'&&hasText(input.approvalEvidence)&&['HALF_UP','FLOOR','CEIL'].includes(input.rounding),'INVALID_POLICY');
  const entries=Object.entries(input.multipliers??{}), coverage=Object.entries(input.baseCoverage??{});
  ensure(entries.length<=3&&coverage.length===entries.length&&entries.every(([k,v])=>actions.has(k)&&
     typeof v==='string'&&/^(?:0|[1-9]\d?)(?:\.\d{1,4})?$/.test(v)&&Number(v)>0&&['INCLUDED','EXCLUDED'].includes(input.baseCoverage?.[k])),'INVALID_POLICY');
  return {approvalEvidence:input.approvalEvidence,rounding:input.rounding,
    multipliers:Object.fromEntries(entries),baseCoverage:Object.fromEntries(coverage)};
}
export function policyHandler({configured=financeServerConfigured,auth=authenticatedUser,rest=financeRest,
 enabled=payrollEnabled, inPilot=enabled===payrollEnabled?isPayrollPilot:()=>true}={}) {
  return async (req,res)=>{
    res.setHeader('Cache-Control','private, no-store');
    const fail=(status,error)=>res.status(status).json({ok:false,error});
    if(!enabled()) return fail(404,'NOT_FOUND');
    if(!['GET','POST'].includes(req.method)) return fail(405,'METHOD_NOT_ALLOWED');
    const src=req.method==='GET'?req.query:req.body;
    const id=src?.organizationId;
    if(typeof id!=='string'||!uuid.test(id)) return fail(400,'INVALID_SCOPE');
    let change={};
    if(req.method==='POST'){
      try{
        ensure(Number.isSafeInteger(src.expectedVersion)&&src.expectedVersion>=0&&src.expectedVersion<=2147483647,'INVALID_VERSION');
        change={p_rules:rules(src.rules),p_start:day(src.effectiveFrom),p_end:src.effectiveTo==null?null:day(src.effectiveTo),
          p_expected:src.expectedVersion};
      }catch{return fail(400,'INVALID_POLICY');}
    }
    if(!inPilot(id)) return fail(404,'NOT_FOUND');
    if(!configured()) return fail(503,'NOT_CONFIGURED');
    try{
      if(typeof req.headers.authorization!=='string'||!/^Bearer [^\s]+$/i.test(req.headers.authorization)) return fail(401,'UNAUTHENTICATED');
      const session=await auth(req);
      if(!session?.user?.id) return fail(401,'UNAUTHENTICATED');
      const data=await rest('rpc/timefit_payroll_v1_manage_policy',{method:'POST',
        body:JSON.stringify({p_org:id,p_actor:session.user.id,...change})});
      return res.status(200).json({ok:true,data});
    }catch(e){
      if(e.detail==='FORBIDDEN') return fail(403,'FORBIDDEN');
      if(e.detail==='INVALID_POLICY') return fail(422,'INVALID_POLICY');
      if(['VERSION_CONFLICT','OVERLAPPING_VERSIONS','POLICY_PERIOD_LOCKED'].includes(e.detail)) return fail(409,e.detail);
      return fail(502,'POLICY_UNAVAILABLE');
    }
  };
}
