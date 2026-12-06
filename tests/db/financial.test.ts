import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { asUser, createAdmin, createUser, pool, uniq } from "./helpers";

let owner: string, finance: string, closer: string, setter: string, closer2: string, outsider: string;
let org: string, offer: string;
const s = uniq();
const q = <T = Record<string, unknown>>(uid: string, sql: string, params: unknown[] = []) =>
  asUser(uid, async (c) => (await c.query(sql, params)).rows as T[]);
const one = async <T = Record<string, unknown>>(uid: string, sql: string, params: unknown[] = []) => (await q<T>(uid, sql, params))[0];
let n = 0;

/** books + reports a won call for `who` (setter = `setter`), returns ids */
async function wonCall(who: string, contract: number, cash: number) {
  const { id: contact } = await one<{ id: string }>(setter,
    "select public.create_contact($1,$2,$3,null,null,$4) id", [org, offer, `F${++n}`, setter]);
  const { id: appt } = await one<{ id: string }>(setter, "select public.book_appointment($1,$2,$3,60) id",
    [contact, who, new Date(Date.now() + (900 + n * 2) * 3600e3).toISOString()]);
  await pool.query("update appointments set starts_at = now() - make_interval(hours => $2), ends_at = now() - make_interval(hours => $2) + interval '1 hour' where id=$1", [appt, n * 3]);
  await one(who, "select public.submit_post_call_report($1,$2,$3)", [appt,
    { attendance: "showed", outcome: "won", contract_value: contract, cash_collected: cash, payment_type: "payment_plan", qualification: "qualified" }, randomUUID()]);
  const co = (await pool.query("select id from call_outcomes where appointment_id=$1", [appt])).rows[0].id as string;
  const tx = (await pool.query("select * from transactions where call_outcome_id=$1 and source='call_report'", [co])).rows[0];
  return { contact, appt, co, tx };
}
const recs = async (tx: string) =>
  (await pool.query("select role, beneficiary_id, amount::float, status, rate_percent::float from commission_records where transaction_id=$1 order by role", [tx])).rows;

beforeAll(async () => {
  owner = await createAdmin(`fi-owner-${s}@t.dev`);
  finance = await createUser(`fi-fin-${s}@t.dev`);
  closer = await createUser(`fi-closer-${s}@t.dev`);
  closer2 = await createUser(`fi-closer2-${s}@t.dev`);
  setter = await createUser(`fi-setter-${s}@t.dev`);
  outsider = await createUser(`fi-out-${s}@t.dev`);
  org = (await one<{ id: string }>(owner, "select public.create_organization($1,$2,$3) id", ["Fi", `fi-${s}`, "Offer"])).id;
  offer = (await pool.query("select id from offers where organization_id=$1", [org])).rows[0].id;
  await asUser(owner, async (c) => {
    for (const [e, r] of [[`fi-fin-${s}@t.dev`, "finance_manager"], [`fi-closer-${s}@t.dev`, "closer"], [`fi-closer2-${s}@t.dev`, "closer"], [`fi-setter-${s}@t.dev`, "setter"]])
      await c.query("select public.add_member_by_email($1,$2,$3)", [org, e, r]);
    for (const u of [closer, closer2, setter]) await c.query("insert into offer_access (organization_id, offer_id, user_id) values ($1,$2,$3)", [org, offer, u]);
  });
  const past = new Date(Date.now() - 365 * 864e5).toISOString();
  await one(finance, "select public.set_commission_rule($1,'closer',null,null,10,$2)", [org, past]);
  await one(finance, "select public.set_commission_rule($1,'setter',null,null,5,$2)", [org, past]);
  await one(finance, "select public.set_commission_rule($1,'closer',null,$2,20,$3)", [org, closer2, past]); // personal override
});
afterAll(() => pool.end());

describe("reported payments", () => {
  it("won report → unverified transaction + estimated commissions; edits update, never duplicate", async () => {
    const { appt, tx } = await wonCall(closer, 6000, 2000);
    expect(tx).toMatchObject({ type: "payment", status: "reported_unverified", source: "call_report", amount: "2000.00", setter_id: setter });
    expect(await recs(tx.id)).toEqual([
      { role: "closer", beneficiary_id: closer, amount: 200, status: "estimated", rate_percent: 10 },
      { role: "setter", beneficiary_id: setter, amount: 100, status: "estimated", rate_percent: 5 },
    ]);
    await one(closer, "select public.submit_post_call_report($1,$2,$3)", [appt,
      { attendance: "showed", outcome: "won", contract_value: 6000, cash_collected: 3000, payment_type: "payment_plan" }, randomUUID()]);
    const all = (await pool.query("select amount from transactions where contact_id=$1", [tx.contact_id])).rows;
    expect(all).toEqual([{ amount: "3000.00" }]);
    expect((await recs(tx.id))[0].amount).toBe(300);
    // switching to lost removes the unverified claim
    await one(closer, "select public.submit_post_call_report($1,$2,$3)", [appt,
      { attendance: "showed", outcome: "lost", reason: "price" }, randomUUID()]);
    expect((await pool.query("select count(*)::int n from transactions where contact_id=$1", [tx.contact_id])).rows[0].n).toBe(0);
  });

  it("most specific rule wins (personal override)", async () => {
    const { tx } = await wonCall(closer2, 4000, 1000);
    expect((await recs(tx.id))[0]).toMatchObject({ beneficiary_id: closer2, amount: 200, rate_percent: 20 });
  });
});

describe("verification, refunds, lifecycle", () => {
  it("only finance verifies; verified → pending; failed → reversed", async () => {
    const a = await wonCall(closer, 5000, 1000);
    await expect(one(closer, "select public.review_transaction($1,'verified')", [a.tx.id])).rejects.toThrow(/permission/);
    await one(finance, "select public.review_transaction($1,'verified','bank ok')", [a.tx.id]);
    expect((await recs(a.tx.id)).map((r) => r.status)).toEqual(["pending", "pending"]);
    await expect(one(finance, "select public.review_transaction($1,'failed')", [a.tx.id])).rejects.toThrow(/already reviewed/);
    // a later report edit does not rewrite a verified transaction
    await one(closer, "select public.submit_post_call_report($1,$2,$3)", [a.appt,
      { attendance: "showed", outcome: "won", contract_value: 5000, cash_collected: 4000, payment_type: "payment_plan" }, randomUUID()]);
    expect((await pool.query("select amount from transactions where id=$1", [a.tx.id])).rows[0].amount).toBe("1000.00");

    const b = await wonCall(closer, 5000, 500);
    await one(finance, "select public.review_transaction($1,'failed')", [b.tx.id]);
    expect((await recs(b.tx.id)).map((r) => r.status)).toEqual(["reversed", "reversed"]);
  });

  it("approve → paid; refund creates clawbacks; over-refund rejected; idempotent", async () => {
    const a = await wonCall(closer, 8000, 2000);
    await one(finance, "select public.review_transaction($1,'verified')", [a.tx.id]);
    const ids = (await pool.query("select id from commission_records where transaction_id=$1", [a.tx.id])).rows.map((r) => r.id);
    await expect(one(closer, "select public.advance_commissions($1,$2,'approved')", [org, ids])).rejects.toThrow(/permission/);
    expect((await one<{ n: number }>(finance, "select public.advance_commissions($1,$2,'paid') n", [org, ids])).n).toBe(0); // must approve first
    expect((await one<{ n: number }>(finance, "select public.advance_commissions($1,$2,'approved') n", [org, ids])).n).toBe(2);
    expect((await one<{ n: number }>(finance, "select public.advance_commissions($1,$2,'paid') n", [org, ids])).n).toBe(2);

    const key = randomUUID();
    const { id: r1 } = await one<{ id: string }>(finance, "select public.record_refund($1,'refund',500,'partial',$2) id", [a.tx.id, key]);
    const { id: r2 } = await one<{ id: string }>(finance, "select public.record_refund($1,'refund',500,'partial',$2) id", [a.tx.id, key]);
    expect(r2).toBe(r1);
    expect(await recs(r1)).toEqual([
      { role: "closer", beneficiary_id: closer, amount: -50, status: "pending", rate_percent: 10 },
      { role: "setter", beneficiary_id: setter, amount: -25, status: "pending", rate_percent: 5 },
    ]);
    expect((await recs(a.tx.id)).map((r) => r.status)).toEqual(["paid", "paid"]); // paid rows untouched
    await expect(one(finance, "select public.record_refund($1,'chargeback',1600,null,$2)", [a.tx.id, randomUUID()])).rejects.toThrow(/between 0 and 1500/);
    await expect(one(finance, "select public.record_refund($1,'refund',10,null,$2)", [r1, randomUUID()])).rejects.toThrow(/Only verified payments/);
  });

  it("payment plan splits the remainder; paying installments completes it", async () => {
    const a = await wonCall(closer, 3000, 1000);
    await expect(one(closer, "select public.create_payment_plan($1,3,current_date,'monthly')", [a.co])).rejects.toThrow(/permission/);
    const { id: plan } = await one<{ id: string }>(finance, "select public.create_payment_plan($1,3,current_date - 40,'monthly') id", [a.co]);
    const inst = (await pool.query("select id, amount, due_date from payment_installments where plan_id=$1 order by seq", [plan])).rows;
    expect(inst.map((i) => i.amount)).toEqual(["666.66", "666.66", "666.68"]);
    const [rev] = await q<{ overdue_installments: number }>(finance, "select * from public.revenue_summary($1, now() - interval '30 days', now() + interval '1 day')", [org]);
    expect(rev.overdue_installments).toBeGreaterThanOrEqual(1);
    for (const i of inst) {
      const key = randomUUID();
      await one(finance, "select public.record_payment($1,$2,now(),'card','ref',$3,$4)", [a.contact, i.amount, i.id, key]);
    }
    expect((await pool.query("select status from payment_plans where id=$1", [plan])).rows[0].status).toBe("completed");
    const tx = (await pool.query("select * from transactions where installment_id=$1", [inst[0].id])).rows[0];
    expect(tx).toMatchObject({ status: "verified", source: "installment", closer_id: closer, call_outcome_id: a.co });
    expect((await recs(tx.id))[0]).toMatchObject({ amount: 66.67, status: "pending" });
    await expect(one(finance, "select public.record_payment($1,10,now(),null,null,$2,$3)", [a.contact, inst[0].id, randomUUID()])).rejects.toThrow(/already paid/);
    await expect(one(finance, "select public.create_payment_plan($1,2,current_date,'weekly')", [a.co])).rejects.toThrow(/paid installments|Nothing left/);
  });
});

describe("rules, RLS and revenue", () => {
  it("rule versions: new rate closes the old one; past transactions keep theirs", async () => {
    const rules = async () => (await pool.query("select rate_percent::float r, effective_to from commission_rules where organization_id=$1 and role='setter' and user_id is null order by effective_from", [org])).rows;
    await one(finance, "select public.set_commission_rule($1,'setter',null,null,7)", [org]);
    const r = await rules();
    expect(r.map((x) => x.r)).toEqual([5, 7]);
    expect(r[0].effective_to).not.toBeNull();
    await expect(one(closer, "select public.set_commission_rule($1,'setter',null,null,50)", [org])).rejects.toThrow(/permission/);
    await expect(one(finance, "select public.set_commission_rule($1,'setter',null,null,7, now() - interval '400 days')", [org])).rejects.toThrow(/must start after/);
  });

  it("reps see only their own money; outsiders see nothing", async () => {
    const c2 = await q<{ beneficiary_id: string }>(closer2, "select beneficiary_id from commission_records");
    expect(c2.length).toBeGreaterThan(0);
    expect(c2.every((r) => r.beneficiary_id === closer2)).toBe(true);
    const t2 = await q<{ closer_id: string }>(closer2, "select closer_id from transactions");
    expect(t2.every((r) => r.closer_id === closer2)).toBe(true);
    expect(await q(outsider, "select * from transactions")).toEqual([]);
    expect(await q(outsider, "select * from commission_records")).toEqual([]);
    await expect(q(owner, "insert into transactions (organization_id) values ($1)", [org])).rejects.toThrow(/permission denied/);
  });

  it("revenue summary separates verified, unverified, refunds", async () => {
    const [r] = await q<Record<string, string>>(owner, "select * from public.revenue_summary($1, now() - interval '30 days', now() + interval '1 day')", [org]);
    const cash = Number(r.cash_verified), refunds = Number(r.refunds);
    expect(refunds).toBe(500);
    expect(Number(r.net_cash)).toBe(cash - refunds - Number(r.chargebacks));
    expect(Number(r.cash_unverified)).toBeGreaterThan(0);
    expect(Number(r.collection_rate)).toBeGreaterThan(0);
  });
});
