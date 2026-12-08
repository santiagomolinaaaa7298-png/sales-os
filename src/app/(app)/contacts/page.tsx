import Link from "next/link";
import { getAppContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { getActiveOffers, getMembers, nameOf } from "@/lib/sales/data";
import { createContact } from "@/lib/sales/actions";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label, Select } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState } from "@/components/ui/card";
import { PageHeader } from "@/components/shell/page-header";
import { LocalTime } from "@/components/ui/datetime";
import { redirect } from "next/navigation";

const PAGE = 50;

export default async function ContactsPage({ searchParams }: { searchParams: Promise<{ q?: string; offer?: string; page?: string }> }) {
  const ctx = await getAppContext();
  if (!ctx.permissions.has("contacts.read_all") && !ctx.permissions.has("contacts.read_own")) redirect("/overview?denied=contacts");
  const { q = "", offer = "", page = "0" } = await searchParams;
  const pg = Math.max(0, Number(page) || 0);
  const supabase = await createClient();
  const [offers, members] = await Promise.all([getActiveOffers(ctx.org.id), getMembers(ctx.org.id)]);

  let query = supabase.from("contacts").select("id, full_name, email, phone, offer_id, setter_id, closer_id, tags, created_at", { count: "exact" })
    .eq("organization_id", ctx.org.id).is("archived_at", null).order("created_at", { ascending: false }).range(pg * PAGE, pg * PAGE + PAGE - 1);
  const term = q.trim().replace(/[%,()]/g, " ").slice(0, 80);
  if (term) query = query.or(`full_name.ilike.%${term}%,email.ilike.%${term}%,phone.ilike.%${term}%`);
  if (offer) query = query.eq("offer_id", offer);
  const { data: contacts, count, error } = await query;
  if (error) throw new Error(error.message);

  const ids = (contacts ?? []).map((c) => c.id);
  const { data: opps } = ids.length
    ? await supabase.from("opportunities").select("contact_id, stage_id, status, created_at").in("contact_id", ids).order("created_at", { ascending: false })
    : { data: [] };
  const stageIds = [...new Set((opps ?? []).map((o) => o.stage_id))];
  const { data: stages } = stageIds.length ? await supabase.from("pipeline_stages").select("id, name, kind").in("id", stageIds) : { data: [] };
  const stageOf = new Map<string, { name: string; kind: string }>();
  for (const o of opps ?? []) if (!stageOf.has(o.contact_id)) {
    const s = (stages ?? []).find((x) => x.id === o.stage_id);
    if (s) stageOf.set(o.contact_id, s);
  }
  const offerName = new Map(offers.map((o) => [o.id, o.name]));
  const canWrite = ctx.permissions.has("contacts.write");

  return (
    <div className="space-y-6">
      <PageHeader title="Contactos" description={`${count ?? 0} contactos visibles para ti`}>
        <div className="flex gap-2 text-sm">
          {ctx.permissions.has("contacts.import") && <Link href="/contacts/import" className="h-9 rounded-md border border-border px-3 leading-9 hover:bg-muted">Importar CSV</Link>}
          {ctx.permissions.has("contacts.export") && <a href={`/contacts/export${offer ? `?offer=${offer}` : ""}`} className="h-9 rounded-md border border-border px-3 leading-9 hover:bg-muted">Exportar CSV</a>}
        </div>
      </PageHeader>
      {canWrite && (offers.length === 0 ? (
        <EmptyState title="No hay ofertas activas" description="Crea una oferta en Configuración (o pide acceso) antes de agregar contactos." />
      ) : (
        <Card>
          <details>
            <summary className="cursor-pointer select-none p-5 text-sm font-semibold">+ Nuevo contacto</summary>
            <CardContent>
              <ActionForm action={createContact} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1"><Label htmlFor="full_name">Nombre completo *</Label><Input id="full_name" name="full_name" required maxLength={160} /></div>
                <div className="space-y-1"><Label htmlFor="email">Email</Label><Input id="email" name="email" type="email" /></div>
                <div className="space-y-1"><Label htmlFor="phone">Teléfono</Label><Input id="phone" name="phone" placeholder="+34600000000" /></div>
                <div className="space-y-1"><Label htmlFor="offer">Oferta *</Label>
                  <Select id="offer" name="offer" className="w-full" defaultValue={offers[0]?.id}>{offers.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></div>
                <div className="space-y-1"><Label htmlFor="setter">Setter</Label>
                  <Select id="setter" name="setter" className="w-full" defaultValue=""><option value="">— automático —</option>
                    {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select></div>
                <div className="space-y-1"><Label htmlFor="closer">Closer</Label>
                  <Select id="closer" name="closer" className="w-full" defaultValue=""><option value="">— ninguno —</option>
                    {members.filter((m) => m.canRunCalls).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select></div>
                <div className="space-y-1"><Label htmlFor="channel">Canal</Label><Input id="channel" name="channel" placeholder="instagram, anuncios, referido…" /></div>
                <div className="space-y-1"><Label htmlFor="tags">Etiquetas</Label><Input id="tags" name="tags" placeholder="vip, webinar" /></div>
                <div className="space-y-1"><Label htmlFor="utm_source">utm_source</Label><Input id="utm_source" name="utm_source" /></div>
                <div className="space-y-1"><Label htmlFor="utm_medium">utm_medium</Label><Input id="utm_medium" name="utm_medium" /></div>
                <div className="space-y-1"><Label htmlFor="utm_campaign">utm_campaign</Label><Input id="utm_campaign" name="utm_campaign" /></div>
                <div className="flex items-end"><SubmitButton pendingText="Creando…">Crear contacto</SubmitButton></div>
              </ActionForm>
            </CardContent>
          </details>
        </Card>
      ))}

      <form className="flex flex-wrap gap-2" role="search">
        <Input name="q" defaultValue={q} placeholder="Busca por nombre, email o teléfono" className="max-w-xs" aria-label="Buscar contactos" />
        {offers.length > 1 && (
          <Select name="offer" defaultValue={offer} aria-label="Oferta"><option value="">Todas las ofertas</option>
            {offers.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select>
        )}
        <button className="h-9 rounded-md border border-border px-3 text-sm hover:bg-muted">Buscar</button>
      </form>

      {(contacts ?? []).length === 0 ? (
        <EmptyState title={q ? "Ningún contacto coincide" : "Aún no hay contactos"} description={q ? "Prueba con otra búsqueda." : "Crea tu primer contacto arriba."} />
      ) : (
        <Card>
          <CardHeader className="sr-only"><CardTitle>Contactos</CardTitle></CardHeader>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border text-left text-xs text-muted-foreground">
                <tr><th className="px-5 py-2 font-medium">Nombre</th><th className="px-3 py-2 font-medium">Etapa</th><th className="px-3 py-2 font-medium">Oferta</th>
                  <th className="px-3 py-2 font-medium">Setter</th><th className="px-3 py-2 font-medium">Closer</th><th className="px-3 py-2 font-medium">Creado</th></tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(contacts ?? []).map((c) => (
                  <tr key={c.id} className="hover:bg-muted/50">
                    <td className="px-5 py-2.5"><Link href={`/contacts/${c.id}`} className="font-medium hover:underline">{c.full_name}</Link>
                      <div className="text-xs text-muted-foreground">{c.email ?? c.phone ?? ""}</div></td>
                    <td className="px-3 py-2.5">{stageOf.get(c.id) ? <Badge>{stageOf.get(c.id)!.name}</Badge> : "—"}</td>
                    <td className="px-3 py-2.5 text-muted-foreground">{offerName.get(c.offer_id) ?? "—"}</td>
                    <td className="px-3 py-2.5 text-muted-foreground">{nameOf(members, c.setter_id)}</td>
                    <td className="px-3 py-2.5 text-muted-foreground">{nameOf(members, c.closer_id)}</td>
                    <td className="px-3 py-2.5 text-muted-foreground"><LocalTime iso={c.created_at} mode="date" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {(count ?? 0) > PAGE && (
            <div className="flex justify-between border-t border-border px-5 py-3 text-sm">
              {pg > 0 ? <Link href={`?${new URLSearchParams({ q, offer, page: String(pg - 1) })}`} className="hover:underline">← Anterior</Link> : <span />}
              {(pg + 1) * PAGE < (count ?? 0) && <Link href={`?${new URLSearchParams({ q, offer, page: String(pg + 1) })}`} className="hover:underline">Siguiente →</Link>}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
