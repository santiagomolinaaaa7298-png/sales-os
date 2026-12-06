import Link from "next/link";
import { requirePermission } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { getActiveOffers, getMembers } from "@/lib/sales/data";
import { EMPTY, getOrgCurrency, type MetricRow } from "@/lib/analytics/data";
import { addReportComment, deleteReportComment, regenerateReport } from "@/lib/analytics/actions";
import { PageHeader } from "@/components/shell/page-header";
import { Card, CardContent, CardHeader, CardTitle, EmptyState } from "@/components/ui/card";
import { ActionForm } from "@/components/ui/action-form";
import { SubmitButton } from "@/components/ui/submit-button";
import { Kpis } from "@/components/analytics/kpis";
import { MetricsTable } from "@/components/analytics/metrics-table";

const TYPES = [
  { key: "daily", label: "Daily" }, { key: "weekly", label: "Weekly" },
  { key: "monthly", label: "Monthly" }, { key: "cycle", label: "Commercial cycle" },
] as const;
type Snap = {
  id: string; period_type: string; period_start: string; period_end: string; label: string; version: number; generated_at: string;
  data: { total: MetricRow | null; by_closer: MetricRow[]; by_setter: MetricRow[]; by_offer: MetricRow[]; by_source: MetricRow[] };
};
const norm = (r: MetricRow | null): MetricRow => (r ? (Object.fromEntries(Object.entries(r).map(([k, v]) => [k, k === "key" || v === null ? v : Number(v)])) as unknown as MetricRow) : EMPTY);

export default async function Reports({ searchParams }: { searchParams: Promise<{ type?: string; id?: string }> }) {
  const ctx = await requirePermission("reports.read");
  const sp = await searchParams;
  const type = TYPES.some((t) => t.key === sp.type) ? sp.type! : "weekly";
  const supabase = await createClient();
  // Automatic generation: the latest closed period of each type is frozen the first time anyone opens Reports after it closes.
  const ensured = await supabase.rpc("ensure_reports", { p_org: ctx.org.id });
  const { data: list } = await supabase.from("report_snapshots").select("id, label, period_start")
    .eq("organization_id", ctx.org.id).eq("period_type", type).order("period_start", { ascending: false }).limit(52);
  const selectedId = sp.id ?? list?.[0]?.id;
  const [{ data: snap }, { data: comments }, members, offers, currency] = await Promise.all([
    selectedId ? supabase.from("report_snapshots").select("*").eq("id", selectedId).eq("organization_id", ctx.org.id).maybeSingle() : Promise.resolve({ data: null }),
    selectedId ? supabase.from("report_comments").select("id, author_id, body, created_at").eq("report_id", selectedId).eq("organization_id", ctx.org.id).order("created_at") : Promise.resolve({ data: [] }),
    getMembers(ctx.org.id), getActiveOffers(ctx.org.id), getOrgCurrency(ctx.org.id),
  ]);
  const r = snap as Snap | null;
  const nameOf = (id: string) => (id === "none" ? "No setter" : members.find((m) => m.id === id)?.name ?? "Former member");
  const canComment = ctx.permissions.has("reports.comment");
  const fmt = (s: string) => new Date(s).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });

  return (
    <div className="space-y-6">
      <PageHeader title="Reports" description="Frozen snapshots of each closed period, generated automatically. Later corrections only change a report when it is regenerated." />
      {ensured.error && <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">Could not generate new reports: {ensured.error.message}</div>}
      <div className="flex flex-wrap gap-2">
        {TYPES.map((t) => (
          <Link key={t.key} href={`/reports?type=${t.key}`}
            className={`rounded-md border px-3 py-1.5 text-sm ${t.key === type ? "bg-foreground text-background" : "hover:bg-muted"}`}>{t.label}</Link>
        ))}
      </div>
      {!r ? <EmptyState title="No reports yet" description="Reports appear once a period closes." /> : (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <form method="get" className="flex items-end gap-2">
              <input type="hidden" name="type" value={type} />
              <label className="grid gap-1 text-xs text-muted-foreground">Period
                <select name="id" defaultValue={r.id} className="h-9 rounded-md border bg-background px-2 text-sm">
                  {(list ?? []).map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                </select>
              </label>
              <button className="h-9 rounded-md border px-3 text-sm font-medium hover:bg-muted">Open</button>
            </form>
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <span>Generated {fmt(r.generated_at)} · version {r.version}</span>
              {list?.[0]?.id === r.id && (
                <ActionForm action={regenerateReport}>
                  <input type="hidden" name="type" value={type} />
                  <SubmitButton variant="outline" size="sm" pendingText="Regenerating…">Regenerate</SubmitButton>
                </ActionForm>
              )}
            </div>
          </div>
          <h2 className="text-lg font-semibold">{r.label}</h2>
          <Kpis m={norm(r.data.total)} currency={currency} from={r.period_start} to={r.period_end} />
          <div className="grid gap-6 xl:grid-cols-2">
            <Card><CardHeader><CardTitle>Closers</CardTitle></CardHeader>
              <MetricsTable rows={r.data.by_closer.map(norm)} labelOf={nameOf} currency={currency} keyHeader="Closer" /></Card>
            <Card><CardHeader><CardTitle>Setters</CardTitle></CardHeader>
              <MetricsTable rows={r.data.by_setter.map(norm)} labelOf={nameOf} currency={currency} keyHeader="Setter" /></Card>
            <Card><CardHeader><CardTitle>Offers</CardTitle></CardHeader>
              <MetricsTable rows={r.data.by_offer.map(norm)} labelOf={(k) => offers.find((o) => o.id === k)?.name ?? "Archived offer"} currency={currency} keyHeader="Offer" /></Card>
            <Card><CardHeader><CardTitle>Lead sources</CardTitle></CardHeader>
              <MetricsTable rows={r.data.by_source.map(norm)} labelOf={(k) => k} currency={currency} keyHeader="Source" marketing /></Card>
          </div>
          <Card>
            <CardHeader><CardTitle>Manager comments</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              {(comments ?? []).length === 0 && <p className="text-sm text-muted-foreground">No comments yet.</p>}
              {(comments ?? []).map((c) => (
                <div key={c.id} className="rounded-md border p-3">
                  <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
                    <span>{nameOf(c.author_id)} · {fmt(c.created_at)}</span>
                    {c.author_id === ctx.user.id && (
                      <ActionForm action={deleteReportComment}><input type="hidden" name="id" value={c.id} />
                        <button className="text-destructive hover:underline">Delete</button></ActionForm>
                    )}
                  </div>
                  <p className="whitespace-pre-wrap text-sm">{c.body}</p>
                </div>
              ))}
              {canComment && (
                <ActionForm action={addReportComment} resetOnSuccess className="space-y-2">
                  <input type="hidden" name="report" value={r.id} />
                  <textarea name="body" required maxLength={4000} rows={3} placeholder="What should the team focus on?"
                    className="w-full rounded-md border bg-background px-3 py-2 text-sm" />
                  <SubmitButton size="sm" pendingText="Posting…">Post comment</SubmitButton>
                </ActionForm>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
