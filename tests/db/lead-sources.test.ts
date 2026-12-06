import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, createAdmin, createUser, pool, uniq } from "./helpers";

let owner: string, closer: string, org: string, offer: string, token: string, sourceId: string;
const s = uniq();
const one = async <T = Record<string, unknown>>(uid: string | null, sql: string, params: unknown[] = []) =>
  asUser(uid, async (c) => (await c.query(sql, params)).rows[0] as T);
const ingest = async (payload: unknown, tok = token) =>
  (await one<{ r: { ok: boolean; result?: string; contact_id?: string; error?: string } }>(null, "select public.ingest_lead($1,$2) r", [tok, payload])).r;

beforeAll(async () => {
  owner = await createAdmin(`ls-owner-${s}@t.dev`);
  closer = await createUser(`ls-closer-${s}@t.dev`);
  org = (await one<{ id: string }>(owner, "select public.create_organization($1,$2,$3) id", ["LS", `ls-${s}`, "Offer"])).id;
  offer = (await pool.query("select id from offers where organization_id=$1", [org])).rows[0].id;
  await one(owner, "select public.add_member_by_email($1,$2,'closer')", [org, `ls-closer-${s}@t.dev`]);
});
afterAll(() => pool.end());

describe("lead sources (GHL inbound)", () => {
  it("only integration managers create sources; token stored hashed", async () => {
    await expect(one(closer, "select public.create_lead_source($1,$2,'GHL')", [org, offer])).rejects.toThrow(/permission/);
    const { r } = await one<{ r: { id: string; token: string } }>(owner, "select public.create_lead_source($1,$2,'GHL main') r", [org, offer]);
    token = r.token; sourceId = r.id;
    expect(token).toMatch(/^[0-9a-f]{48}$/);
    const row = await one<{ token_hint: string }>(owner, "select * from lead_sources where id=$1", [sourceId]);
    expect(row.token_hint).toBe("…" + token.slice(-4));
    await expect(one(owner, "select * from private.lead_source_tokens")).rejects.toThrow(/permission denied/);
    expect(await one(closer, "select * from lead_sources")).toBeUndefined();
  });

  it("creates a contact + deal + attribution from a GHL payload, then dedupes", async () => {
    await expect(ingest({ email: "a@b.co" }, "wrong")).rejects.toThrow(/Unknown or disabled/);
    const r = await ingest({
      contact_id: "ghl-1", first_name: "Ana", last_name: "Ruiz", email: "Ana@Example.com", phone: "+57 300 123 4567",
      tags: "webinar, hot", contact_source: "facebook", attributionSource: { utmSource: "fb", campaign: "dic" },
    });
    expect(r).toMatchObject({ ok: true, result: "created" });
    const c = (await pool.query("select * from contacts where id=$1", [r.contact_id])).rows[0];
    expect(c).toMatchObject({ full_name: "Ana Ruiz", email: "ana@example.com", phone: "+573001234567", offer_id: offer });
    expect(c.tags.sort()).toEqual(["ghl", "hot", "webinar"]);
    const opp = (await pool.query("select count(*)::int n from opportunities where contact_id=$1", [r.contact_id])).rows[0];
    expect(opp.n).toBe(1);
    const att = (await pool.query("select * from contact_attributions where contact_id=$1", [r.contact_id])).rows[0];
    expect(att).toMatchObject({ channel: "facebook", utm_source: "fb", utm_campaign: "dic", source_system: "ghl" });

    // same GHL id with new tag → update, no new deal
    const r2 = await ingest({ contact_id: "ghl-1", email: "other@x.co", tags: ["agendó"] });
    expect(r2).toMatchObject({ result: "updated", contact_id: r.contact_id });
    // same phone, no id → matched
    const r3 = await ingest({ contact: { name: "Ana R", phone: "+573001234567" } });
    expect(r3.contact_id).toBe(r.contact_id);
    const n = (await pool.query("select count(*)::int n from opportunities where contact_id=$1", [r.contact_id])).rows[0].n;
    expect(n).toBe(1);
    expect((await pool.query("select tags from contacts where id=$1", [r.contact_id])).rows[0].tags).toContain("agendó");

    const bad = await ingest({ first_name: "Nobody" });
    expect(bad).toMatchObject({ ok: false });
    const log = await asUser(owner, async (cl) => (await cl.query("select result from inbound_leads where source_id=$1 order by id", [sourceId])).rows);
    expect(log.map((l) => l.result)).toEqual(["created", "updated", "updated", "rejected"]);
  });

  it("disabled sources refuse leads", async () => {
    await one(owner, "select public.set_lead_source_status($1,'disabled')", [sourceId]);
    await expect(ingest({ email: "z@z.co" })).rejects.toThrow(/disabled/);
    await one(owner, "select public.delete_lead_source($1)", [sourceId]);
  });
});
