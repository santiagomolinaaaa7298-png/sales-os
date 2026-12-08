import { getAppContext } from "@/lib/auth/context";
import { getActiveOffers } from "@/lib/sales/data";
import { getLeaderboard, getOrgCurrency, parsePeriod, type LeaderRow } from "@/lib/analytics/data";
import { money, pct } from "@/lib/analytics/format";
import { PageHeader } from "@/components/shell/page-header";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Filters } from "@/components/analytics/filters";
import { RealtimeRefresh } from "@/components/realtime-refresh";

function Board({ title, rows, me, cols }: { title: string; rows: LeaderRow[]; me: string; cols: { h: string; v: (r: LeaderRow) => string | number }[] }) {
  return (
    <Card>
      <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      {rows.length === 0 ? <p className="px-5 pb-5 text-sm text-muted-foreground">Sin actividad en este periodo.</p> : (
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left text-xs text-muted-foreground">
            <th className="w-10 px-4 py-2 font-medium">#</th><th className="px-2 py-2 font-medium">Nombre</th>
            {cols.map((c) => <th key={c.h} className="px-3 py-2 text-right font-medium">{c.h}</th>)}
          </tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr key={r.user_id} className={`border-b last:border-0 ${r.user_id === me ? "bg-primary/5" : ""}`}>
              <td className="px-4 py-2 tabular-nums text-muted-foreground">{i + 1}</td>
              <td className="px-2 py-2 font-medium">{r.name}{r.user_id === me && <span className="ml-1 text-xs text-muted-foreground">(tú)</span>}</td>
              {cols.map((c) => <td key={c.h} className="px-3 py-2 text-right tabular-nums">{c.v(r)}</td>)}
            </tr>))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

export default async function Leaderboards({ searchParams }: { searchParams: Promise<{ period?: string; offer?: string }> }) {
  const ctx = await getAppContext();
  const sp = await searchParams;
  const period = parsePeriod(sp.period);
  const offer = sp.offer || null;
  const [offers, currency, closers, setters] = await Promise.all([
    getActiveOffers(ctx.org.id), getOrgCurrency(ctx.org.id),
    getLeaderboard(ctx.org.id, period, "closer", offer), getLeaderboard(ctx.org.id, period, "setter", offer),
  ]);
  const settersByShows = [...setters].sort((a, b) => b.shows - a.shows || b.won - a.won);
  return (
    <div className="space-y-6">
      <RealtimeRefresh table="appointments" orgId={ctx.org.id} />
      <PageHeader title="Rankings" description="Se actualiza en vivo a medida que se reportan llamadas. Ordenado por cash reportado y luego por oportunidades ganadas." />
      <Filters period={period} offer={offer ?? undefined} offers={offers} />
      <div className="grid gap-6 xl:grid-cols-2">
        <Board title="Closers" rows={closers} me={ctx.user.id} cols={[
          { h: "Cash", v: (r) => money(r.cash_reported, currency) }, { h: "Ganadas", v: (r) => r.won },
          { h: "Shows", v: (r) => r.shows }, { h: "Close rate", v: (r) => pct(r.close_rate) }]} />
        <Board title="Setters" rows={settersByShows} me={ctx.user.id} cols={[
          { h: "Agendadas", v: (r) => r.booked }, { h: "Shows", v: (r) => r.shows },
          { h: "Show rate", v: (r) => pct(r.show_rate) }, { h: "Ganadas", v: (r) => r.won }]} />
      </div>
    </div>
  );
}
