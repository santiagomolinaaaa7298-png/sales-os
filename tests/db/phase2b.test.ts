import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, createAdmin, createUser, pool, uniq } from "./helpers";

let owner: string, setter: string, closer: string;
let org: string, offer: string, pipeline: string;
const s = uniq();
const one = async <T = Record<string, unknown>>(uid: string, sql: string, params: unknown[] = []) =>
  asUser(uid, async (c) => (await c.query(sql, params)).rows[0] as T);
const stages = async () =>
  (await pool.query("select id, name, kind, position from pipeline_stages where pipeline_id=$1 order by position", [pipeline])).rows as
    { id: string; name: string; kind: string; position: number }[];

beforeAll(async () => {
  owner = await createAdmin(`p2b-owner-${s}@t.dev`);
  setter = await createUser(`p2b-setter-${s}@t.dev`);
  closer = await createUser(`p2b-closer-${s}@t.dev`);
  org = (await one<{ id: string }>(owner, "select public.create_organization($1,$2,$3) id", ["P2b", `p2b-${s}`, "Offer"])).id;
  offer = (await pool.query("select id from offers where organization_id=$1", [org])).rows[0].id;
  pipeline = (await pool.query("select id from pipelines where offer_id=$1", [offer])).rows[0].id;
  await asUser(owner, async (c) => {
    await c.query("select public.add_member_by_email($1,$2,'setter')", [org, `p2b-setter-${s}@t.dev`]);
    await c.query("select public.add_member_by_email($1,$2,'closer')", [org, `p2b-closer-${s}@t.dev`]);
    for (const u of [setter, closer]) await c.query("insert into offer_access (organization_id, offer_id, user_id) values ($1,$2,$3)", [org, offer, u]);
  });
});
afterAll(() => pool.end());

describe("pipeline editor", () => {
  it("adds, renames and reorders stages; setters cannot", async () => {
    const before = await stages();
    const { id } = await one<{ id: string }>(owner, "select public.add_stage($1,$2,$3) id", [pipeline, "Proposal sent", before[2].id]);
    let st = await stages();
    expect(st.length).toBe(11);
    expect(st[3]).toMatchObject({ id, kind: "custom", position: 4 });
    await one(owner, "select public.rename_stage($1,$2)", [id, "Proposal"]);
    const ids = (await stages()).map((x) => x.id).reverse();
    await one(owner, "select public.reorder_stages($1,$2)", [pipeline, ids]);
    st = await stages();
    expect(st.map((x) => x.id)).toEqual(ids);
    expect(st.find((x) => x.id === id)?.name).toBe("Proposal");
    await expect(one(setter, "select public.rename_stage($1,'x')", [id])).rejects.toThrow(/permission/);
    await expect(one(owner, "select public.reorder_stages($1,$2)", [pipeline, ids.slice(1)])).rejects.toThrow(/out of date/);
  });

  it("deletes only custom stages, moving their deals", async () => {
    const st = await stages();
    const custom = st.find((x) => x.kind === "custom")!;
    const contacted = st.find((x) => x.kind === "contacted")!;
    const c = (await one<{ id: string }>(owner, "select public.create_contact($1,$2,'Mover') id", [org, offer])).id;
    const opp = (await pool.query("select id, version from opportunities where contact_id=$1", [c])).rows[0];
    await one(owner, "select public.move_opportunity($1,$2,$3)", [opp.id, custom.id, opp.version]);
    await expect(one(owner, "select public.delete_stage($1,null)", [custom.id])).rejects.toThrow(/Choose another stage/);
    await expect(one(owner, "select public.delete_stage($1,$2)", [contacted.id, custom.id])).rejects.toThrow(/Built-in/);
    expect((await one<{ n: number }>(owner, "select public.delete_stage($1,$2) n", [custom.id, contacted.id])).n).toBe(1);
    expect((await pool.query("select stage_id from opportunities where id=$1", [opp.id])).rows[0].stage_id).toBe(contacted.id);
    const after = await stages();
    expect(after.length).toBe(10);
    expect(after.map((x) => x.position)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });
});

describe("CSV import", () => {
  it("imports, dedupes, reports row errors, maps team emails", async () => {
    const rows = [
      { full_name: "Ana", email: `ana.${s}@x.com`, tags: "vip, ig", setter_email: `P2B-SETTER-${s}@t.dev`, closer_email: `p2b-closer-${s}@t.dev`, utm_source: "ig" },
      { full_name: "Ana dup", email: `ANA.${s}@x.com` },
      { full_name: "Bad", email: "not-an-email" },
      { full_name: "", email: `blank.${s}@x.com` },
      { full_name: "Ghost", closer_email: "nobody@x.com" },
      { full_name: "Phone only", phone: "+1 (555) 010-2000" },
    ];
    const { r } = await one<{ r: Record<string, unknown> }>(owner, "select public.import_contacts($1,$2,$3) r", [org, offer, JSON.stringify(rows)]);
    expect(r).toMatchObject({ total: 6, created: 2, duplicates: 1, failed: 3 });
    expect((r.errors as { row: number }[]).map((e) => e.row)).toEqual([3, 4, 5]);
    const ana = (await pool.query("select * from contacts where email=$1", [`ana.${s}@x.com`])).rows[0];
    expect(ana).toMatchObject({ setter_id: setter, closer_id: closer, tags: ["vip", "ig"] });
    expect((await pool.query("select count(*)::int n from opportunities where contact_id=$1", [ana.id])).rows[0].n).toBe(1);
    expect((await pool.query("select utm_source from contact_attributions where contact_id=$1", [ana.id])).rows[0]?.utm_source).toBe("ig");
  });

  it("requires contacts.import and rejects oversize batches", async () => {
    await expect(one(setter, "select public.import_contacts($1,$2,'[]')", [org, offer])).rejects.toThrow(/permission/);
    const big = JSON.stringify(Array.from({ length: 2001 }, (_, i) => ({ full_name: `n${i}` })));
    await expect(one(owner, "select public.import_contacts($1,$2,$3)", [org, offer, big])).rejects.toThrow(/2,000/);
  });
});
