import {payrollEnabled,isPayrollPilot} from './releaseGate.js';
import { authenticatedUser, financeRest, financeServerConfigured } from '../api/_finance-server.js';

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const statuses={ FORBIDDEN:403,RUN_NOT_FOUND:404,STAFF_NOT_FOUND:404,VERSION_CONFLICT:409,
  IDEMPOTENCY_CONFLICT:409,RUN_LOCKED:409,REVIEW_REQUIRED:422,STALE_ATTENDANCE_REVIEW:409,REVISION_REASON_REQUIRED:422,INVALID_COMMAND:400 };
export function transitionHandler({configured=financeServerConfigured,auth=authenticatedUser,rest=financeRest,
  enabled=payrollEnabled, inPilot=enabled===payrollEnabled?isPayrollPilot:()=>true}={}) {
  return async (req,res)=>{
    res.setHeader('Cache-Control','private, no-store');
    const reply=(status,error)=>res.status(status).json({ok:false,error});
    if(!enabled()) return reply(404,'NOT_FOUND');
    if(req.method!=='POST') return reply(405,'METHOD_NOT_ALLOWED');
    const {organizationId,runId,expectedVersion,action,staffId,reason}=req.body??{};
    const key=req.headers['idempotency-key'];
    if (![organizationId,runId,key].every(x=>typeof x==='string'&&uuid.test(x))
        || !Number.isInteger(expectedVersion)||expectedVersion<0||expectedVersion>2_147_483_647
        || !['REVIEW','FINALIZE','REVISE'].includes(action)
        || (action==='REVIEW' ? typeof staffId!=='string'||!uuid.test(staffId) : staffId!=null)
        || (reason!=null&&(typeof reason!=='string'||reason.length>1000))) return reply(400,'INVALID_COMMAND');
    if(!inPilot(organizationId)) return reply(404,'NOT_FOUND');
    if(!configured()) return reply(503,'NOT_CONFIGURED');
    try {
      if(typeof req.headers.authorization!=='string'||!/^Bearer [^\s]+$/i.test(req.headers.authorization)) return reply(401,'UNAUTHENTICATED');
      const session=await auth(req);
      if(!session?.user?.id) return reply(401,'UNAUTHENTICATED');
      const result=await rest('rpc/timefit_payroll_v1_transition',{method:'POST',body:JSON.stringify({
        p_org:organizationId,p_run:runId,p_actor:session.user.id,p_key:key,p_version:expectedVersion,
        p_action:action,p_staff:staffId??null,p_reason:reason??null
      })});
      return res.status(200).json({ok:true,data:result});
    } catch(error) {
      const code=Object.hasOwn(statuses,error.detail)?error.detail:'PAYROLL_TRANSITION_FAILED';
      return reply(statuses[code]??502,code);
    }
  };
}
