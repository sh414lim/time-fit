// Structural checks only. This is NOT a PostgreSQL parser or execution test.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const directory = path.join(root, 'supabase/design/costing_inventory');
const names = fs.readdirSync(directory).filter(x => /^\d{3}_.*\.sql$/.test(x)).sort();

function tokenize(sql, file) {
  const tokens = [];
  let i = 0;
  while (i < sql.length) {
    const rest = sql.slice(i);
    if (/^\s/.test(rest)) { i++; continue; }
    if (rest.startsWith('--')) { const e = sql.indexOf('\n', i); i = e < 0 ? sql.length : e; continue; }
    if (rest.startsWith('/*')) {
      let depth = 1; i += 2;
      while (i < sql.length && depth) {
        if (sql.slice(i, i+2) === '/*') { depth++; i+=2; }
        else if (sql.slice(i, i+2) === '*/') { depth--; i+=2; }
        else i++;
      }
      assert.equal(depth, 0, `${file}: unclosed comment`); continue;
    }
    const dollar = rest.match(/^\$[a-zA-Z_0-9]*\$/);
    if (dollar) {
      const e = sql.indexOf(dollar[0], i+dollar[0].length);
      assert.ok(e >= 0, `${file}: unclosed function body`);
      tokens.push({value:sql.slice(i,e+dollar[0].length),kind:'body'});
      i = e+dollar[0].length; continue;
    }
    if (sql[i] === "'" || sql[i] === '"') {
      const quote = sql[i++]; let text = ''; let closed = false;
      while (i < sql.length) {
        if (sql[i] === quote) {
          if (sql[i+1] === quote) { text += quote; i+=2; continue; }
          i++; closed = true; break;
        }
        text += sql[i++];
      }
      assert.ok(closed, `${file}: unclosed quoted value`);
      tokens.push({value:text,kind:quote==='"'?'word':'string'}); continue;
    }
    const word = rest.match(/^[a-zA-Z_][a-zA-Z_0-9]*/);
    if (word) {
      assert.ok(word[0].length <= 63, `${file}: truncated identifier ${word[0]}`);
      tokens.push({value:word[0].toLowerCase(),kind:'word'}); i += word[0].length; continue;
    }
    tokens.push({value:sql[i++],kind:'punctuation'});
  }
  const statements = []; let current = []; let depth = 0;
  for (const token of tokens) {
    if (token.kind === 'punctuation' && token.value === '(') depth++;
    if (token.kind === 'punctuation' && token.value === ')') depth--;
    assert.ok(depth >= 0, `${file}: mismatched closing parenthesis`);
    current.push(token);
    if (token.kind === 'punctuation' && token.value === ';' && depth === 0) {
      statements.push(current); current = [];
    }
  }
  assert.equal(depth, 0, `${file}: unclosed parenthesis`);
  assert.equal(current.length, 0, `${file}: missing final semicolon`);
  return statements;
}
const val = t => t?.value;
function identifier(tokens, start) {
  let result = val(tokens[start]); let end = start+1;
  if (val(tokens[end]) === '.') { result += '.'+val(tokens[end+1]); end+=2; }
  return {name:result,end};
}
function bracket(tokens, start) {
  assert.equal(val(tokens[start]), '(');
  let level = 1; let end = start+1;
  for (; end < tokens.length; end++) {
    if (val(tokens[end]) === '(') level++;
    if (val(tokens[end]) === ')' && --level === 0) break;
  }
  return {inner:tokens.slice(start+1,end),end:end+1};
}
function columnList(tokens, start) {
  return bracket(tokens,start).inner.filter(x => x.kind==='word').map(val);
}
function parts(tokens) {
  const output=[]; let level=0; let part=[];
  for (const t of tokens) {
    if (val(t)==='(') level++;
    if (val(t)===')') level--;
    if (val(t)===',' && level===0) { output.push(part); part=[]; } else part.push(t);
  }
  if (part.length) output.push(part);
  return output;
}

const tables = new Map(); const references=[]; const files=[];
const fixture = path.join(root,'test/sql/costing-inventory/000_disposable_fixture.sql');
for (const full of [fixture,...names.map(x => path.join(directory,x))]) {
  const file=path.basename(full); const source=fs.readFileSync(full,'utf8');
  const statements=tokenize(source,file); files.push({file,source,statements});
  for (const statement of statements) {
    if (statement.slice(0,2).map(val).join(' ')==='create table') {
      const id=identifier(statement,2); const body=bracket(statement,id.end).inner;
      const table={name:id.name,columns:new Set(),keys:[],file};
      assert.ok(!tables.has(table.name), `duplicate table ${table.name}`);
      const segments=parts(body);
      for (let segment of segments) {
        if (val(segment[0])==='constraint') segment=segment.slice(2);
        if (['primary','unique'].includes(val(segment[0]))) {
          table.keys.push(columnList(segment,val(segment[0])==='primary'?2:1));
        } else if (!['foreign','check'].includes(val(segment[0]))) {
          table.columns.add(val(segment[0]));
          if (segment.some((t,i)=>val(t)==='primary' && val(segment[i+1])==='key')) table.keys.push([val(segment[0])]);
          const pos=segment.findIndex(t=>val(t)==='references');
          if (pos>=0) {
            const target=identifier(segment,pos+1);
            references.push({source:table.name,columns:[val(segment[0])],target:target.name,targetColumns:columnList(segment,target.end),file});
          }
        }
      }
      tables.set(table.name,table);
    }
  }
}
// Parse table-level and ALTER TABLE FK/UNIQUE clauses after registering parents.
for (const {file,statements} of files) for (const statement of statements) {
  const operation=statement.slice(0,2).map(val).join(' ');
  if (!['create table','alter table'].includes(operation)) continue;
  const id=identifier(statement,2); const table=tables.get(id.name);
  assert.ok(table,`${file}: unknown table ${id.name}`);
  if (operation==='alter table') {
    for (let i=id.end; i<statement.length; i++) if (val(statement[i])==='unique' && val(statement[i+1])==='(') {
      table.keys.push(columnList(statement,i+1));
    }
  }
  for (let i=id.end; i<statement.length; i++) {
    if (val(statement[i])!=='foreign' || val(statement[i+1])!=='key') continue;
    const sourceCols=bracket(statement,i+2);
    assert.equal(val(statement[sourceCols.end]),'references');
    const target=identifier(statement,sourceCols.end+1);
    references.push({source:table.name,columns:columnList(statement,i+2),target:target.name,targetColumns:columnList(statement,target.end),file});
  }
}

const sameSet=(a,b)=>[...a].sort().join(',')===[...b].sort().join(',');
for (const ref of references) {
  const from=tables.get(ref.source); const to=tables.get(ref.target);
  assert.ok(to,`${ref.file}: unknown target ${ref.target}`);
  assert.equal(ref.columns.length,ref.targetColumns.length,`${ref.source}: FK arity`);
  for (const c of ref.columns) assert.ok(from.columns.has(c),`${ref.source}: unknown column ${c}`);
  for (const c of ref.targetColumns) assert.ok(to.columns.has(c),`${ref.target}: unknown column ${c}`);
  assert.ok(to.keys.some(k=>sameSet(k,ref.targetColumns)),`${ref.source}: FK target ${ref.target}(${ref.targetColumns}) has no unique key`);
  if (ref.source.startsWith('public.timefit_user_food_') && to.columns.has('organization_id')) {
    assert.ok(ref.columns.includes('organization_id') && ref.targetColumns.includes('organization_id'),`${ref.source}: cross-tenant FK is not composite`);
  }
}

const food=[...tables.values()].filter(t=>t.name.startsWith('public.timefit_user_food_'));
assert.equal(food.length,44,'expected 44 food tables including R7 foundations');
const all=files.filter(x=>x.file!=='000_disposable_fixture.sql').map(x=>x.source).join('\n');
tokenize(fs.readFileSync(path.join(root,'test/sql/costing-inventory/010_contract_assertions.sql'),'utf8'),'010_contract_assertions.sql');
for (const file of files.filter(x=>/^00[1-4]_/.test(x.file))) {
  assert.match(file.source,/select timefit_food_private\.lock_down_food_tables\(\);\s*commit;/,'table creation must commit after revoking raw access');
}
assert.match(all,/enable row level security/);
assert.match(all,/revoke all on public\.%I from public, anon, authenticated, service_role/);
assert.doesNotMatch(all,/grant\s+(?:all|insert|update|delete)\s+on\s+public\.timefit_user_food_/i);
assert.match(all,/revoke all on all functions in schema timefit_food_private from public, anon, authenticated, service_role/);
assert.match(all,/create function public\.timefit_food_stock_quantities[\s\S]*?security invoker/);
for (const {statements} of files) for (const statement of statements) {
  if (statement.slice(0,2).map(val).join(' ')==='create function') {
    const name=identifier(statement,2).name;
    const bodyStart=statement.findIndex(t=>t.kind==='body');
    const header=statement.slice(0,bodyStart).map(val).join(' ');
    if (name.startsWith('public.timefit_food_')) assert.ok(!header.includes('security definer'),`${name}: exposed definer function`);
    if (header.includes('security definer')) assert.ok(header.includes('set search_path = '),`${name}: missing explicit search_path`);
  }
}
for (const name of names) assert.ok(!fs.existsSync(path.join(root,'supabase/migrations',name)),'design SQL entered automatic migration path');

console.log(`PASS structural checks: ${names.length} SQL modules, ${food.length} new tables, ${references.length} foreign keys including legacy fixture.`);
console.log('PASS declared keys/columns, composite tenant references, lexical delimiters, identifier lengths, raw grants, exposed function authority.');
console.log('NOT RUN: PostgreSQL parsing/execution, trigger behavior, concurrent transactions, real Supabase JWT/PostgREST.');
