import test from 'node:test';
import assert from 'node:assert/strict';
import { groupWorkspaceNavigation } from '../src/layout/navigationModel.js';

const items = [['dashboard','홈','h'],['attendance','출퇴근','a'],['documents','증빙','d'],['settings','설정','s']];
const groups = [
  { id: 'ops', label: '운영', items: ['dashboard','attendance','employees'] },
  { id: 'fin', label: '정산', items: ['payroll','documents'] },
  { id: 'admin', label: '설정', items: ['settings'] },
];
test('manager workspace preserves legacy dashboard singleton, grouping and ordering', () => {
  const {home, sections} = groupWorkspaceNavigation(items,groups);
  assert.deepEqual(home,[items[0]]);
  assert.deepEqual(sections.map(x=>x.links.flatMap(y=>y[0])),[['attendance'],['documents'],['settings']]);
});
test('manager workspace cannot materialize links absent from pre-authorized items', () => {
  assert.deepEqual(groupWorkspaceNavigation([items[2]],groups),{
    home:[], sections:[{id:'fin',label:'정산',links:[items[2]]}],
  });
  assert.deepEqual(groupWorkspaceNavigation([],groups),{home:[],sections:[]});
});

test('submenus are only derived from permitted pages and preserve owner-only child gates', async () => {
  const { getWorkspaceSubsections, getWorkspaceSubsection, flattenWorkspaceSubsections } = await import('../src/layout/navigationModel.js');
  const map = getWorkspaceSubsections([['documents'], ['payroll'], ['employees'], ['settings'], ['constructor']], { staffGroups: ['홀', '주방'] });
  assert.equal(map.attendance, undefined);
  assert.equal(Object.hasOwn(map, 'constructor'), false);
  assert.deepEqual(map.payroll.map(([id]) => id), ['draft','staff']);
  assert.equal(map.settings.some(([id]) => id === 'accounts'), false);
  assert.equal(getWorkspaceSubsection(map, 'documents', 'hub:banks'), 'hub:banks');
  assert.equal(flattenWorkspaceSubsections(map.documents).some(([id]) => id === 'hub:transactions'), true);
  assert.equal(getWorkspaceSubsection(map, 'employees', 'group:홀'), 'group:홀');
  assert.equal(getWorkspaceSubsection(map, 'employees', 'group:deleted'), 'all');
  assert.deepEqual(getWorkspaceSubsections([['payroll']], { isOwner: true }).payroll.map(([id]) => id), ['draft','staff','contracts']);
});
