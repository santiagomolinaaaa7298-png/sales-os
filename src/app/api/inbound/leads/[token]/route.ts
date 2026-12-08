import { NextResponse, type NextRequest } from "next/server";
import { createClient as createSb } from "@supabase/supabase-js";
import { publicEnv } from "@/lib/env";

/** Inbound lead webhook (GoHighLevel workflow "Webhook" action, Zapier, forms).
 *  Anonymous on purpose: the URL token is the credential; the DB checks it (hash) in `ingest_lead`. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const log = (status: number, note: string) => console.log(`[inbound-lead] …${token.slice(-4)} ${status} ${note}`);
  if (!/^[0-9a-f]{48}$/.test(token)) { log(404, "malformed token"); return NextResponse.json({ ok: false, error: "Unknown lead source" }, { status: 404 }); }
  const raw = await req.text();
  if (raw.length > 64_000) return NextResponse.json({ ok: false, error: "Payload too large" }, { status: 413 });
  let payload: unknown = {};
  try {
    payload = (req.headers.get("content-type") ?? "").includes("application/x-www-form-urlencoded")
      ? Object.fromEntries(new URLSearchParams(raw)) : raw ? JSON.parse(raw) : {};
  } catch { log(400, "body not JSON"); return NextResponse.json({ ok: false, error: "Body must be JSON" }, { status: 400 }); }

  const env = publicEnv();
  const sb = createSb(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await sb.rpc("ingest_lead", { p_token: token, p_payload: payload });
  if (error) {
    const status = error.code === "42501" ? 404 : error.message.startsWith("Rate limit") ? 429 : 400;
    log(status, error.message);
    return NextResponse.json({ ok: false, error: status === 404 ? "Unknown or disabled lead source" : error.message }, { status });
  }
  const r = data as { ok: boolean; result?: string; error?: string; appointment?: string };
  const keys = (o: unknown) => (o && typeof o === "object" ? Object.keys(o as object).slice(0, 25).join(",") : "");
  const pl = payload as Record<string, unknown>;
  log(r.ok ? 200 : 422, r.ok ? `${r.result}${r.appointment ? ` · ${r.appointment}` : ""} keys=${keys(pl)} calendar=${keys(pl.calendar)} user=${keys(pl.user)}` : `${r.error} keys=${Object.keys(payload as object).slice(0, 25).join(",")}`);
  return NextResponse.json(r, { status: r.ok ? 200 : 422 });
}
