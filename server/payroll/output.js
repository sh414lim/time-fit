import {payrollEnabled,isPayrollPilot} from './releaseGate.js';
import {createHash,randomUUID} from 'node:crypto';
import {authenticatedUser,financeRest,financeServerConfigured} from '../api/_finance-server.js';
import {ensure,hasText} from './domain.js';
import {payrollWorkbook} from './xlsx.js';
import {payrollPdf} from './payslip.js';
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const call=(rest,name,body)=>rest('rpc/timefit_payroll_v1_'+name,{method:'POST',body:JSON.stringify(body)});
export function loadDocumentSource({organizationId,runId,actorId,staffId=null},{rest=financeRest}={}) {
  ensure([organizationId,runId,actorId].every(x=>typeof x==='string'&&uuid.test(x))&&
    (staffId===null||typeof staffId==='string'&&uuid.test(staffId)),'INVALID_SCOPE');
  return call(rest,'document_source',{p_org:organizationId,p_run:runId,p_actor:actorId,p_staff:staffId});
}
// Worker integration point: the caller supplies a trusted renderer and a verified payment date.
export async function issuePersonalPayslip({organizationId,runId,actorId,staffId,verifiedPaidOn,templateVersion},{rest=financeRest,render}={}) {
  ensure(staffId&&hasText(templateVersion)&&templateVersion.length<=40,'INVALID_DOCUMENT');
  const input=await loadDocumentSource({organizationId,runId,actorId,staffId},{rest});
  const confirmed=input.employees.find(employee=>employee.employee?.id===staffId)?.actualPayDate;
  ensure(confirmed==null||confirmed===verifiedPaidOn,'PAYMENT_DATE_CONFLICT');
  const documentId=randomUUID();
  const data=await payrollPdf({...input,employees:input.employees.map(s=>s.employee.id===staffId?{...s,actualPayDate:verifiedPaidOn}:s)},staffId,{documentId,render});
  ensure(data.bytes.length<=3145728,'DOCUMENT_FAILED');
  const hash=createHash('sha256').update(data.bytes).digest('hex');
  return call(rest,'issue_payslip',{p_org:organizationId,p_run:runId,p_staff:staffId,p_actor:actorId,
    p_doc:documentId,p_template:templateVersion,p_paid_on:verifiedPaidOn,p_pdf:data.bytes.toString('base64'),p_sha:hash});
}
export function registerExportHandler({configured=financeServerConfigured,auth=authenticatedUser,rest=financeRest,
 enabled=payrollEnabled, inPilot=enabled===payrollEnabled?isPayrollPilot:()=>true}={}) {
  return async(req,res)=>{
    res.setHeader('Cache-Control','private, no-store');
    const fail=(status,error)=>res.status(status).json({ok:false,error});
    if(!enabled()) return fail(404,'NOT_FOUND');
    if(req.method!=='GET') return fail(405,'METHOD_NOT_ALLOWED');
    const {organizationId,runId}=req.query??{};
    if(![organizationId,runId].every(x=>typeof x==='string'&&uuid.test(x))) return fail(400,'INVALID_SCOPE');
    if(!inPilot(organizationId)) return fail(404,'NOT_FOUND');
    if(!configured()) return fail(503,'NOT_CONFIGURED');
    try {
      if(typeof req.headers.authorization!=='string'||!/^Bearer [^\s]+$/i.test(req.headers.authorization)) return fail(401,'UNAUTHENTICATED');
      const session=await auth(req);
      if(!session?.user?.id) return fail(401,'UNAUTHENTICATED');
      const run=await loadDocumentSource({organizationId,runId,actorId:session.user.id},{rest});
      const {fileName,bytes}=await payrollWorkbook(run);
      res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition',`attachment; filename="${fileName}"`);
      res.setHeader('X-Content-Type-Options','nosniff');
      return res.status(200).send(bytes);
    } catch(error) {
      if(error.detail==='FORBIDDEN') return fail(403,'FORBIDDEN');
      if(error.detail==='DOCUMENT_SOURCE_NOT_FOUND') return fail(404,'DOCUMENT_SOURCE_NOT_FOUND');
      return fail(502,'DOCUMENT_FAILED');
    }
  };
}
