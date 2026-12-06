import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { asUser, createAdmin, createUser, pool, uniq } from "./helpers";

let owner: string, manager: string, closer: string, outsider: string, org: string, offer: string;
const s = uniq();
const q = <T = Record<string, unknown>>(uid: string, sql: string, params: unknown[] = []) =>
  asUser(uid, async (c) => (await c.query(sql, params)).rows as T[]);

beforeAll(async () => {
  owner = await createAdmin(`rp-owner-${s}@t.dev`);
  manager = await createUser(`rp-mgr-${s}@t.dev`);
  closer = await createUser(`rp-closer-${s}@t.dev`);
  outsider = await createUser(`rp-out-${s}@t.dev`);
  org = (await q<{ id: string }>(owner, "select public.create_organization($1,$2,$3) id", ["Rp", `rp-${s}`, "Offer"]))[0].id;
  offer = (await pool.query("select id from offers where organization_id=$1", [org])).rows[0].id;
  await asUser(owner, async (c) => {
    await c.query("select public.add_member_by_email($1,$2,'sales_manager')", [org, `rp-mgr-${s}@t.dev`]);
    await c.query("select public.add_member_by_email($1,$2,'closer')", [org, `rp-closer-${s}@t.dev`]);
    await c.query("insert into offer_access (organization_id, offer_id, user_id) values ($1,$2,$3)", [org, offer, closer]);
  });
  // one won call yesterday (org timezone UTC)
  const { id: contact } = (await q<{ id: string }>(owner, "select public.create_contact($1,$2,'Ana') id", [org, offer]))[0];
  const { id: appt } = (await q<{ id: string }>(owner, "select public.book_appointment($1,$2,$3,60) id",
    [contact, closer, new Date(Date.now() + 600 * 3600e3).toISOString()]))[0];
  await pool.query("update appointments set starts_at = date_trunc('day', now()) - interval '12 hours', ends_at = date_trunc('day', now()) - interval '11 hours' where id=$1", [appt]);
  await q(closer, "select public.submit_post_call_report($1,$2,$3)", [appt,
    { attendance: "showed", outcome: "won", contract_value: 5000, cash_collected: 1000, payment_type: "deposit", qualification: "qualified" }, randomUUID()]);
});
afterAll(() => pool.end());

describe("report snapshots", () => {
  it("creates one snapshot per type for the last closed period, idempotently", async () => {
    expect((await q<{ n: number }>(manager, "select public.ensure_reports($1) n", [org]))[0].n).toBe(4);
    expect((await q<{ n: number }>(manager, "select public.ensure_reports($1) n", [org]))[0].n).toBe(0);
    const [daily] = await q<{ id: string; data: { total: Record<string, unknown>; by_closer: { key: string }[] }; version: number }>(
      manager, "select * from report_snapshots where organization_id=$1 and period_type='daily'", [org]);
    expect(daily.data.total).toMatchObject({ shows: 1, won: 1, contracted: 5000, cash_reported: 1000 });
    expect(daily.data.by_closer[0].key).toBe(closer);
  });

  it("snapshots are frozen until regenerated", async () => {
    await pool.query("update call_outcomes set contract_value = 7000 where organization_id=$1", [org]);
    const read = async () => (await q<{ data: { total: { contracted: number } }; version: number }>(manager,
      "select data, version from report_snapshots where organization_id=$1 and period_type='daily'", [org]))[0];
    expect((await read()).data.total.contracted).toBe(5000);
    await q(manager, "select public.ensure_reports($1,'daily')", [org]);
    expect(await read()).toMatchObject({ version: 2, data: { total: { contracted: 7000 } } });
  });

  it("only report readers see snapshots; reps and outsiders cannot generate", async () => {
    expect(await q(closer, "select * from report_snapshots where organization_id=$1", [org])).toEqual([]);
    expect(await q(outsider, "select * from report_snapshots where organization_id=$1", [org])).toEqual([]);
    await expect(q(closer, "select public.ensure_reports($1)", [org])).rejects.toThrow(/permission/);
    await expect(q(owner, "insert into report_snapshots (organization_id, period_type, period_start, period_end, label, data) values ($1,'daily',now(),now()+interval '1 day','x','{}')", [org])).rejects.toThrow(/permission denied/);
  });

  it("managers comment; authors delete their own; others cannot", async () => {
    const [{ id: rid }] = await q<{ id: string }>(owner, "select id from report_snapshots where organization_id=$1 and period_type='weekly'", [org]);
    const [{ id: cid }] = await q<{ id: string }>(manager, "select public.add_report_comment($1,'Great week — focus on show rate') id", [rid]);
    expect((await q(owner, "select body from report_comments where report_id=$1", [rid])).length).toBe(1);
    await expect(q(closer, "select public.add_report_comment($1,'hi')", [rid])).rejects.toThrow(/permission|not found/);
    await expect(q(owner, "select public.delete_report_comment($1)", [cid])).rejects.toThrow(/not found/);
    await q(manager, "select public.delete_report_comment($1)", [cid]);
    expect(await q(owner, "select * from report_comments where report_id=$1", [rid])).toEqual([]);
  });
});
