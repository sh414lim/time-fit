import assert from "node:assert/strict";
import { test } from "node:test";
import { mayOpenAxSchedule, parseAxScheduleLink } from "../src/lib/axScheduleLink.js";

const organizationId = "11111111-1111-4111-8111-111111111111";
const url = `?axView=schedule&organization=${organizationId}&date=2026-12-15`;
const session = { user: { id: "local-test" } };
const membership = { organization_id: organizationId };

test("accepts a canonical day and organization from an AX link", () => {
  assert.deepEqual(parseAxScheduleLink(url), { status: "schedule", organizationId, date: "2026-12-15" });
  assert.equal(parseAxScheduleLink("?date=2026-12-15"), null);
  for (const invalid of [
    url + "&date=2026-12-16",
    url + "&axView=schedule",
    url.replace("12-15", "02-30"),
    url.replace("2026", "0000"),
    url.replace(organizationId, "wrong"),
  ]) {
    assert.equal(parseAxScheduleLink(invalid)?.status, "invalid", invalid);
  }
});

test("only current members with the schedule permission can open a link", () => {
  const link = parseAxScheduleLink(url);
  const managed = { session, membership, managementAccount: { permissions: ["schedule.view"] } };
  assert.equal(mayOpenAxSchedule(link, managed), true);
  assert.equal(mayOpenAxSchedule(link, { session, membership, isOrganizationOwner: true }), true);
  assert.equal(mayOpenAxSchedule(link, { ...managed, session: null }), false);
  assert.equal(mayOpenAxSchedule(link, { ...managed, membership: { organization_id: "other" } }), false);
  assert.equal(mayOpenAxSchedule(link, { ...managed, managementAccount: { permissions: ["employee.view"] } }), false);
  assert.equal(mayOpenAxSchedule(link, { ...managed, managementAccount: { ...managed.managementAccount, status: "suspended" } }), false);
});
