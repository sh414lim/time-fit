-- Private binary storage in the pilot, no public buckets or permanent signed URLs.
create table timefit_payroll_v1.payslips (
 id uuid primary key,
 run_id uuid not null,
 staff_id uuid not null,
 recipient_user_id uuid not null references auth.users(id),
 template_version text not null check (length(template_version) between 1 and 40),
 paid_on date not null,
 content bytea not null check (octet_length(content) between 100 and 3145728),
 sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
 issued_by uuid not null references auth.users(id),
 issued_at timestamptz not null default clock_timestamp(),
 unique(run_id,staff_id,template_version),
 foreign key(run_id,staff_id) references timefit_payroll_v1.snapshots(run_id,staff_id)
);
create index on timefit_payroll_v1.payslips(recipient_user_id,issued_at desc,id);
create table timefit_payroll_v1.delivery_events (
 id bigint generated always as identity primary key,
 document_id uuid not null references timefit_payroll_v1.payslips(id),
 actor_id uuid not null references auth.users(id),
 event text not null check(event in ('AVAILABLE','DOWNLOAD_REQUESTED')),
 occurred_at timestamptz not null default clock_timestamp()
);
create index on timefit_payroll_v1.delivery_events(document_id,id);
alter table timefit_payroll_v1.payslips enable row level security;
alter table timefit_payroll_v1.delivery_events enable row level security;
revoke all on timefit_payroll_v1.payslips,timefit_payroll_v1.delivery_events from public,anon,authenticated;

create function public.timefit_payroll_v1_issue_payslip(
 p_org uuid,p_run uuid,p_staff uuid,p_actor uuid,p_doc uuid,p_template text,p_paid_on date,p_pdf text,p_sha text
) returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare linked_user uuid; closed_date date; doc_id uuid; raw bytea; doc_paid date;
begin
 if not exists(select 1 from public.timefit_user_organizations where id=p_org and owner_id=p_actor for share)
  then raise exception 'FORBIDDEN'; end if;
 select r.period_end, st.user_id into closed_date,linked_user
 from timefit_payroll_v1.runs r join timefit_payroll_v1.snapshots s on s.run_id=r.id
 join public.timefit_user_staff st on st.id=s.staff_id and st.organization_id=r.organization_id
 where r.id=p_run and r.organization_id=p_org and r.status='FINALIZED' and s.staff_id=p_staff
 for share of st;
 if not found or linked_user is null or p_paid_on is null or p_paid_on<closed_date
    then raise exception 'ISSUE_NOT_READY'; end if;
 if not exists(select 1 from public.timefit_user_memberships where organization_id=p_org and user_id=linked_user for share)
    then raise exception 'ISSUE_NOT_READY'; end if;
 if p_pdf is null or length(p_pdf)>4194304 then raise exception 'DOCUMENT_FAILED'; end if;
 raw=decode(p_pdf,'base64');
 if encode(sha256(raw),'hex') is distinct from p_sha or substring(raw from 1 for 5)<>decode('255044462D','hex')
   then raise exception 'DOCUMENT_FAILED'; end if;
 insert into timefit_payroll_v1.payslips(id,run_id,staff_id,recipient_user_id,template_version,paid_on,content,sha256,issued_by)
   values(p_doc,p_run,p_staff,linked_user,p_template,p_paid_on,raw,p_sha,p_actor)
   on conflict(run_id,staff_id,template_version) do nothing returning id into doc_id;
 if doc_id is null then
   select id,paid_on into doc_id,doc_paid from timefit_payroll_v1.payslips
     where run_id=p_run and staff_id=p_staff and template_version=p_template and recipient_user_id=linked_user;
   if doc_id is null or doc_paid<>p_paid_on then raise exception 'ISSUE_CONFLICT'; end if;
   return doc_id;
 end if;
 insert into timefit_payroll_v1.delivery_events(document_id,actor_id,event) values(doc_id,p_actor,'AVAILABLE');
 return doc_id;
end $$;

create function public.timefit_payroll_v1_own_payslips(p_actor uuid,p_doc uuid default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare output jsonb;
begin
 if p_actor is null then raise exception 'FORBIDDEN'; end if;
 if p_doc is null then
   select coalesce(jsonb_agg(x),'[]'::jsonb) into output from (
     select p.id,p.paid_on,p.issued_at,r.period_start,r.period_end,r.revision
     from timefit_payroll_v1.payslips p join timefit_payroll_v1.runs r on r.id=p.run_id and r.status='FINALIZED'
     join public.timefit_user_staff st on st.id=p.staff_id and st.organization_id=r.organization_id and st.user_id=p_actor
     where p.recipient_user_id=p_actor
       and exists(select 1 from public.timefit_user_memberships m where m.organization_id=r.organization_id and m.user_id=p_actor)
     order by p.issued_at desc,p.id limit 100
   ) x;
 else
   select jsonb_build_object('pdf',encode(p.content,'base64'),'sha256',p.sha256) into output
     from timefit_payroll_v1.payslips p join timefit_payroll_v1.runs r on r.id=p.run_id and r.status='FINALIZED'
     join public.timefit_user_staff st on st.id=p.staff_id and st.organization_id=r.organization_id and st.user_id=p_actor
     where p.id=p_doc and p.recipient_user_id=p_actor
       and exists(select 1 from public.timefit_user_memberships m where m.organization_id=r.organization_id and m.user_id=p_actor);
   if not found then raise exception 'DOCUMENT_NOT_FOUND'; end if;
   insert into timefit_payroll_v1.delivery_events(document_id,actor_id,event) values(p_doc,p_actor,'DOWNLOAD_REQUESTED');
 end if;
 return output;
end $$;
revoke all on function public.timefit_payroll_v1_issue_payslip(uuid,uuid,uuid,uuid,uuid,text,date,text,text) from public,anon,authenticated;
revoke all on function public.timefit_payroll_v1_own_payslips(uuid,uuid) from public,anon,authenticated;
grant execute on function public.timefit_payroll_v1_issue_payslip(uuid,uuid,uuid,uuid,uuid,text,date,text,text) to service_role;
grant execute on function public.timefit_payroll_v1_own_payslips(uuid,uuid) to service_role;
