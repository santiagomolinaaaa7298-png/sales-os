import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { asUser, createAdmin, createUser, pool, uniq } from "./helpers";

let owner: string, closer: string, outsider: string, org: string, offer: string;
const s = uniq();
const q = <T = Record<string, unknown>>(uid: string, sql: string, params: unknown[] = []) =>
  asUser(uid, async (c) => (await c.query(sql, params)).rows as T[]);
const one = async <T = Record<string, unknown>>(uid: string, sql: string, params: unknown[] = []) => (await q<T>(uid, sql, params))[0];
const dispatch = async () => (await pool.query("select public.dispatch_deliveries() n")).rows[0].n as number;
const deliveries = async (integration: string) =>
  (await pool.query("select * from deliveries where integration_id=$1 order by created_at", [integration])).rows;
const respond = (requestId: number, status: number) =>
  pool.query("insert into net._http_response (id, status_code, content) values ($1,$2,'x')", [requestId, status]);

beforeAll(async () => {
  owner = await createAdmin(`in-owner-${s}@t.dev`);
  closer = await createUser(`in-closer-${s}@t.dev`);
  outsider = await createUser(`in-out-${s}@t.dev`);
  org = (await one<{ id: string }>(owner, "select public.create_organization($1,$2,$3) id", ["In", `in-${s}`, "Offer"])).id;
  offer = (await pool.query("select id from offers where organization_id=$1", [org])).rows[0].id;
  await one(owner, "select public.add_member_by_email($1,$2,'closer')", [org, `in-closer-${s}@t.dev`]);
});
afterAll(() => pool.end());

describe("integrations", () => {
  it("validates URLs, hides secrets, requires permission", async () => {
    await expect(one(owner, "select public.create_integration($1,'slack','S','https://evil.com/x')", [org])).rejects.toThrow(/hooks.slack.com/);
    await expect(one(owner, "select public.create_integration($1,'webhook','W','http://x.com/a')", [org])).rejects.toThrow(/https/);
    await expect(one(owner, "select public.create_integration($1,'webhook','W','https://192.168.1.4/a')", [org])).rejects.toThrow(/Private/);
    await expect(one(closer, "select public.create_integration($1,'webhook','W','https://example.com/a')", [org])).rejects.toThrow(/permission/);
    const { r } = await one<{ r: { id: string; signing_secret: string } }>(owner, "select public.create_integration($1,'webhook','Hook','https://example.com/hook') r", [org]);
    expect(r.signing_secret).toMatch(/^[0-9a-f]{48}$/);
    const [row] = await q<{ url_hint: string }>(owner, "select * from integrations where id=$1", [r.id]);
    expect(row.url_hint).toBe("example.com …hook");
    expect(Object.keys(row)).not.toContain("url");
    await expect(q(owner, "select * from private.integration_secrets")).rejects.toThrow(/permission denied/);
    expect(await q(closer, "select * from integrations")).toEqual([]);
    expect(await q(outsider, "select * from integrations")).toEqual([]);
  });
});

describe("automation rules → deliveries", () => {
  it("fans out matching events, signs webhooks, retries then succeeds", async () => {
    const { r } = await one<{ r: { id: string; signing_secret: string } }>(owner, "select public.create_integration($1,'webhook','H2','https://example.com/h2') r", [org]);
    await expect(one(owner, "select public.save_automation_rule($1,null,'x','nope',$2)", [org, r.id])).rejects.toThrow(/Unknown event/);
    await expect(one(closer, "select public.save_automation_rule($1,null,'x','contact.created',$2)", [org, r.id])).rejects.toThrow(/permission/);
    await one(owner, "select public.save_automation_rule($1,null,'New leads','contact.created',$2)", [org, r.id]);
    await one(owner, "select public.save_automation_rule($1,null,'Wins only','call_outcome.reported',$2,$3)", [org, r.id, { outcome: "won" }]);

    await one(owner, "select public.create_contact($1,$2,'Lead A')", [org, offer]);
    await pool.query("select public.emit_event($1,'call_outcome.reported','call_outcome',null,$2,$3)", [org, { outcome: "lost" }, `t-${s}-1`]);
    let d = await deliveries(r.id);
    expect(d.length).toBe(1);                       // lost call filtered out by condition

    expect(await dispatch()).toBeGreaterThanOrEqual(1);
    d = await deliveries(r.id);
    expect(d[0]).toMatchObject({ status: "sending", attempts: 1 });
    const req = (await pool.query("select * from net.http_request_queue where id=$1", [d[0].request_id])).rows[0];
    expect(req.url).toBe("https://example.com/h2");
    expect(req.body).toMatchObject({ type: "contact.created", organization_id: org });
    const ts = req.headers["X-SalesOS-Timestamp"];
    const pgText = (await pool.query("select body::text t from net.http_request_queue where id=$1", [req.id])).rows[0].t;
    expect(req.headers["X-SalesOS-Signature"]).toBe("sha256=" + createHmac("sha256", r.signing_secret).update(`${ts}.${pgText}`).digest("hex"));

    await respond(d[0].request_id, 500);
    await dispatch();
    d = await deliveries(r.id);
    expect(d[0]).toMatchObject({ status: "pending", response_status: 500 });
    await pool.query("update deliveries set next_attempt_at = now() where id=$1", [d[0].id]);
    await dispatch();
    d = await deliveries(r.id);
    expect(d[0]).toMatchObject({ status: "sending", attempts: 2 });
    await respond(d[0].request_id, 200);
    await dispatch();
    expect((await deliveries(r.id))[0]).toMatchObject({ status: "sent", response_status: 200 });
  });

  it("slack/discord get chat text; test message; disabled integrations get nothing; failed → retry", async () => {
    const { r } = await one<{ r: { id: string } }>(owner, "select public.create_integration($1,'slack','Sales channel','https://hooks.slack.com/services/T/B/x') r", [org]);
    await one(owner, "select public.test_integration($1)", [r.id]);
    await dispatch();
    const [d] = await deliveries(r.id);
    const req = (await pool.query("select * from net.http_request_queue where id=$1", [d.request_id])).rows[0];
    expect(req.body.text).toMatch(/^\[In\] Test message/);

    await one(owner, "select public.save_automation_rule($1,null,'Leads','contact.created',$2)", [org, r.id]);
    await one(owner, "select public.set_integration_status($1,'disabled')", [r.id]);
    await one(owner, "select public.create_contact($1,$2,'Lead B')", [org, offer]);
    expect((await deliveries(r.id)).length).toBe(1);

    await pool.query("update deliveries set status='failed' where id=$1", [d.id]);
    await expect(one(closer, "select public.retry_delivery($1)", [d.id])).rejects.toThrow(/permission/);
    await one(owner, "select public.retry_delivery($1)", [d.id]);
    expect((await deliveries(r.id))[0]).toMatchObject({ status: "pending", attempts: 0 });
  });
});
