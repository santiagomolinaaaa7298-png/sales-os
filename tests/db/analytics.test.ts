import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { asUser, createAdmin, createUser, pool, uniq } from "./helpers";

let owner: string, closer: string, closer2: string, setter: string, outsider: string;
let org: string, offer: string;
const s = uniq();
const q = <T = Record<string, unknown>>(uid: string, sql: string, params: unknown[] = []) =>
  asUser(uid, async (c) => (await c.query(sql, params)).rows as T[]);
const one = async <T = Record<string, unknown>>(uid: string, sql: string, params: unknown[] = []) => (await q<T>(uid, sql, params))[0];
let n = 0;

async function call(who: string, attendance: string, extra: Record<string, unknown> = {}, source?: string) {
  const attr = source ? JSON.stringify({ utm_source: source }) : null;
  const { id: contact } = await one<{ id: string }>(setter,
    "select public.create_contact($1,$2,$3,null,null,$4,null,'{}',$5::jsonb) id", [org, offer, `C${++n}`, setter, attr]);
  const start = new Date(Date.now() + (500 + n * 2) * 3600e3).toISOString();
  const { id } = await one<{ id: string }>(setter, "select public.book_appointment($1,$2,$3,60) id", [contact, who, start]);
  await pool.query("update appointments set starts_at = now() - make_interval(hours => $2), ends_at = now() - make_interval(hours => $2) + interval '1 hour' where id=$1", [id, n * 3]);
  await one(who, "select public.submit_post_call_report($1,$2,$3)", [id, { attendance, ...extra }, randomUUID()]);
}
const metrics = (uid: string, group = "none", user: string | null = null) =>
  q<Record<string, string | number | null>>(uid,
    "select * from public.sales_metrics($1, now() - interval '30 days', now() + interval '1 day', null, $2, $3)", [org, group, user]);

beforeAll(async () => {
  owner = await createAdmin(`an-owner-${s}@t.dev`);
  closer = await createUser(`an-closer-${s}@t.dev`);
  closer2 = await createUser(`an-closer2-${s}@t.dev`);
  setter = await createUser(`an-setter-${s}@t.dev`);
  outsider = await createAdmin(`an-out-${s}@t.dev`);
  org = (await one<{ id: string }>(owner, "select public.create_organization($1,$2,$3) id", ["An", `an-${s}`, "Offer"])).id;
  await one(outsider, "select public.create_organization($1,$2,$3) id", ["Out", `ano-${s}`, "X"]);
  offer = (await pool.query("select id from offers where organization_id=$1", [org])).rows[0].id;
  await asUser(owner, async (c) => {
    for (const [e, r] of [[`an-closer-${s}@t.dev`, "closer"], [`an-closer2-${s}@t.dev`, "closer"], [`an-setter-${s}@t.dev`, "setter"]])
      await c.query("select public.add_member_by_email($1,$2,$3)", [org, e, r]);
    for (const u of [closer, closer2, setter]) await c.query("insert into offer_access (organization_id, offer_id, user_id) values ($1,$2,$3)", [org, offer, u]);
  });
  const won = { outcome: "won", contract_value: 6000, cash_collected: 2000, payment_type: "payment_plan", qualification: "qualified" };
  await call(closer, "showed", won, "ig");
  await call(closer, "showed", { outcome: "lost", qualification: "qualified", reason: "price" }, "ig");
  await call(closer, "no_show");
  await call(closer2, "showed", { ...won, contract_value: 4000, cash_collected: 4000, payment_type: "paid_in_full", qualification: "unqualified" }, "yt");
  await call(closer2, "cancelled");
});
afterAll(() => pool.end());

describe("sales_metrics", () => {
  it("computes dictionary formulas for the whole org (owner)", async () => {
    const [m] = await metrics(owner);
    expect(m).toMatchObject({ key: "all", leads: 5, booked: 5, shows: 3, no_shows: 1, cancelled: 1, qualified: 2, offers_made: 3, won: 2, lost: 1 });
    expect(Number(m.contracted)).toBe(10000);
    expect(Number(m.cash_reported)).toBe(6000);
    expect(Number(m.show_rate)).toBe(0.75);          // 3 / (3 + 1), cancellations excluded
    expect(Number(m.close_rate)).toBeCloseTo(0.6667);
    expect(Number(m.qualified_close_rate)).toBe(0.5);
    expect(Number(m.aov)).toBe(5000);
    expect(Number(m.cash_per_booked)).toBe(1200);
  });

  it("groups by closer and by source (unattributed kept separate)", async () => {
    const byCloser = Object.fromEntries((await metrics(owner, "closer")).map((r) => [r.key, r]));
    expect(byCloser[closer]).toMatchObject({ shows: 2, won: 1, no_shows: 1 });
    expect(byCloser[closer2]).toMatchObject({ shows: 1, won: 1, cancelled: 1 });
    const bySource = Object.fromEntries((await metrics(owner, "source")).map((r) => [r.key, r]));
    expect(bySource.ig).toMatchObject({ leads: 2, won: 1 });
    expect(bySource.yt).toMatchObject({ leads: 1, won: 1 });
    expect(bySource.Unattributed).toMatchObject({ leads: 2 });
  });

  it("RLS scopes reps to their own calls; outsiders see nothing", async () => {
    const [m] = await metrics(closer2);
    expect(m).toMatchObject({ shows: 1, won: 1, cancelled: 1, no_shows: 0 });
    expect(await metrics(outsider)).toEqual([]);
    const [mine] = await metrics(owner, "none", closer);
    expect(mine).toMatchObject({ shows: 2, won: 1 });
  });

  it("zero denominators return null", async () => {
    const r = await q(owner, "select * from public.sales_metrics($1, now() - interval '1000 days', now() - interval '999 days')", [org]);
    expect(r).toEqual([]);
    const [m] = await metrics(setter, "none", randomUUID());
    expect(m).toBeUndefined();
  });
});

describe("leaderboard + periods", () => {
  it("shows every closer's aggregates to a rep, but not to outsiders", async () => {
    const rows = await q<{ user_id: string; won: number; cash_reported: string }>(closer,
      "select * from public.leaderboard($1, now() - interval '30 days', now() + interval '1 day', 'closer')", [org]);
    expect(rows.map((r) => r.user_id)).toEqual([closer2, closer]); // ranked by cash
    await expect(q(outsider, "select * from public.leaderboard($1, now() - interval '1 day', now(), 'closer')", [org])).rejects.toThrow(/Not a member/);
  });

  it("commercial cycle bounds follow cycle_start_day in org timezone", async () => {
    await pool.query("update organizations set timezone='America/Bogota', cycle_start_day=15 where id=$1", [org]);
    const [c] = await q<{ starts_at: Date; ends_at: Date }>(owner, "select * from public.period_bounds($1,'cycle')", [org]);
    const [p] = await q<{ starts_at: Date; ends_at: Date }>(owner, "select * from public.period_bounds($1,'prev_cycle')", [org]);
    expect(c.starts_at.getUTCDate()).toBe(15);
    expect(c.starts_at.getUTCHours()).toBe(5); // 00:00 Bogotá = 05:00 UTC
    expect(p.ends_at.getTime()).toBe(c.starts_at.getTime());
    expect(c.starts_at.getTime()).toBeLessThanOrEqual(Date.now());
    expect(c.ends_at.getTime()).toBeGreaterThan(Date.now());
    await expect(q(outsider, "select * from public.period_bounds($1,'cycle')", [org])).rejects.toThrow(/Not a member/);
  });
});
