import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { asUser, createAdmin, createUser, pool, uniq } from "./helpers";

let owner: string, manager: string, closer: string, closer2: string, setter: string, outsider: string;
let org: string, offer: string;
const s = uniq();

const q = <T = Record<string, unknown>>(uid: string, sql: string, params: unknown[] = []) =>
  asUser(uid, async (c) => (await c.query(sql, params)).rows as T[]);
const one = async <T = Record<string, unknown>>(uid: string, sql: string, params: unknown[] = []) => (await q<T>(uid, sql, params))[0];
const count = async (sql: string, params: unknown[] = []) => Number((await pool.query(sql, params)).rows[0].n);

async function newContact(by: string, name: string, extra: { email?: string; phone?: string } = {}) {
  const r = await one<{ id: string }>(by, "select public.create_contact($1,$2,$3,$4,$5) id",
    [org, offer, name, extra.email ?? null, extra.phone ?? null]);
  return r.id;
}
let dayOffset = 0;
/** Book in the future (as the RPC requires), then move it into the past as superuser so it can be reported. */
async function pastCall(contact: string, who = closer, hoursAgo = 2) {
  const start = new Date(Date.now() + (500 + dayOffset * 2) * 3600e3).toISOString();
  const { id } = await one<{ id: string }>(setter, "select public.book_appointment($1,$2,$3,60) id", [contact, who, start]);
  await pool.query(
    `update appointments set starts_at = t.s, ends_at = t.s + interval '1 hour'
       from (select now() - make_interval(hours => $2) - make_interval(days => $3) s) t where id = $1`,
    [id, hoursAgo, ++dayOffset]);
  return id;
}
const report = (uid: string, appt: string, payload: Record<string, unknown>, key = randomUUID()) =>
  one<{ r: Record<string, unknown> }>(uid, "select public.submit_post_call_report($1,$2,$3) r", [appt, payload, key]).then((x) => x.r);

beforeAll(async () => {
  owner = await createAdmin(`p2-owner-${s}@t.dev`);
  manager = await createUser(`p2-mgr-${s}@t.dev`);
  closer = await createUser(`p2-closer-${s}@t.dev`);
  closer2 = await createUser(`p2-closer2-${s}@t.dev`);
  setter = await createUser(`p2-setter-${s}@t.dev`);
  outsider = await createAdmin(`p2-out-${s}@t.dev`);
  org = (await one<{ id: string }>(owner, "select public.create_organization($1,$2,$3) id", ["P2", `p2-${s}`, "Mentorship"])).id;
  await one(outsider, "select public.create_organization($1,$2,$3) id", ["Other", `p2o-${s}`, "X"]); // outsider has their own org
  offer = (await pool.query("select id from offers where organization_id=$1", [org])).rows[0].id;
  await asUser(owner, async (c) => {
    for (const [e, r] of [[`p2-mgr-${s}@t.dev`, "sales_manager"], [`p2-closer-${s}@t.dev`, "closer"],
      [`p2-closer2-${s}@t.dev`, "closer"], [`p2-setter-${s}@t.dev`, "setter"]]) {
      await c.query("select public.add_member_by_email($1,$2,$3)", [org, e, r]);
    }
    for (const u of [closer, closer2, setter]) await c.query("insert into offer_access (organization_id, offer_id, user_id) values ($1,$2,$3)", [org, offer, u]);
  });
});
afterAll(() => pool.end());

describe("setup", () => {
  it("every offer gets a default pipeline with semantic stages, every org gets objections", async () => {
    expect(await count("select count(*) n from pipeline_stages s join pipelines p on p.id=s.pipeline_id where p.offer_id=$1", [offer])).toBe(10);
    expect(await count("select count(*) n from objections where organization_id=$1", [org])).toBeGreaterThanOrEqual(6);
  });
});

describe("contacts", () => {
  it("setter creating a lead becomes its setter; an opportunity opens at stage 'new'", async () => {
    const id = await newContact(setter, "Ana Lead", { email: `ana-${s}@x.com` });
    const r = (await pool.query(
      `select c.setter_id, s.kind from contacts c join opportunities o on o.contact_id=c.id join pipeline_stages s on s.id=o.stage_id where c.id=$1`, [id])).rows[0];
    expect(r).toEqual({ setter_id: setter, kind: "new" });
  });
  it("dedupes by email (case-insensitive) and phone", async () => {
    await newContact(setter, "Bo", { email: `bo-${s}@x.com`, phone: "+1 (555) 010-9999" });
    await expect(newContact(setter, "Bo2", { email: `BO-${s}@X.com` })).rejects.toThrow(/already exists/);
    await expect(newContact(setter, "Bo3", { phone: "+15550109999" })).rejects.toThrow(/already exists/);
  });
  it("reps only see assigned contacts; managers see all; other orgs see nothing", async () => {
    const id = await newContact(setter, "Private Lead");
    expect((await q(closer2, "select id from contacts where id=$1", [id])).length).toBe(0);
    expect((await q(manager, "select id from contacts where id=$1", [id])).length).toBe(1);
    expect((await q(outsider, "select id from contacts where id=$1", [id])).length).toBe(0);
  });
  it("clients cannot write tables directly", async () => {
    await expect(q(owner, "insert into contacts (organization_id, offer_id, full_name) values ($1,$2,'x')", [org, offer])).rejects.toThrow(/permission denied/);
    await expect(q(owner, "update opportunities set value = 1")).rejects.toThrow(/permission denied/);
    await expect(q(owner, "select * from call_report_submissions")).rejects.toThrow(/permission denied/);
  });
  it("cannot create contacts in another org", async () => {
    await expect(asUser(outsider, (c) => c.query("select public.create_contact($1,$2,'x')", [org, offer]))).rejects.toThrow(/permission/);
  });
});

describe("pipeline", () => {
  it("move_opportunity writes history and rejects stale versions", async () => {
    const id = await newContact(setter, "Mover");
    const opp = (await pool.query("select id, version, pipeline_id from opportunities where contact_id=$1", [id])).rows[0];
    const qualified = (await pool.query("select public.stage_by_kind($1,'qualified') id", [opp.pipeline_id])).rows[0].id;
    const v = (await one<{ v: number }>(setter, "select public.move_opportunity($1,$2,$3) v", [opp.id, qualified, opp.version])).v;
    expect(v).toBe(opp.version + 1);
    await expect(one(setter, "select public.move_opportunity($1,$2,$3)", [opp.id, qualified, opp.version])).rejects.toThrow(/changed by someone else/);
    expect(await count("select count(*) n from pipeline_stage_history where opportunity_id=$1 and source='manual'", [opp.id])).toBe(1);
  });
});

describe("appointments", () => {
  it("booking moves the deal to 'booked' and prevents double booking the closer", async () => {
    const id = await newContact(setter, "Booker");
    const t = new Date(Date.now() + 72 * 3600e3).toISOString();
    await one(setter, "select public.book_appointment($1,$2,$3,60)", [id, closer, t]);
    expect((await pool.query("select s.kind from opportunities o join pipeline_stages s on s.id=o.stage_id where o.contact_id=$1", [id])).rows[0].kind).toBe("booked");
    const other = await newContact(setter, "Booker2");
    await expect(one(setter, "select public.book_appointment($1,$2,$3,30)", [other, closer, t])).rejects.toThrow(/already has a call/);
  });
  it("only people who can run calls can be booked as closer", async () => {
    const id = await newContact(setter, "Wrong closer");
    await expect(one(setter, "select public.book_appointment($1,$2,$3,60)", [id, setter, new Date(Date.now() + 99 * 3600e3).toISOString()]))
      .rejects.toThrow(/closer who can run/);
  });
  it("past scheduled calls show up as pending outcomes for their closer only", async () => {
    const appt = await pastCall(await newContact(setter, "Pending"));
    expect((await q(closer, "select id from v_pending_outcomes where id=$1", [appt])).length).toBe(1);
    expect((await q(closer2, "select id from v_pending_outcomes where id=$1", [appt])).length).toBe(0);
    expect((await q(manager, "select id from v_pending_outcomes where id=$1", [appt])).length).toBe(1);
  });
});

describe("submit_post_call_report", () => {
  it("rejects calls that have not started and reports by other closers", async () => {
    const contact = await newContact(setter, "Future");
    const { id } = await one<{ id: string }>(setter, "select public.book_appointment($1,$2,$3,60) id", [contact, closer, new Date(Date.now() + 200 * 3600e3).toISOString()]);
    await expect(report(closer, id, { attendance: "no_show" })).rejects.toThrow(/once it has started/);
    const past = await pastCall(await newContact(setter, "Not yours"));
    await expect(report(closer2, past, { attendance: "no_show" })).rejects.toThrow(/not found|Only the closer/);
    await expect(report(setter, past, { attendance: "no_show" })).rejects.toThrow(/Only the closer/);
  });

  it("won: marks deal won with value, appointment reported, history + event; replay with same key is a no-op", async () => {
    const contact = await newContact(setter, "Winner");
    const appt = await pastCall(contact);
    const key = randomUUID();
    const payload = { attendance: "showed", outcome: "won", contract_value: 6000, cash_collected: 2000, payment_type: "payment_plan", qualification: "qualified", lead_score: 5 };
    const r1 = await report(closer, appt, payload, key);
    expect(r1).toMatchObject({ revision: 1, outcome: "won", replayed: false });
    const snap = async () => (await pool.query(
      `select (select count(*)::int from call_outcomes where appointment_id=$1) outcomes,
              (select count(*)::int from pipeline_stage_history h join appointments a on a.opportunity_id=h.opportunity_id where a.id=$1) history,
              (select count(*)::int from domain_events where aggregate_id=$2) events,
              (select count(*)::int from activity_logs where contact_id=$3 and kind='call.reported') activity,
              (select count(*)::int from call_outcome_revisions r join call_outcomes o on o.id=r.call_outcome_id where o.appointment_id=$1) revisions`,
      [appt, r1.call_outcome_id, contact])).rows[0];
    const before = await snap();
    const r2 = await report(closer, appt, payload, key);
    expect(r2).toMatchObject({ call_outcome_id: r1.call_outcome_id, revision: 1, replayed: true });
    expect(await snap()).toEqual(before);
    const st = (await pool.query(
      `select o.status, o.value::float, s.kind, a.status appt from opportunities o join pipeline_stages s on s.id=o.stage_id
         join appointments a on a.opportunity_id=o.id where a.id=$1`, [appt])).rows[0];
    expect(st).toEqual({ status: "won", value: 6000, kind: "won", appt: "reported" });
    expect(await count("select count(*) n from pipeline_stage_history h join appointments a on a.opportunity_id=h.opportunity_id where a.id=$1 and h.source='post_call_report'", [appt])).toBe(1);
  });

  it("concurrent submissions with the same key produce exactly one report", async () => {
    const appt = await pastCall(await newContact(setter, "Racer"));
    const key = randomUUID();
    const rs = await Promise.all([1, 2, 3, 4].map(() => report(closer, appt, { attendance: "showed", outcome: "lost", reason: "price" }, key)));
    expect(new Set(rs.map((r) => r.call_outcome_id)).size).toBe(1);
    expect(rs.filter((r) => r.replayed === false).length).toBe(1);
    expect(await count("select count(*) n from call_outcomes where appointment_id=$1", [appt])).toBe(1);
  });

  it("follow-up creates one follow-up + task; edits revise without duplicating; switching outcome cancels them", async () => {
    const appt = await pastCall(await newContact(setter, "Thinker"));
    const due1 = new Date(Date.now() + 2 * 86400e3).toISOString();
    const due2 = new Date(Date.now() + 5 * 86400e3).toISOString();
    const fu = { attendance: "showed", outcome: "follow_up", follow_up_at: due1, reason: "spouse" };
    const k = randomUUID();
    const r1 = await report(closer, appt, fu, k);
    await report(closer, appt, fu, k); // retry of the same submission
    const counts = async () => (await pool.query(
      `select (select count(*)::int from follow_ups where source_call_outcome_id=$1) fu,
              (select count(*)::int from tasks where source_call_outcome_id=$1) tasks,
              (select count(*)::int from follow_ups where source_call_outcome_id=$1 and status='open') fu_open,
              (select count(*)::int from tasks where source_call_outcome_id=$1 and status='open') tasks_open`, [r1.call_outcome_id])).rows[0];
    expect(await counts()).toEqual({ fu: 1, tasks: 1, fu_open: 1, tasks_open: 1 });

    const r2 = await report(closer, appt, { ...fu, follow_up_at: due2 }); // genuine edit, new key
    expect(r2.revision).toBe(2);
    expect(await counts()).toEqual({ fu: 1, tasks: 1, fu_open: 1, tasks_open: 1 });
    expect(new Date((await pool.query("select due_at from follow_ups where source_call_outcome_id=$1", [r1.call_outcome_id])).rows[0].due_at).toISOString()).toBe(due2);
    expect(await count("select count(*) n from call_outcome_revisions where call_outcome_id=$1", [r1.call_outcome_id])).toBe(1);

    await report(closer, appt, { attendance: "showed", outcome: "lost", reason: "went cold" });
    expect(await counts()).toEqual({ fu: 1, tasks: 1, fu_open: 0, tasks_open: 0 });
    expect((await pool.query("select o.status from opportunities o join appointments a on a.opportunity_id=o.id where a.id=$1", [appt])).rows[0].status).toBe("lost");
  });

  it("no-show creates a re-book task for the setter and moves the deal to no_show", async () => {
    const appt = await pastCall(await newContact(setter, "Ghost"));
    const r = await report(closer, appt, { attendance: "no_show" });
    const t = (await pool.query("select assignee_id, source_kind from tasks where source_call_outcome_id=$1", [r.call_outcome_id])).rows;
    expect(t).toEqual([{ assignee_id: setter, source_kind: "rebook_no_show" }]);
    expect((await q(setter, "select id from tasks where source_call_outcome_id=$1", [r.call_outcome_id])).length).toBe(1);
    expect((await q(closer2, "select id from tasks where source_call_outcome_id=$1", [r.call_outcome_id])).length).toBe(0);
  });

  it("validates won/follow-up requirements", async () => {
    const appt = await pastCall(await newContact(setter, "Invalid"));
    await expect(report(closer, appt, { attendance: "showed", outcome: "won" })).rejects.toThrow(/contract value/);
    await expect(report(closer, appt, { attendance: "showed", outcome: "follow_up" })).rejects.toThrow(/future date/);
    await expect(report(closer, appt, { attendance: "showed" })).rejects.toThrow(/outcome/);
    expect(await count("select count(*) n from call_outcomes where appointment_id=$1", [appt])).toBe(0);
  });

  it("a manager can correct any report (edit_any)", async () => {
    const appt = await pastCall(await newContact(setter, "Correct me"));
    await report(closer, appt, { attendance: "no_show" });
    const r = await report(manager, appt, { attendance: "showed", outcome: "lost" });
    expect(r.revision).toBe(2);
  });
});
