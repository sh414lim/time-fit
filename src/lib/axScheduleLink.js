import { hasCurrentManagementPermission } from "./managementAccess.js";

const ORGANIZATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function parseAxScheduleLink(search) {
  const query = new URLSearchParams(search);
  const views = query.getAll("axView");
  if (!views.includes("schedule")) return null;
  const organizations = query.getAll("organization");
  const dates = query.getAll("date");
  const [organizationId] = organizations;
  const [date] = dates;
  if (
    views.length !== 1 || organizations.length !== 1 || dates.length !== 1 ||
    !ORGANIZATION_ID.test(organizationId || "") ||
    !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date || "") || date.startsWith("0000")
  ) return { status: "invalid" };
  const day = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date) {
    return { status: "invalid" };
  }
  return { status: "schedule", organizationId, date };
}

export function mayOpenAxSchedule(link, context) {
  return Boolean(
    link?.status === "schedule" &&
    context.session &&
    context.membership?.organization_id === link.organizationId &&
    hasCurrentManagementPermission(context, "schedule.view")
  );
}
