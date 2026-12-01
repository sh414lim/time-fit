import {payrollEnabled,payrollPilotId} from './releaseGate.js';
import {createHash} from 'node:crypto';
import {authenticatedUser, financeRest, financeServerConfigured} from '../api/_finance-server.js';
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export function ownPayslipsHandler({configured=financeServerConfigured,auth=authenticatedUser,rest=financeRest,
 enabled=payrollEnabled, pilotId=payrollPilotId}={}) {
  return async (req,res)=>{
    res.setHeader('Cache-Control','private, no-store');
    const fail=(status,error)=>res.status(status).json({ok:false,error});
    const org=pilotId();
    if(!enabled()||!org) return fail(404,'NOT_FOUND');
    if(req.method!=='GET') return fail(405,'METHOD_NOT_ALLOWED');
    const doc=req.query?.documentId;
    if(doc!==undefined&&(typeof doc!=='string'||!uuid.test(doc))) return fail(400,'INVALID_DOCUMENT');
    if(!configured()) return fail(503,'NOT_CONFIGURED');
    try {
      if(typeof req.headers.authorization!=='string'||!/^Bearer [^\s]+$/i.test(req.headers.authorization)) return fail(401,'UNAUTHENTICATED');
      const session=await auth(req);
      if(!session?.user?.id) return fail(401,'UNAUTHENTICATED');
      const data=await rest('rpc/timefit_payroll_v1_own_payslips_in_org',{method:'POST',body:JSON.stringify({p_actor:session.user.id,p_org:org,p_doc:doc??null})});
      if(doc===undefined) return res.status(200).json({ok:true,data});
      const bytes=Buffer.from(data.pdf,'base64');
      if(createHash('sha256').update(bytes).digest('hex')!==data.sha256) return fail(502,'DOCUMENT_FAILED');
      res.setHeader('Content-Type','application/pdf');
      res.setHeader('Content-Disposition',`attachment; filename="TimeFit_Payslip_${doc}.pdf"`);
      res.setHeader('X-Content-Type-Options','nosniff');
      return res.status(200).send(bytes);
    } catch(error) {
      return error.detail==='DOCUMENT_NOT_FOUND'?fail(404,'DOCUMENT_NOT_FOUND'):fail(502,'DOCUMENT_FAILED');
    }
  };
}
