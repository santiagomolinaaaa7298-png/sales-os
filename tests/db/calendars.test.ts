import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, createAdmin, createUser, pool, uniq } from "./helpers";

let owner: string, c1: string, c2: string, setter: string, outsider: string, org: string, offer: string, cal: string;
const s = uniq();
const slug = `cal-${s}`;
const q = <T = Record<string, unknown>>(uid: string | null, sql: string, params: unknown[] = []) =>
  asUser(uid, async (c) => (await c.query(sql, params)).rows as T[]);
const one = async <T = Record<string, unknown>>(uid: string | null, sql: string, params: unknown[] = []) => (await q<T>(uid, sql, params))[0];
const allWeek = JSON.stringify([0, 1, 2, 3, 4, 5, 6].map((d) => ({ weekday: d, start: "00:00", end: "23:30" })));
const from = () => new Date(Date.now() + 24 * 3600e3).toISOString();
const to = () => new Date(Date.now() + 3 * 24 * 3600e3).toISOString();
const saveCal = (uid: string, members: string[], pub = true) =>
  one<{ id: string }>(uid, "select public.save_calendar($1,null,$2,'Discovery',$3,30,30,0,0,14,'https://meet.example.com/x',null,$4,true,$5) id",
    [org, offer, slug, pub, members]);

beforeAll(async () => {
  owner = await createAdmin(`ca-owner-${s}@t.dev`);
  c1 = await createUser(`ca-c1-${s}@t.dev`);
  c2 = await createUser(`ca-c2-${s}@t.dev`);
  setter = await createUser(`ca-set-${s}@t.dev`);
  outsider = await createUser(`ca-out-${s}@t.dev`);
  org = (await one<{ id: string }>(owner, "select public.create_organization($1,$2,$3) id", ["Ca", `ca-${s}`, "Offer"])).id;
  offer = (await pool.query("select id from offers where organization_id=$1", [org])).rows[0].id;
  for (const [e, r] of [[`ca-c1-${s}@t.dev`, "closer"], [`ca-c2-${s}@t.dev`, "closer"], [`ca-set-${s}@t.dev`, "setter"]])
    await one(owner, "select public.add_member_by_email($1,$2,$3)", [org, e, r]);
  for (const u of [c1, setter]) await pool.query("insert into offer_access (organization_id, offer_id, user_id) values ($1,$2,$3)", [org, offer, u]);
});
afterAll(() => pool.end());

describe("availability", () => {
  it("reps set their own hours; validation; managers can edit others; setters cannot", async () => {
    await one(c1, "select public.set_availability($1,$2,'UTC',$3)", [org, c1, allWeek]);
    await expect(one(c2, "select public.set_availability($1,$2,'Mars/Base',$3)", [org, c2, allWeek])).rejects.toThrow(/timezone/);
    await expect(one(c2, "select public.set_availability($1,$2,'UTC',$3)", [org, c2, JSON.stringify([{ weekday: 1, start: "10:00", end: "09:00" }])])).rejects.toThrow(/end after/);
    await expect(one(c2, "select public.set_availability($1,$2,'UTC',$3)", [org, c2,
      JSON.stringify([{ weekday: 1, start: "09:00", end: "12:00" }, { weekday: 1, start: "11:00", end: "13:00" }])])).rejects.toThrow(/overlap/);
    await expect(one(c2, "select public.set_availability($1,$2,'UTC',$3)", [org, c1, allWeek])).rejects.toThrow(/permission/);
    await expect(one(setter, "select public.set_availability($1,$2,'UTC',$3)", [org, setter, allWeek])).rejects.toThrow(/permission/);
    await one(owner, "select public.set_availability($1,$2,'America/New_York',$3)", [org, c2, allWeek]);
    expect((await q(c1, "select * from availability_windows")).length).toBe(7);         // own only
    expect((await q(owner, "select * from availability_windows where organization_id=$1", [org])).length).toBe(14);
    expect(await q(outsider, "select * from rep_schedules")).toEqual([]);
  });
});

describe("calendars", () => {
  it("only managers create; members must be closers; slug unique", async () => {
    await expect(saveCal(c1, [c1])).rejects.toThrow(/permission/);
    await expect(saveCal(owner, [setter])).rejects.toThrow(/sales calls/);
    await expect(one(owner, "select public.save_calendar($1,null,$2,'X','Bad Slug',30,30,0,0,14,null,null,true,true,$3)", [org, offer, [c1]])).rejects.toThrow(/Link must/);
    await expect(saveCal(owner, [c1, c2])).rejects.toThrow(/access to this offer/);
    await pool.query("insert into offer_access (organization_id, offer_id, user_id) values ($1,$2,$3)", [org, offer, c2]);
    cal = (await saveCal(owner, [c1, c2])).id;
    await expect(saveCal(owner, [c1])).rejects.toThrow(/taken/);
    expect((await q(setter, "select * from calendars where id=$1", [cal])).length).toBe(1);
    expect(await q(outsider, "select * from calendars")).toEqual([]);
  });

  it("slots respect hours and existing calls; round-robin alternates closers", async () => {
    const slots = await q<{ starts_at: Date; closers: number }>(setter, "select * from public.calendar_slots($1,$2,$3)", [cal, from(), to()]);
    expect(slots.length).toBeGreaterThan(20);
    expect(slots[0].closers).toBe(2);
    const t = slots[0].starts_at;
    const ids: string[] = [];
    for (const n of ["A", "B"]) {
      const cid = (await one<{ id: string }>(setter, "select public.create_contact($1,$2,$3) id", [org, offer, `Lead ${n} ${s}`])).id;
      ids.push((await one<{ id: string }>(setter, "select public.book_from_calendar($1,$2,$3) id", [cal, cid, t])).id);
    }
    const appts = (await pool.query("select closer_id, setter_id, calendar_id, booked_via from appointments where id = any($1)", [ids])).rows;
    expect(new Set(appts.map((a) => a.closer_id))).toEqual(new Set([c1, c2]));     // both closers used
    expect(appts.every((a) => a.setter_id === setter && a.calendar_id === cal && a.booked_via === "calendar")).toBe(true);
    const after = await q<{ starts_at: Date }>(setter, "select * from public.calendar_slots($1,$2,$3)", [cal, from(), to()]);
    expect(after.find((x) => +x.starts_at === +t)).toBeUndefined();                  // both busy → slot gone
    const c3 = (await one<{ id: string }>(setter, "select public.create_contact($1,$2,'Lead C') id", [org, offer])).id;
    await expect(one(setter, "select public.book_from_calendar($1,$2,$3)", [cal, c3, t])).rejects.toThrow(/no longer available/);
    await expect(one(outsider, "select public.calendar_slots($1,$2,$3)", [cal, from(), to()])).rejects.toThrow(/not found/);
  });
});

describe("public booking link", () => {
  it("anon sees times only, books, gets a contact; duplicates and private links refused", async () => {
    const info = await one<{ j: Record<string, unknown> }>(null, "select public.public_calendar($1) j", [slug]);
    expect(info.j).toMatchObject({ name: "Discovery", organization: "Ca", duration_minutes: 30 });
    const slots = await q<{ t: Date }>(null, "select t from public.public_calendar_slots($1,$2,$3) t", [slug, from(), to()]);
    expect(slots.length).toBeGreaterThan(0);
    await expect(q(null, "select * from public._calendar_free_slots($1,$2,$3)", [cal, from(), to()])).rejects.toThrow(/permission denied/);
    await expect(q(null, "select * from calendars")).rejects.toThrow(/permission denied/);

    const email = `visitor-${s}@x.dev`;
    await expect(one(null, "select public.public_book($1,$2,'V','not-an-email')", [slug, slots[1].t])).rejects.toThrow(/valid email/);
    const r = await one<{ r: Record<string, unknown> }>(null, "select public.public_book($1,$2,'Visitor',$3,'+1 555 123 4567','hi','Europe/Madrid') r", [slug, slots[1].t, email]);
    expect(r.r).toMatchObject({ meeting_url: "https://meet.example.com/x", new_contact: true });
    expect(Object.keys(r.r)).not.toContain("closer_id");
    const c = (await pool.query("select * from contacts where organization_id=$1 and email=$2", [org, email])).rows[0];
    expect(c).toMatchObject({ full_name: "Visitor", phone: "+15551234567", timezone: "Europe/Madrid", created_by: null });
    const a = (await pool.query("select * from appointments where contact_id=$1", [c.id])).rows[0];
    expect(a).toMatchObject({ booked_via: "public_link", calendar_id: cal, status: "scheduled" });
    expect((await pool.query("select count(*)::int n from domain_events where aggregate_id=$1 and event_type='appointment.booked'", [a.id])).rows[0].n).toBe(1);
    expect((await pool.query("select source_system from contact_attributions where contact_id=$1", [c.id])).rows[0].source_system).toBe("booking_link");

    await expect(one(null, "select public.public_book($1,$2,'Visitor 2',$3)", [slug, slots[3].t, email])).rejects.toThrow(/already have/);
    await one(owner, "select public.save_calendar($1,$2,$3,'Discovery',$4,30,30,0,0,14,null,null,false,true,$5)", [org, cal, offer, slug, [c1, c2]]);
    expect((await one<{ j: unknown }>(null, "select public.public_calendar($1) j", [slug])).j).toBeNull();
    await expect(one(null, "select public.public_book($1,$2,'X',$3)", [slug, slots[4].t, `o-${s}@x.dev`])).rejects.toThrow(/not available/);
  });
});

describe("setter booking links", () => {
  it("setter gets a personal ref; booking through it credits the setter", async () => {
    await expect(one(c1, "select public.my_booking_ref($1) r", [org])).rejects.toThrow(/Only setters/);
    const { r: code } = await one<{ r: string }>(setter, "select public.my_booking_ref($1) r", [org]);
    expect(code).toMatch(/^[a-z0-9]{8}$/);
    expect((await one<{ r: string }>(setter, "select public.my_booking_ref($1) r", [org])).r).toBe(code);   // stable
    await one(owner, "select public.save_calendar($1,$2,$3,'Discovery',$4,30,30,0,0,14,null,null,true,true,$5)", [org, cal, offer, slug, [c1, c2]]);
    const slots = await q<{ t: Date }>(null, "select t from public.public_calendar_slots($1,$2,$3) t", [slug, from(), to()]);
    const st = slots[slots.length - 1].t;
    const { r } = await one<{ r: { setter_credited?: boolean } }>(null,
      "select public.public_book_ref($1,$2,'Ref Lead',$3,null,null,null,$4) r", [slug, st, `ref-${s}@t.dev`, code]);
    expect(r.setter_credited).toBe(true);
    const ap = (await pool.query("select a.setter_id, o.setter_id os, c.setter_id cs from appointments a join opportunities o on o.id=a.opportunity_id join contacts c on c.id=a.contact_id where a.starts_at=$1 and c.email=$2", [st, `ref-${s}@t.dev`])).rows[0];
    expect(ap).toEqual({ setter_id: setter, os: setter, cs: setter });
    // unknown ref still books, just without credit
    const st2 = slots[slots.length - 2].t;
    const { r: r2 } = await one<{ r: Record<string, unknown> }>(null, "select public.public_book_ref($1,$2,'No Ref',$3,null,null,null,'zzzzzzzz') r", [slug, st2, `noref-${s}@t.dev`]);
    expect(r2.setter_credited).toBeUndefined();
  });
});

