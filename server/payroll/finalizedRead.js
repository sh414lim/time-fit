import {payrollEnabled,isPayrollPilot} from './releaseGate.js';
import {authenticatedUser,financeServerConfigured,financeRest} from '../api/_finance-server.js';
import {documentData,paymentDate} from './documents.js';
import {loadDocumentSource} from './output.js';

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const valid=v=>typeof v==='string'&&uuid.test(v);
const monthKey=v=>typeof v==='string'&&/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(v);

export function finalizedPayrollView(source) {
  const r=documentData(source);
  return {
    schemaVersion:1,organizationId:r.organizationId,runId:r.id,revision:r.revision,state:r.state,currency:'KRW',
    periodStart:r.periodStart,periodEnd:r.periodEnd,scheduledPayDate:r.scheduledPayDate,
    employees:r.employees.map(s=>({
      staffId:s.employee.id,name:s.employee.name,employeeNo:s.employee.employeeNo??null,wageType:s.wageType,
      actualPayDate:paymentDate(r,s),gross:s.gross,deduction:s.deduction,net:s.net,
      earnings:s.earnings.map(({code,label,amount,formulaText,quantityMinutes,rate,multiplier})=>({
        code,label,amount,formulaText,quantityMinutes:quantityMinutes??null,rate:rate??null,multiplier:multiplier??null
      })),
      deductions:s.deductions.map(({code,label,amount})=>({code,label,amount})),
    })),
  };
}

export function finalizedPayrollHandler({configured=financeServerConfigured,auth=authenticatedUser,rest=financeRest,
 enabled=payrollEnabled, inPilot=enabled===payrollEnabled?isPayrollPilot:()=>true}={}) {
  return async (req,res)=>{
    res.setHeader('Cache-Control','private, no-store');
    const fail=(status,error)=>res.status(status).json({ok:false,error});
    if(!enabled()) return fail(404,'NOT_FOUND');
    if(req.method!=='GET'){res.setHeader('Allow','GET');return fail(405,'METHOD_NOT_ALLOWED');}
    const {organizationId,runId,month,staffId=null}=req.query??{};
    const byMonth=month!==undefined;
    if(!valid(organizationId)||(byMonth?(!monthKey(month)||runId!==undefined||staffId!==null):
      (!valid(runId)||(staffId!==null&&!valid(staffId)))))return fail(400,'INVALID_SCOPE');
    if(!inPilot(organizationId)) return fail(404,'NOT_FOUND');
    if(!configured())return fail(503,'NOT_CONFIGURED');
    if(typeof req.headers.authorization!=='string'||!/^Bearer [^\s]+$/i.test(req.headers.authorization))return fail(401,'UNAUTHENTICATED');
    try{
      const actorId=(await auth(req))?.user?.id;
      if(!valid(actorId))return fail(401,'UNAUTHENTICATED');
      const source=byMonth
        ? await rest('rpc/timefit_payroll_v1_finalized_month',{method:'POST',
          body:JSON.stringify({p_org:organizationId,p_month:month+'-01',p_actor:actorId})})
        : await loadDocumentSource({organizationId,runId,staffId,actorId},{rest});
      const data=finalizedPayrollView(source);
      if((byMonth?data.periodStart!==month+'-01':data.runId!==runId.toLowerCase())||data.organizationId!==organizationId.toLowerCase()||
        (staffId!==null&&(data.employees.length!==1||data.employees[0].staffId!==staffId.toLowerCase())))return fail(502,'PAYROLL_READ_FAILED');
      return res.status(200).json({ok:true,data});
    }catch(error){
      const code=error.detail;
      if(code==='FORBIDDEN')return fail(403,code);
      if(code==='DOCUMENT_SOURCE_NOT_FOUND')return fail(404,code);
      return fail(502,'PAYROLL_READ_FAILED');
    }
  };
}
