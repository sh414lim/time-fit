"""Validate planning artifacts only; never opens a database or network connection.

Updates the plan validation report and its source hashes after every check passes.
This script is not a PostgreSQL parser, execution test, or production readiness test.
"""
from pathlib import Path
import json,csv,re,collections,hashlib
root=Path(__file__).resolve().parents[1]
p=root/'docs/planning/timefit-cost-inventory-development-r6.json'
d=json.loads(p.read_text()); checks=[]
def require(v,name):
 if not v:raise AssertionError(name)
 checks.append(name)
phases={x['id']:i for i,x in enumerate(d['phases'])}
parents={x['id']:x for x in d['epics']};work={x['id']:x for x in d['workItems']}
require(len(parents)==35 and len(d['epics'])==35,'35 unique parent tickets')
require(len(work)==48 and len(d['workItems'])==48,'48 unique execution slices')
expected={f'COST-{i:02}' for i in range(1,16)}|{f'PROC-{i:02}' for i in range(1,9)}|{f'INV-{i:02}' for i in range(1,13)}
require(set(parents)==expected,'existing COST/PROC/INV identifiers preserved')
require(parents['COST-15']['kind']=='aggregate' and set(parents['COST-15']['children'])=={f'INV-{i:02}' for i in range(1,13)},'COST-15 aggregate does not create duplicate work')
require({w['epic'] for w in work.values()}==expected-{'COST-15'},'every executable parent has work')
for w in work.values():
 require(w['stage'] in phases and w['status'] in {'planned','in_progress','implemented','blocked'},w['id']+' valid work status and stage')
 if w['status']!='planned':
  require(bool(w.get('evidence')),w['id']+' changed status has evidence')
  require(all((root/x).is_file() for x in w['evidence']),w['id']+' evidence files exist')
 if w['status']=='implemented':
  require(w.get('verificationScope')=='unit_contract_only',w['id']+' implementation does not imply deployment or integration')
 require(len(w['acceptance'])==2 and all(w['acceptance']),w['id']+' has two acceptance criteria')
 require(all(x in work for x in w['dependsOn']),w['id']+' dependencies exist')
 require(all(phases[work[x]['stage']]<=phases[w['stage']] for x in w['dependsOn']),w['id']+' has no future-stage dependency')
order=[]; visiting=set(); visited=set()
def visit(i):
 if i in visiting:raise AssertionError('dependency cycle: '+i)
 if i in visited:return
 visiting.add(i)
 for dep in work[i]['dependsOn']:visit(dep)
 visiting.remove(i);visited.add(i);order.append(i)
for i in work:visit(i)
require(len(order)==48,'execution dependency graph is acyclic')
def ancestors(i):
 a=set(work[i]['dependsOn'])
 for dep in list(a):a|=ancestors(dep)
 return a
for gate,last,maxphase in [('G1','INV-12.a','D1'),('G2','INV-12.b','D3')]:
 closure=ancestors(last)|{last}
 require(all(phases[work[i]['stage']]<=phases[maxphase] for i in closure),gate+' has no supplier API dependency')
 require(not any(i.startswith('PROC-06') or i.startswith('PROC-07') or i.startswith('INV-11') for i in closure),gate+' can proceed before supplier approval')
 require({w['id'] for w in work.values() if phases[w['stage']]<=phases[maxphase]}<=closure,gate+' pilot covers every preceding core slice')
require('INV-04.b' in ancestors('INV-12.a'),'basic return/correction required before G1')
require('INV-12.b' in ancestors('PROC-08'),'automatic confirmation waits for integrated pilot')
seen=set();paths=set();methodpairs=0
for r in d['routes']:
 require(r['path'].startswith('/api/costing/') and '*' not in r['path'],r['path']+' exact route')
 require(r['status'] in {'proposed','in_progress'} and r['workItem'] in work,r['path']+' maps to valid work')
 if r['status']=='in_progress':
  require(set(r.get('implementedMethods',[]))<=set(r['methods']),r['path']+' implemented methods are in contract')
  require(bool(r.get('evidence')) and all((root/x).is_file() for x in r['evidence']),r['path']+' has implementation evidence')
 require(phases[r['stage']]>=phases[work[r['workItem']]['stage']],r['path']+' not activated before its work stage')
 for m in r['methods']:
  require(m in {'GET','POST','PATCH','DELETE'},r['path']+' valid method '+m)
  require((m,r['path']) not in seen,r['path']+' unique method '+m)
  seen.add((m,r['path']));methodpairs+=1
 require(r['path'] not in paths,r['path']+' has one handler specification');paths.add(r['path'])
require(len(paths)==51,'51 unique proposed API paths')
client=(root/'src/features/costing/stockApi.js').read_text()
for path in set(re.findall(r"'((?:stock-)[a-z-]+)'",client)):
 require('/api/costing/'+path in paths,'existing client command path covered: '+path)
for x in d['references']:require((root/x).is_file(),'reference exists: '+x)
for x in d['externalPrerequisites']:require(x['neededBy'] in work,'input gate exists: '+x['id'])
require(len(d['schemaFollowups'])==3 and all(x['status'] in {'proposed_not_created','review_sql_written'} for x in d['schemaFollowups']),'schema followups distinguish proposals and review SQL')
for x in d['schemaFollowups']:
 if x['status']=='review_sql_written':require((root/x['evidence']).is_file(),x['name']+' review SQL exists')
require(d['mode'] in {'planning_only','implementation_tracking'} and not d['verification']['businessCompletion'],'work is not reported as business completion')
with (root/'docs/planning/TimeFit_Development_Backlog_R6.csv').open(encoding='utf-8-sig',newline='') as f:rows=list(csv.DictReader(f))
require(len(rows)==48 and {r['작업 ID'] for r in rows}==set(work),'CSV has all 48 work items')
for r in rows:
 require(r['완료 기준 1']==work[r['작업 ID']]['acceptance'][0] and r['완료 기준 2']==work[r['작업 ID']]['acceptance'][1],r['작업 ID']+' CSV criteria match JSON')
issues=[]
for path in [root/'docs/162-timefit-cost-inventory-development-plan-r6-2026-12-07.md',root/'docs/163-timefit-cost-inventory-work-orders-r6-2026-12-07.md']:
 text=path.read_text()
 for url in re.findall(r'\]\(([^)]+)\)',text):
  if not re.match(r'^(https?:|#)',url):
   dest=path.parent/url
   if not dest.is_file() and not dest.name.endswith('-validation.json'):issues.append(str(dest))
 require(not any(line.rstrip()!=line for line in text.splitlines()),path.name+' has no trailing whitespace')
require(not issues,'document local links resolve')
report=dict(version='R6',asOf='2026-12-07',scope='planning_structure_only',result='passed',counts=dict(parentTickets=35,executableParents=34,executionSlices=48,dependencies=sum(len(w['dependsOn']) for w in work.values()),proposedApiPaths=len(paths),methodPathPairs=methodpairs,checks=len(checks)),phaseCounts=dict(collections.Counter(w['stage'] for w in work.values())),workStatusCounts=dict(collections.Counter(w['status'] for w in work.values())),topologicalOrder=order,checks=checks,notExecuted=([] if d.get('execution',{}).get('nativeSqlVerified') else ['PostgreSQL SQL/trigger execution'])+['Actual signed JWT/PostgREST integration','concurrent DB transactions','browser/device checks','POS/supplier integration','persistent DB application and operational activation'])
d['verification']['currentPlanChecks']='passed_structure_only'
p.write_text(json.dumps(d,ensure_ascii=False,indent=2)+'\n')
artifact_paths=[p,root/'docs/planning/TimeFit_Development_Backlog_R6.csv',root/'docs/162-timefit-cost-inventory-development-plan-r6-2026-12-07.md',root/'docs/163-timefit-cost-inventory-work-orders-r6-2026-12-07.md']
report['artifactSha256']={str(x.relative_to(root)):hashlib.sha256(x.read_bytes()).hexdigest() for x in artifact_paths}
(root/'docs/planning/timefit-cost-inventory-development-r6-validation.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
print(json.dumps({k:report[k] for k in ['result','counts','phaseCounts']},ensure_ascii=False,indent=2))
