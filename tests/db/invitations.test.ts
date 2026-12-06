import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { asUser, createAdmin, createUser, pool, uniq } from "./helpers";

let owner: string, mgr: string, org: string, other: string;
const s = uniq();
const one = async <T = Record<string, unknown>>(uid: string, sql: string, params: unknown[] = []) =>
  asUser(uid, async (c) => (await c.query(sql, params)).rows[0] as T);
const signUp = async (email: string, confirmed: boolean) => {
  const id = randomUUID();
  await pool.query("insert into auth.users (id, email, email_confirmed_at) values ($1,$2,$3)", [id, email, confirmed ? new Date() : null]);
  return id;
};
const roleIn = async (o: string, u: string) =>
  (await pool.query("select role_key from organization_memberships where organization_id=$1 and user_id=$2", [o, u])).rows[0]?.role_key;

beforeAll(async () => {
  owner = await createAdmin(`iv-owner-${s}@t.dev`);
  mgr = await createUser(`iv-mgr-${s}@t.dev`);
  org = (await one<{ id: string }>(owner, "select public.create_organization($1,$2,$3) id", ["Iv", `iv-${s}`, "O"])).id;
  other = (await one<{ id: string }>(owner, "select public.create_organization($1,$2,$3) id", ["Iv2", `iv2-${s}`, "O"])).id;
  await one(owner, "select public.invite_member($1,$2,'sales_manager')", [org, `iv-mgr-${s}@t.dev`]);
});
afterAll(() => pool.end());

describe("invitations", () => {
  it("existing user is added at once; new email becomes a pending invitation", async () => {
    expect(await roleIn(org, mgr)).toBe("sales_manager");
    const r = await one<{ r: string }>(owner, "select public.invite_member($1,$2,'closer') r", [org, `New-${s}@t.dev`]);
    expect(r.r).toBe("invited");
    const inv = await one<{ email: string; status: string }>(owner, "select email, status from organization_invitations where organization_id=$1", [org]);
    expect(inv).toMatchObject({ email: `new-${s}@t.dev`, status: "pending" });
    await expect(one(owner, "select public.invite_member($1,$2,'closer')", [org, `iv-mgr-${s}@t.dev`])).rejects.toThrow(/Already a member/);
  });

  it("activates only after email confirmation, only in the inviting org", async () => {
    const u = await signUp(`new-${s}@t.dev`, false);
    expect(await roleIn(org, u)).toBeUndefined();               // unconfirmed: nothing granted
    await pool.query("update auth.users set email_confirmed_at = now() where id=$1", [u]);
    expect(await roleIn(org, u)).toBe("closer");
    expect(await roleIn(other, u)).toBeUndefined();
    const inv = await one<{ status: string }>(owner, "select status from organization_invitations where organization_id=$1 and email=$2", [org, `new-${s}@t.dev`]);
    expect(inv.status).toBe("accepted");
  });

  it("enforces permission and rank; revoked invitations never activate", async () => {
    await expect(one(mgr, "select public.invite_member($1,'y@t.dev','closer')", [org])).rejects.toThrow(/permission/);
    expect(await asUser(mgr, async (c) => (await c.query("select * from organization_invitations")).rows)).toEqual([]);
    await expect(one(mgr, "select public.invite_member($1,'y@t.dev','closer')", [other])).rejects.toThrow(/permission/);
    await expect(one(owner, "select public.invite_member($1,'not-an-email','closer')", [org])).rejects.toThrow(/valid email/);
    await one(owner, "select public.invite_member($1,$2,'closer')", [org, `late-${s}@t.dev`]);
    const { id } = await one<{ id: string }>(owner, "select id from organization_invitations where email=$1", [`late-${s}@t.dev`]);
    await one(owner, "select public.revoke_invitation($1)", [id]);
    const u = await signUp(`late-${s}@t.dev`, true);
    expect(await roleIn(org, u)).toBeUndefined();
    expect(await asUser(u, async (c) => (await c.query("select * from organization_invitations")).rows)).toEqual([]);
  });

  it("accept_my_invitations picks up an invite the trigger missed (confirmed email only)", async () => {
    const u = await signUp(`miss-${s}@t.dev`, true);
    await pool.query("insert into organization_invitations (organization_id, email, role_key) values ($1,$2,'setter')", [org, `miss-${s}@t.dev`]);
    expect((await one<{ n: number }>(u, "select public.accept_my_invitations() n")).n).toBe(1);
    expect(await roleIn(org, u)).toBe("setter");
    const v = await signUp(`unconf-${s}@t.dev`, false);
    await pool.query("insert into organization_invitations (organization_id, email, role_key) values ($1,$2,'setter')", [org, `unconf-${s}@t.dev`]);
    expect((await one<{ n: number }>(v, "select public.accept_my_invitations() n")).n).toBe(0);
  });
});
