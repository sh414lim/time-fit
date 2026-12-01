\set ON_ERROR_STOP on
begin;
insert into auth.users select ('10000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid from generate_series(1,4) i;
insert into public.timefit_user_organizations(id,owner_id) values
 ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001'),
 ('20000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000004');
insert into public.timefit_user_staff values
 ('30000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002'),
 ('30000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000003');
insert into public.timefit_user_memberships select organization_id,user_id from public.timefit_user_staff;
insert into timefit_payroll_v1.runs(id,organization_id,issuer_name,period_start,period_end,scheduled_pay_date,revision,status,created_by)
 values('50000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','가상 사업장','2026-11-01','2026-11-30','2026-12-10',1,'CALCULATED','10000000-0000-0000-0000-000000000001');
insert into timefit_payroll_v1.snapshots(run_id,staff_id,gross,deduction,payload)
 values('50000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000002',2550000,267000,'{"attendance":{"lines":[]}}');
do $$
declare org uuid='20000000-0000-0000-0000-000000000001'; r uuid='50000000-0000-0000-0000-000000000001';
 _owner uuid='10000000-0000-0000-0000-000000000001'; worker uuid='10000000-0000-0000-0000-000000000002';
 stranger uuid='10000000-0000-0000-0000-000000000003'; staff uuid='30000000-0000-0000-0000-000000000002';
 k1 uuid='60000000-0000-0000-0000-000000000001';k2 uuid='60000000-0000-0000-0000-000000000002';
 k3 uuid='60000000-0000-0000-0000-000000000003'; doc uuid='70000000-0000-0000-0000-000000000001';
 a jsonb;b jsonb; f bytea=convert_to('%PDF-'||repeat('X',100),'UTF8'); hash text;
begin
 if has_function_privilege('authenticated','public.timefit_payroll_v1_transition(uuid,uuid,uuid,uuid,integer,text,uuid,text)','EXECUTE') then raise exception 'PUBLIC EXECUTE';end if;
 if has_schema_privilege('anon','timefit_payroll_v1','USAGE') then raise exception 'PUBLIC SCHEMA';end if;
 begin perform public.timefit_payroll_v1_transition(org,r,stranger,k2,0,'FINALIZE'); raise exception 'UNEXPECTED'; exception when raise_exception then if sqlerrm <> 'FORBIDDEN' then raise;end if;end;
 begin perform public.timefit_payroll_v1_transition(org,r,_owner,k2,0,'FINALIZE'); raise exception 'UNEXPECTED'; exception when raise_exception then if sqlerrm <> 'REVIEW_REQUIRED' then raise;end if;end;
 a=public.timefit_payroll_v1_transition(org,r,_owner,k1,0,'REVIEW',staff);
 b=public.timefit_payroll_v1_transition(org,r,_owner,k1,0,'REVIEW',staff);
 if a is distinct from b or a->>'lockVersion'<>'1' then raise exception 'INVALID IDEMPOTENCY';end if;
 begin perform public.timefit_payroll_v1_transition(org,r,_owner,k2,0,'FINALIZE'); raise exception 'UNEXPECTED'; exception when raise_exception then if sqlerrm <> 'VERSION_CONFLICT' then raise;end if;end;
 insert into public.timefit_user_attendance_records values ('80000000-0000-0000-0000-000000000001',org,staff,'2026-11-15',null,null,now());
 begin perform public.timefit_payroll_v1_transition(org,r,_owner,k2,1,'FINALIZE'); raise exception 'UNEXPECTED'; exception when raise_exception then if sqlerrm <> 'STALE_ATTENDANCE_REVIEW' then raise;end if;end;
 delete from public.timefit_user_attendance_records where id='80000000-0000-0000-0000-000000000001';
 a=public.timefit_payroll_v1_transition(org,r,_owner,k2,1,'FINALIZE');
 if a->>'state'<>'FINALIZED' then raise exception 'NOT FINALIZED';end if;
 begin update timefit_payroll_v1.snapshots set gross=0 where run_id=r; raise exception 'UNEXPECTED'; exception when raise_exception then if sqlerrm <> 'RUN_LOCKED' then raise;end if;end;
 if (public.timefit_payroll_v1_document_source(org,r,_owner,staff)->'employees'->0->'actualPayDate') is distinct from 'null'::jsonb then raise exception 'SCHEDULED REPORTED AS ACTUAL';end if;
 a=public.timefit_payroll_v1_transition(org,r,_owner,k3,2,'REVISE',null,'fixture correction');
 if a->>'revisionRunId' is null or (select status from timefit_payroll_v1.runs where id=r)<>'FINALIZED' then raise exception 'REVISION MUTATED OLD RUN';end if;
 if (public.timefit_payroll_v1_finalized_month(org,'2026-11-01',_owner)->>'id') is distinct from r::text then raise exception 'UNFINALIZED REVISION SHADOWED FINAL';end if;
 begin perform public.timefit_payroll_v1_finalized_month(org,'2026-11-01',worker);raise exception 'UNEXPECTED';exception when raise_exception then if sqlerrm <> 'FORBIDDEN' then raise;end if;end;

 hash=encode(sha256(f),'hex');
 if public.timefit_payroll_v1_issue_payslip(org,r,staff,_owner,doc,'v1','2026-12-10',encode(f,'base64'),hash)<>doc then raise exception 'NOT ISSUED';end if;
 if public.timefit_payroll_v1_issue_payslip(org,r,staff,_owner,'70000000-0000-0000-0000-000000000002','v1','2026-12-10',encode(f,'base64'),hash)<>doc then raise exception 'DUPLICATE ISSUE';end if;
 if (public.timefit_payroll_v1_document_source(org,r,_owner,staff)->'employees'->0->>'actualPayDate') is distinct from '2026-12-10' then raise exception 'ACTUAL PAY DATE MISSING';end if;
 begin perform public.timefit_payroll_v1_issue_payslip(org,r,staff,_owner,'70000000-0000-0000-0000-000000000003','v2','2026-12-11',encode(f,'base64'),hash);raise exception 'UNEXPECTED';exception when raise_exception then if sqlerrm <> 'PAYMENT_DATE_CONFLICT' then raise;end if;end;
 if jsonb_array_length(public.timefit_payroll_v1_own_payslips(stranger))<>0 then raise exception 'UNAUTHORIZED LIST';end if;
 begin perform public.timefit_payroll_v1_own_payslips(stranger,doc);raise exception 'UNEXPECTED';exception when raise_exception then if sqlerrm <> 'DOCUMENT_NOT_FOUND' then raise;end if;end;
 if (public.timefit_payroll_v1_own_payslips(worker,doc)->>'sha256') is distinct from hash then raise exception 'BINARY MISMATCH';end if;
 if (select count(*) from timefit_payroll_v1.delivery_events where document_id=doc)<>2 then raise exception 'BAD EVENT COUNT';end if;
 if jsonb_array_length(public.timefit_payroll_v1_own_payslips_in_org(worker,org))<>1 then raise exception 'OWN LIST MISSING';end if;
 if jsonb_array_length(public.timefit_payroll_v1_own_payslips_in_org(worker,'20000000-0000-0000-0000-000000000002'))<>0 then raise exception 'WRONG ORG LIST';end if;
 -- An offboarded employee cannot retrieve the same statement through the portal.
 delete from public.timefit_user_memberships where organization_id=org and user_id=worker;
 if jsonb_array_length(public.timefit_payroll_v1_own_payslips(worker))<>0 then raise exception 'OFFBOARDING LIST';end if;
 begin perform public.timefit_payroll_v1_own_payslips(worker,doc);raise exception 'UNEXPECTED';exception when raise_exception then if sqlerrm <> 'DOCUMENT_NOT_FOUND' then raise;end if;end;
 if (select count(*) from timefit_payroll_v1.delivery_events where document_id=doc)<>2 then raise exception 'DENIAL RECORDED AS DOWNLOAD';end if;
 if (select sha256 from timefit_payroll_v1.payslips where id=doc) is distinct from hash then raise exception 'ORIGINAL DOCUMENT LOST';end if;
 if (select net from timefit_payroll_v1.snapshots where run_id=r)<>2283000 then raise exception 'BAD NET';end if;
 b=public.timefit_payroll_v1_stage(org,(a->>'revisionRunId')::uuid,_owner,0,'2026-11-01','2026-11-30','2026-12-10',
   jsonb_build_array(jsonb_build_object('organizationId',org,'periodStart','2026-11-01','periodEnd','2026-11-30','employee',jsonb_build_object('id',staff),
   'attendance','{"lines":[]}'::jsonb,'earnings','[{"amount":2550000}]'::jsonb,'deductions','[{"amount":267000}]'::jsonb,
   'reviewEvidence','synthetic','currency','KRW','gross',2550000,'deduction',267000,'net',2283000)));
 if b->>'status'<>'CALCULATED' or b->>'lockVersion'<>'1' then raise exception 'BAD STAGED RUN';end if;
 update public.timefit_user_organizations set name='변경된 가상 사업장' where id=org;
 if public.timefit_payroll_v1_document_source(org,r,_owner,staff)->>'issuerName'<>'가상 사업장' then raise exception 'ISSUER SNAPSHOT CHANGED';end if;
 if jsonb_array_length(public.timefit_payroll_v1_document_source(org,r,_owner,staff)->'employees')<>1 then raise exception 'BAD DOCUMENT SOURCE';end if;
 begin perform public.timefit_payroll_v1_document_source(org,r,worker,staff);raise exception 'UNEXPECTED';exception when raise_exception then if sqlerrm <> 'FORBIDDEN' then raise;end if;end;
 a=public.timefit_payroll_v1_manage_policy(org,_owner,'{"rounding":"HALF_UP","approvalEvidence":"fixture approved"}',
  current_date+2,current_date+3,0);
 if a->>'version'<>'1' then raise exception 'POLICY NOT STORED';end if;
 begin perform public.timefit_payroll_v1_manage_policy(org,_owner,'{"rounding":"FLOOR","approvalEvidence":"fixture"}',
   current_date+3,null,1);raise exception 'UNEXPECTED';exception when raise_exception then if sqlerrm <> 'OVERLAPPING_VERSIONS' then raise;end if;end;
 if jsonb_array_length(public.timefit_payroll_v1_manage_policy(org,_owner))<>1 then raise exception 'POLICY MISSING';end if;
end $$;
rollback;
