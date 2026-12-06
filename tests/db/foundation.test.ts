import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, createAdmin, createUser, pool, uniq } from "./helpers";

let owner: string, outsider: string, closer: string, manager: string;
let orgA: string, orgB: string;

beforeAll(async () => {
  const s = uniq();
  owner = await createAdmin(`owner-${s}@test.dev`);
  outsider = await createAdmin(`outsider-${s}@test.dev`);
  closer = await createUser(`closer-${s}@test.dev`);
  manager = await createUser(`manager-${s}@test.dev`);
  orgA = await asUser(owner, async (c) =>
    (await c.query("select public.create_organization($1,$2,$3) id", ["Org A", `org-a-${s}`, "Elite Coaching"])).rows[0].id);
  orgB = await asUser(outsider, async (c) =>
    (await c.query("select public.create_organization($1,$2) id", ["Org B", `org-b-${s}`])).rows[0].id);
  await asUser(owner, async (c) => {
    await c.query("select public.add_member_by_email($1,$2,'closer')", [orgA, `closer-${s}@test.dev`]);
    await c.query("select public.add_member_by_email($1,$2,'sales_manager')", [orgA, `manager-${s}@test.dev`]);
  });
});
afterAll(() => pool.end());

describe("organization bootstrap", () => {
  it("creates org, owner membership, default workspace, offer and an event", async () => {
    const r = await pool.query(
      `select (select role_key from organization_memberships where organization_id=$1 and user_id=$2) role,
              (select count(*)::int from workspaces where organization_id=$1) ws,
              (select count(*)::int from offers where organization_id=$1) offers,
              (select count(*)::int from domain_events where organization_id=$1 and event_type='organization.created') ev`,
      [orgA, owner]);
    expect(r.rows[0]).toEqual({ role: "super_admin", ws: 1, offers: 1, ev: 1 });
  });
  it("rejects anonymous org creation", async () => {
    await expect(asUser(null, (c) => c.query("select public.create_organization('X','x-anon')"))).rejects.toThrow();
  });
});

describe("tenant isolation", () => {
  it("members cannot see other organizations' data", async () => {
    const seen = await asUser(owner, async (c) => (await c.query("select id from organizations")).rows.map((r) => r.id));
    expect(seen).toContain(orgA);
    expect(seen).not.toContain(orgB);
    const ws = await asUser(owner, async (c) => (await c.query("select 1 from workspaces where organization_id=$1", [orgB])).rowCount);
    expect(ws).toBe(0);
  });
  it("cannot insert data into a foreign organization", async () => {
    await expect(asUser(owner, (c) =>
      c.query("insert into workspaces (organization_id,name,slug) values ($1,'hack','hack')", [orgB]))).rejects.toThrow(/row-level security/);
  });
  it("audit logs are scoped and not writable by clients", async () => {
    const n = await asUser(owner, async (c) => (await c.query("select distinct organization_id from audit_logs")).rows);
    expect(n.every((r) => r.organization_id === orgA)).toBe(true);
    await expect(asUser(owner, (c) =>
      c.query("insert into audit_logs (organization_id, action, entity_type) values ($1,'x','y')", [orgA]))).rejects.toThrow();
  });
  it("domain events are not readable by clients", async () => {
    await expect(asUser(owner, (c) => c.query("select * from domain_events"))).rejects.toThrow(/permission denied/);
  });
});

describe("RBAC", () => {
  it("closer lacks offers.manage and cannot create offers", async () => {
    const perms = await asUser(closer, async (c) => (await c.query("select public.my_permissions($1) p", [orgA])).rows.map((r) => r.p));
    expect(perms).toContain("call_outcomes.report");
    expect(perms).not.toContain("offers.manage");
    const wsId = (await pool.query("select id from workspaces where organization_id=$1", [orgA])).rows[0].id;
    await expect(asUser(closer, (c) =>
      c.query("insert into offers (organization_id, workspace_id, name, slug) values ($1,$2,'x','x')", [orgA, wsId]))).rejects.toThrow();
  });
  it("closer only sees offers explicitly granted; manager sees all", async () => {
    const offer = (await pool.query("select id from offers where organization_id=$1", [orgA])).rows[0].id;
    const count = (u: string) => asUser(u, async (c) => (await c.query("select 1 from offers")).rowCount);
    expect(await count(closer)).toBe(0);
    expect(await count(manager)).toBe(1);
    await asUser(owner, (c) => c.query("insert into offer_access (organization_id, offer_id, user_id) values ($1,$2,$3)", [orgA, offer, closer]));
    expect(await count(closer)).toBe(1);
  });
  it("prevents privilege escalation", async () => {
    // manager lacks members.manage: RLS filters the row, nothing changes
    const m = await asUser(manager, (c) =>
      c.query("update organization_memberships set role_key='business_owner' where organization_id=$1 and user_id=$2", [orgA, closer]));
    expect(m.rowCount).toBe(0);
    // closer cannot change own role
    const r = await asUser(closer, (c) =>
      c.query("update organization_memberships set role_key='super_admin' where organization_id=$1 and user_id=$2", [orgA, closer]).then(
        (x) => x.rowCount, (e: Error) => e.message));
    expect(r === 0 || /permission|cannot/.test(String(r))).toBe(true);
    const role = (await pool.query("select role_key from organization_memberships where organization_id=$1 and user_id=$2", [orgA, closer])).rows[0].role_key;
    expect(role).toBe("closer");
  });
  it("a members.manager cannot grant a role >= own rank", async () => {
    const s = uniq();
    const admin = await createUser(`admin-${s}@test.dev`);
    const bo = await createUser(`bo-${s}@test.dev`);
    await asUser(owner, (c) => c.query("select public.add_member_by_email($1,$2,'business_owner')", [orgA, `bo-${s}@test.dev`]));
    // business owner (90) cannot grant super_admin (100)
    await expect(asUser(bo, (c) =>
      c.query("select public.add_member_by_email($1,$2,'super_admin')", [orgA, `admin-${s}@test.dev`]))).rejects.toThrow(/insufficient rank/);
    expect(admin).toBeTruthy();
  });
  it("owner can change a lower-ranked member's role and it is audited", async () => {
    await asUser(owner, (c) =>
      c.query("update organization_memberships set role_key='setter' where organization_id=$1 and user_id=$2", [orgA, closer]));
    const a = await pool.query(
      "select count(*)::int n from audit_logs where organization_id=$1 and entity_type='organization_memberships' and action='UPDATE' and actor_id=$2",
      [orgA, owner]);
    expect(a.rows[0].n).toBe(1);
  });
  it("profiles of other tenants are invisible", async () => {
    const r = await asUser(owner, async (c) => (await c.query("select 1 from profiles where id=$1", [outsider])).rowCount);
    expect(r).toBe(0);
  });
});
