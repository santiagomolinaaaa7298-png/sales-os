import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, createAdmin, createUser, pool, uniq } from "./helpers";

let admin: string, org: string;
const s = uniq();
const one = async <T = Record<string, unknown>>(uid: string, sql: string, params: unknown[] = []) =>
  asUser(uid, async (c) => (await c.query(sql, params)).rows[0] as T);
const create = (uid: string, slug: string) => one(uid, "select public.create_organization($1,$2,null) id", [slug, slug]);

beforeAll(async () => {
  admin = await createAdmin(`ao-admin-${s}@t.dev`);
  org = (await create(admin, `ao-${s}`) as { id: string }).id;
});
afterAll(() => pool.end());

describe("only admins create organizations", () => {
  it("creator becomes Super Admin and can onboard another admin", async () => {
    const r = await pool.query("select role_key from organization_memberships where organization_id=$1 and user_id=$2", [org, admin]);
    expect(r.rows[0].role_key).toBe("super_admin");
    const bo = await createUser(`ao-bo-${s}@t.dev`);
    await one(admin, "select public.invite_member($1,$2,'business_owner')", [org, `ao-bo-${s}@t.dev`]);
    await expect(create(bo, `ao-bo-${s}`)).resolves.toBeTruthy();   // invited admin may create
  });

  it("brand-new accounts and every non-admin role are refused", async () => {
    const nobody = await createUser(`ao-new-${s}@t.dev`);
    await expect(create(nobody, `ao-new-${s}`)).rejects.toThrow(/Only admins/);
    for (const role of ["sales_manager", "marketing_manager", "finance_manager", "closer", "setter", "sdr"]) {
      const u = await createUser(`ao-${role}-${s}@t.dev`);
      await one(admin, "select public.invite_member($1,$2,$3)", [org, `ao-${role}-${s}@t.dev`, role]);
      await expect(create(u, `ao-${role.replace("_", "-")}-${s}`)).rejects.toThrow(/Only admins/);
      expect((await one<{ ok: boolean }>(u, "select public.can_create_organization() ok")).ok).toBe(false);
    }
  });

  it("platform_admins is not readable by clients", async () => {
    await expect(one(admin, "select * from private.platform_admins")).rejects.toThrow(/permission denied/);
  });
});
