import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, createAdmin, createUser, pool, uniq } from "./helpers";

let owner: string, closer: string, setter: string, org: string, offer: string, contact: string;
const s = uniq();
const q = <T = Record<string, unknown>>(uid: string | null, sql: string, params: unknown[] = []) =>
  asUser(uid, async (c) => (await c.query(sql, params)).rows as T[]);
const one = async <T = Record<string, unknown>>(uid: string | null, sql: string, params: unknown[] = []) => (await q<T>(uid, sql, params))[0];
const tick = async () => (await pool.query("select public.google_sync_tick() n")).rows[0].n as number;
const lastReq = async () => (await pool.query("select * from net.http_request_queue where url like 'https://%google%' order by id desc limit 1")).rows[0];
const respond = (id: number, status: number, body: unknown) =>
  pool.query("insert into net._http_response (id, status_code, content) values ($1,$2,$3)", [id, status, typeof body === "string" ? body : JSON.stringify(body)]);
const event = async (appt: string) => (await pool.query("select * from google_calendar_events where appointment_id=$1", [appt])).rows[0];
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const REDIRECT = "https://app.example.com/api/google/callback";
const book = async (hours: number) =>
  (await one<{ id: string }>(owner, "select public.book_appointment($1,$2,$3,30) id", [contact, closer, new Date(Date.now() + hours * 3600e3).toISOString()])).id;

beforeAll(async () => {
  owner = await createAdmin(`gc-owner-${s}@t.dev`);
  closer = await createUser(`gc-c-${s}@t.dev`);
  setter = await createUser(`gc-s-${s}@t.dev`);
  org = (await one<{ id: string }>(owner, "select public.create_organization($1,$2,$3) id", ["Gc", `gc-${s}`, "Offer"])).id;
  offer = (await pool.query("select id from offers where organization_id=$1", [org])).rows[0].id;
  await one(owner, "select public.add_member_by_email($1,$2,'closer')", [org, `gc-c-${s}@t.dev`]);
  await one(owner, "select public.add_member_by_email($1,$2,'setter')", [org, `gc-s-${s}@t.dev`]);
  contact = (await one<{ id: string }>(owner, "select public.create_contact($1,$2,'Lead G',$3) id", [org, offer, `lead-${s}@x.dev`])).id;
  await pool.query("delete from private.google_oauth_app");
});
afterAll(async () => { await pool.query("delete from private.google_oauth_app"); await pool.end(); });

describe("google calendar sync", () => {
  it("connect flow: not configured → state checks → code exchange → connected; secrets unreadable", async () => {
    await expect(one(closer, "select public.google_oauth_begin($1)", [REDIRECT])).rejects.toThrow(/not set up/);
    await pool.query("insert into private.google_oauth_app (client_id, client_secret, app_url) values ('cid','csecret','https://app.example.com')");
    await expect(one(setter, "select public.google_oauth_begin($1)", [REDIRECT])).rejects.toThrow(/run sales calls/);
    await expect(one(closer, "select public.google_oauth_begin($1)", ["https://evil.com/steal"])).rejects.toThrow(/Invalid redirect/);
    const { j } = await one<{ j: { client_id: string; state: string } }>(closer, "select public.google_oauth_begin($1) j", [REDIRECT]);
    expect(j.client_id).toBe("cid");
    await expect(one(owner, "select public.google_oauth_finish($1,'code')", [j.state])).rejects.toThrow(/expired/);   // someone else's state
    await one(closer, "select public.google_oauth_finish($1,'the-code')", [j.state]);
    await expect(one(closer, "select public.google_oauth_finish($1,'again')", [j.state])).rejects.toThrow(/expired/); // single use

    const appt = await book(24);                       // booked while connecting → queued
    expect(await event(appt)).toMatchObject({ status: "pending", action: "create" });

    await tick();
    const ex = await lastReq();
    expect(ex.url).toBe("https://oauth2.googleapis.com/token");
    expect(ex.body).toMatchObject({ grant_type: "authorization_code", code: "the-code", client_secret: "csecret", redirect_uri: REDIRECT });
    await respond(ex.id, 200, { access_token: "AT1", refresh_token: "RT1", expires_in: 3600, id_token: `h.${b64({ email: "closer@gmail.com" })}.sig` });
    await tick();
    expect((await one<{ j: Record<string, unknown> }>(closer, "select public.my_google_calendar() j")).j)
      .toMatchObject({ configured: true, status: "connected", email: "closer@gmail.com" });
    expect((await pool.query("select count(*)::int n from net._http_response where id=$1", [ex.id])).rows[0].n).toBe(0);  // token response wiped
    await expect(q(closer, "select * from private.google_accounts")).rejects.toThrow(/permission denied/);
    await expect(q(closer, "select * from private.google_oauth_app")).rejects.toThrow(/permission denied/);

    // event created at Google
    const ev = await lastReq();
    expect(ev.url).toBe("https://www.googleapis.com/calendar/v3/calendars/primary/events");
    expect(ev.headers.Authorization).toBe("Bearer AT1");
    expect(ev.body.summary).toBe("[Gc] Sales call: Lead G");
    expect(ev.body.description).toContain(`https://app.example.com/contacts/${contact}`);
    await respond(ev.id, 200, { id: "evt1", htmlLink: "https://calendar.google.com/x" });
    await tick();
    expect(await event(appt)).toMatchObject({ status: "synced", event_id: "evt1" });
    expect((await q(closer, "select appointment_id from google_calendar_events")).length).toBe(1);
    expect(await q(setter, "select * from google_calendar_events")).toEqual([]);

    // cancel → delete at Google
    await one(owner, "select public.cancel_appointment($1)", [appt]);
    await tick();
    const del = await lastReq();
    expect(del.url).toBe("https://www.googleapis.com/calendar/v3/calendars/primary/events/evt1");
    expect(del.body).toEqual({ method: "DELETE" });
    await respond(del.id, 204, "");
    await tick();
    expect(await event(appt)).toMatchObject({ status: "synced", action: "delete" });
  });

  it("expired token → refresh → retry; disconnect stops sync", async () => {
    const appt = await book(48);
    await tick();
    const ev = await lastReq();
    await respond(ev.id, 401, { error: { message: "Invalid Credentials" } });
    await tick();                                    // collects 401 → token cleared → refresh request
    const rf = await lastReq();
    expect(rf.body).toMatchObject({ grant_type: "refresh_token", refresh_token: "RT1" });
    await respond(rf.id, 200, { access_token: "AT2", expires_in: 3600 });
    await tick();
    const ev2 = await lastReq();
    expect(ev2.headers.Authorization).toBe("Bearer AT2");
    await respond(ev2.id, 200, { id: "evt2" });
    await tick();
    expect(await event(appt)).toMatchObject({ status: "synced", event_id: "evt2" });

    await one(closer, "select public.google_disconnect()");
    expect((await lastReq()).url).toBe("https://oauth2.googleapis.com/revoke");
    const later = await book(72);
    expect(await event(later)).toBeUndefined();
    expect((await one<{ j: Record<string, unknown> }>(closer, "select public.my_google_calendar() j")).j.status).toBeNull();
  });
});
