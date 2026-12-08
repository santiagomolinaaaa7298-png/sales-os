import Link from "next/link";
import { redirect } from "next/navigation";
import { getAppContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { getActiveOffers, getMembers } from "@/lib/sales/data";
import { EmptyState } from "@/components/ui/card";
import { Select } from "@/components/ui/input";
import { PageHeader } from "@/components/shell/page-header";
import { RealtimeRefresh } from "@/components/realtime-refresh";
import { Board, type Card as BoardCard } from "./board";

export default async function PipelinesPage({ searchParams }: { searchParams: Promise<{ offer?: string; closed?: string }> }) {
  const ctx = await getAppContext();
  if (!ctx.permissions.has("contacts.read_all") && !ctx.permissions.has("contacts.read_own")) redirect("/overview?denied=pipelines");
  const { offer: wanted, closed } = await searchParams;
  const offers = await getActiveOffers(ctx.org.id);
  const supabase = await createClient();
  const { data: pipes } = await supabase.from("pipelines").select("id, offer_id, name").eq("organization_id", ctx.org.id).eq("is_default", true);
  const usable = offers.filter((o) => (pipes ?? []).some((p) => p.offer_id === o.id));
  if (usable.length === 0) return (
    <div><PageHeader title="Pipelines" /><EmptyState title="Aún no hay pipeline" description="Los pipelines se crean automáticamente para cada oferta activa a la que tienes acceso." /></div>
  );
  const offer = usable.find((o) => o.id === wanted) ?? usable[0];
  const pipe = (pipes ?? []).find((p) => p.offer_id === offer.id)!;
  const showClosed = closed === "1";

  const [{ data: stages }, { data: opps, error }, members] = await Promise.all([
    supabase.from("pipeline_stages").select("id, name, kind, position").eq("pipeline_id", pipe.id).order("position"),
    (() => {
      let q = supabase.from("opportunities").select("id, contact_id, stage_id, value, status, version, closer_id, setter_id, updated_at")
        .eq("pipeline_id", pipe.id).order("updated_at", { ascending: false }).limit(1000);
      if (!showClosed) q = q.or(`status.eq.open,updated_at.gte.${new Date(Date.now() - 14 * 86400e3).toISOString()}`);
      return q;
    })(),
    getMembers(ctx.org.id),
  ]);
  if (error) throw new Error(error.message);
  const cids = [...new Set((opps ?? []).map((o) => o.contact_id))];
  const names = new Map<string, string>();
  for (let i = 0; i < cids.length; i += 200) {
    const { data } = await supabase.from("contacts").select("id, full_name").in("id", cids.slice(i, i + 200));
    for (const c of data ?? []) names.set(c.id, c.full_name);
  }
  const initials = (id: string | null) => { const n = members.find((m) => m.id === id)?.name; return n ? n.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase() : null; };
  const cards: BoardCard[] = (opps ?? []).map((o) => ({
    id: o.id, contactId: o.contact_id, name: names.get(o.contact_id) ?? "Contacto", stageId: o.stage_id,
    value: o.value == null ? null : Number(o.value), version: o.version, closer: initials(o.closer_id), setter: initials(o.setter_id),
  }));

  return (
    <div className="space-y-4">
      <RealtimeRefresh table="opportunities" orgId={ctx.org.id} />
      <PageHeader title="Pipeline" description={`${pipe.name} · ${offer.name}. Arrastra una tarjeta para cambiar su etapa. Los resultados de las llamadas mueven las oportunidades automáticamente.`}>
        <form className="flex items-center gap-2 text-sm">
          {usable.length > 1 && (
            <Select name="offer" defaultValue={offer.id} aria-label="Oferta">{usable.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select>
          )}
          <label className="flex items-center gap-1 text-muted-foreground"><input type="checkbox" name="closed" value="1" defaultChecked={showClosed} /> todas las cerradas</label>
          <button className="h-9 rounded-md border border-border px-3 hover:bg-muted">Aplicar</button>
          {ctx.permissions.has("pipelines.manage") && <Link href={`/pipelines/settings?offer=${offer.id}`} className="h-9 rounded-md border border-border px-3 leading-9 hover:bg-muted">Editar etapas</Link>}
        </form>
      </PageHeader>
      {cards.length === 0 && <p className="text-sm text-muted-foreground">Aún no hay oportunidades — <Link href="/contacts" className="underline">agrega un contacto</Link>.</p>}
      <Board stages={stages ?? []} cards={cards} currency={offer.currency} canMove={ctx.permissions.has("contacts.write")} />
    </div>
  );
}
