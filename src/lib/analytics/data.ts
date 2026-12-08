import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

export const PERIODS = [
  { key: "today", label: "Hoy" },
  { key: "7d", label: "Últimos 7 días" },
  { key: "30d", label: "Últimos 30 días" },
  { key: "cycle", label: "Este ciclo" },
  { key: "prev_cycle", label: "Ciclo anterior" },
] as const;
export type PeriodKey = (typeof PERIODS)[number]["key"];
export const GROUPS = ["closer", "setter", "offer", "source", "day"] as const;
export type GroupKey = (typeof GROUPS)[number] | "none";

export interface MetricRow {
  key: string; leads: number; booked: number; shows: number; no_shows: number; cancelled: number; qualified: number;
  offers_made: number; won: number; lost: number; follow_ups: number; contracted: number; cash_reported: number;
  show_rate: number | null; qualification_rate: number | null; close_rate: number | null; qualified_close_rate: number | null;
  aov: number | null; cash_per_show: number | null; cash_per_booked: number | null;
}
export interface LeaderRow { user_id: string; name: string; booked: number; shows: number; won: number; contracted: number; cash_reported: number; show_rate: number | null; close_rate: number | null }

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const toRow = (r: Record<string, unknown>): MetricRow => {
  const o = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, k === "key" ? v : num(v)]));
  return o as unknown as MetricRow;
};

export const parsePeriod = (p: string | undefined): PeriodKey => (PERIODS.some((x) => x.key === p) ? (p as PeriodKey) : "cycle");

/** Period bounds computed in Postgres in the org's timezone and commercial cycle. */
export const getBounds = cache(async (orgId: string, period: PeriodKey) => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("period_bounds", { p_org: orgId, p_period: period }).single();
  if (error || !data) throw new Error(`Failed to compute period: ${error?.message}`);
  const d = data as { starts_at: string; ends_at: string };
  return { from: d.starts_at, to: d.ends_at };
});

export async function getMetrics(orgId: string, period: PeriodKey, opts: { offer?: string | null; group?: GroupKey; user?: string | null } = {}) {
  const { from, to } = await getBounds(orgId, period);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("sales_metrics", {
    p_org: orgId, p_from: from, p_to: to, p_offer: opts.offer || null, p_group: opts.group ?? "none", p_user: opts.user ?? null,
  });
  if (error) throw new Error(`Failed to load metrics: ${error.message}`);
  return { from, to, rows: ((data ?? []) as Record<string, unknown>[]).map(toRow) };
}

export async function getLeaderboard(orgId: string, period: PeriodKey, role: "closer" | "setter", offer?: string | null) {
  const { from, to } = await getBounds(orgId, period);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("leaderboard", { p_org: orgId, p_from: from, p_to: to, p_role: role, p_offer: offer || null });
  if (error) throw new Error(`Failed to load leaderboard: ${error.message}`);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    ...r, booked: Number(r.booked), shows: Number(r.shows), won: Number(r.won), contracted: Number(r.contracted),
    cash_reported: Number(r.cash_reported), show_rate: num(r.show_rate), close_rate: num(r.close_rate),
  })) as LeaderRow[];
}

export const getOrgCurrency = cache(async (orgId: string) => {
  const supabase = await createClient();
  const { data } = await supabase.from("organizations").select("default_currency").eq("id", orgId).maybeSingle();
  return (data?.default_currency as string | undefined) ?? "USD";
});

export const EMPTY: MetricRow = {
  key: "all", leads: 0, booked: 0, shows: 0, no_shows: 0, cancelled: 0, qualified: 0, offers_made: 0, won: 0, lost: 0,
  follow_ups: 0, contracted: 0, cash_reported: 0, show_rate: null, qualification_rate: null, close_rate: null,
  qualified_close_rate: null, aov: null, cash_per_show: null, cash_per_booked: null,
};
