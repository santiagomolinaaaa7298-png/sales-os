import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, createAdmin, createUser, pool, uniq } from "./helpers";

// One owner runs two businesses. Teams, roles and data must stay per organization.
let owner: string, closerA: string, orgA: string, orgB: string, offerA: string, offerB: string;
const s = uniq();
const q = <T = Record<string, unknown>>(uid: string, sql: string, params: unknown[] = []) =>
  asUser(uid, async (c) => (await c.query(sql, params)).rows as T[]);
const one = async <T = Record<string, unknown>>(uid: string, sql: string, params: unknown[] = []) => (await q<T>(uid, sql, params))[0];

beforeAll(async () => {
  owner = await createAdmin(`mo-owner-${s}@t.dev`);
  closerA = await createUser(`mo-closer-${s}@t.dev`);
  orgA = (await one<{ id: string }>(owner, "select public.create_organization($1,$2,$3) id", ["Biz A", `mo-a-${s}`, "Offer A"])).id;
  orgB = (await one<{ id: string }>(owner, "select public.create_organization($1,$2,$3) id", ["Biz B", `mo-b-${s}`, "Offer B"])).id;
  offerA = (await pool.query("select id from offers where organization_id=$1", [orgA])).rows[0].id;
  offerB = (await pool.query("select id from offers where organization_id=$1", [orgB])).rows[0].id;
});
afterAll(() => pool.end());

describe("multiple organizations per owner", () => {
  it("creator is super admin of both; each org has its own workspace and offer", async () => {
    const m = await q<{ organization_id: string; role_key: string }>(owner, "select organization_id, role_key from organization_memberships where user_id=$1 order by created_at", [owner]);
    expect(m).toEqual([{ organization_id: orgA, role_key: "super_admin" }, { organization_id: orgB, role_key: "super_admin" }]);
    expect((await q(owner, "select id from workspaces where organization_id=$1", [orgB])).length).toBe(1);
  });

  it("membership in A grants nothing in B", async () => {
    await one(owner, "select public.add_member_by_email($1,$2,'closer')", [orgA, `mo-closer-${s}@t.dev`]);
    await one(owner, "select public.create_contact($1,$2,'Lead in A')", [orgA, offerA]);
    await one(owner, "select public.create_contact($1,$2,'Lead in B')", [orgB, offerB]);
    await pool.query("insert into offer_access (organization_id, offer_id, user_id) values ($1,$2,$3)", [orgA, offerA, closerA]);

    const orgsSeen = await q<{ id: string }>(closerA, "select id from organizations");
    expect(orgsSeen.map((o) => o.id)).toEqual([orgA]);
    expect(await q(closerA, "select * from contacts where organization_id=$1", [orgB])).toEqual([]);
    expect(await q(closerA, "select * from offers where organization_id=$1", [orgB])).toEqual([]);
    expect(await q(closerA, "select * from organization_memberships where organization_id=$1", [orgB])).toEqual([]);
    await expect(one(closerA, "select public.create_contact($1,$2,'x')", [orgB, offerB])).rejects.toThrow(/permission|denied|access/i);
  });

  it("owner's data stays partitioned by organization_id", async () => {
    const a = await q<{ full_name: string }>(owner, "select full_name from contacts where organization_id=$1", [orgA]);
    const b = await q<{ full_name: string }>(owner, "select full_name from contacts where organization_id=$1", [orgB]);
    expect(a.map((c) => c.full_name)).toEqual(["Lead in A"]);
    expect(b.map((c) => c.full_name)).toEqual(["Lead in B"]);
    // cross-org references are rejected: a contact in B cannot use A's offer
    await expect(one(owner, "select public.create_contact($1,$2,'Mixed')", [orgB, offerA])).rejects.toThrow();
  });

  it("a manager of A cannot add people to B", async () => {
    const mgr = await createUser(`mo-mgr-${s}@t.dev`);
    await one(owner, "select public.add_member_by_email($1,$2,'sales_manager')", [orgA, `mo-mgr-${s}@t.dev`]);
    await expect(one(mgr, "select public.add_member_by_email($1,$2,'closer')", [orgB, `mo-closer-${s}@t.dev`])).rejects.toThrow(/permission/);
  });
});
