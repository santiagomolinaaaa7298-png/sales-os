import Link from "next/link";
import { requirePermission } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { integrationCommand, leadSourceCommand } from "@/lib/integrations/actions";
import { getActiveOffers } from "@/lib/sales/data";
import { LeadSourceForm } from "./lead-source-form";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ActionForm } from "@/components/ui/action-form";
import { LocalTime } from "@/components/ui/datetime";
import { CreateIntegrationForm } from "./create-form";

type Integration = { id: string; kind: string; name: string; url_hint: string; status: string; created_at: string };
type LeadSource = { id: string; name: string; kind: string; offer_id: string; token_hint: string; status: string; received_count: number; last_received_at: string | null };
type Inbound = { id: number; source_id: string; result: string; contact_id: string | null; summary: string | null; error: string | null; received_at: string; appointment_note: string | null };
type Delivery = { id: string; integration_id: string; event_type: string; status: string; attempts: number; response_status: number | null; last_error: string | null; created_at: string };
const KIND: Record<string, string> = { slack: "Slack", discord: "Discord", webhook: "Webhook" };
const btn = "text-xs hover:underline";

function Cmd({ id, op, label, danger }: { id: string; op: string; label: string; danger?: boolean }) {
  return (
    <ActionForm action={integrationCommand}>
      <input type="hidden" name="id" value={id} /><input type="hidden" name="op" value={op} />
      <button className={`${btn} ${danger ? "text-destructive" : ""}`}>{label}</button>
    </ActionForm>
  );
}

export default async function Integrations() {
  const ctx = await requirePermission("integrations.manage");
  const supabase = await createClient();
  const [{ data: ints }, { data: dels }, { data: srcs }, { data: inb }, offers] = await Promise.all([
    supabase.from("integrations").select("id, kind, name, url_hint, status, created_at").eq("organization_id", ctx.org.id).order("created_at"),
    supabase.from("deliveries").select("id, integration_id, event_type, status, attempts, response_status, last_error, created_at")
      .eq("organization_id", ctx.org.id).order("created_at", { ascending: false }).limit(50),
    supabase.from("lead_sources").select("id, name, kind, offer_id, token_hint, status, received_count, last_received_at").eq("organization_id", ctx.org.id).order("created_at"),
    supabase.from("inbound_leads").select("id, source_id, result, contact_id, summary, error, received_at, appointment_note").eq("organization_id", ctx.org.id).order("received_at", { ascending: false }).limit(30),
    getActiveOffers(ctx.org.id),
  ]);
  const sources = (srcs ?? []) as LeadSource[];
  const inbound = (inb ?? []) as Inbound[];
  const list = (ints ?? []) as Integration[];
  const deliveries = (dels ?? []) as Delivery[];

  return (
    <div className="space-y-6">
      <PageHeader title="Integraciones" description="Las fuentes de leads traen leads; los destinos reciben eventos de automatización. Los mensajes se envían desde la base de datos en aproximadamente un minuto, con hasta 5 reintentos." />
      <Card>
        <CardHeader><CardTitle>Fuentes de leads (entrantes)</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">Cada lead nuevo que envía tu otro sistema se convierte en un contacto + una oportunidad abierta en la primera etapa. Los contactos existentes (mismo id de GHL, email o teléfono) se actualizan en lugar de duplicarse.</p>
          {offers.length === 0 ? <p className="text-sm text-muted-foreground">Primero crea una oferta activa en Configuración.</p>
            : <LeadSourceForm offers={offers.map((o) => ({ id: o.id, name: o.name }))} />}
          {sources.length > 0 && (
            <div className="divide-y">
              {sources.map((src) => (
                <div key={src.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span><span className="font-medium">{src.name}</span> <span className="text-muted-foreground">· {src.kind === "ghl" ? "GoHighLevel" : "Webhook"} · {offers.find((o) => o.id === src.offer_id)?.name ?? "oferta"} · URL {src.token_hint} · {src.received_count} recibidos{src.last_received_at ? " · último " : ""}</span>{src.last_received_at && <LocalTime iso={src.last_received_at} mode="relative" />}</span>
                  <span className="flex items-center gap-3">
                    <Badge>{src.status === "active" ? "Activa" : "Desactivada"}</Badge>
                    <ActionForm action={leadSourceCommand}><input type="hidden" name="id" value={src.id} /><input type="hidden" name="op" value={src.status === "active" ? "disable" : "enable"} /><button className={btn}>{src.status === "active" ? "Desactivar" : "Activar"}</button></ActionForm>
                    <ActionForm action={leadSourceCommand}><input type="hidden" name="id" value={src.id} /><input type="hidden" name="op" value="delete" /><button className={`${btn} text-destructive`}>Eliminar</button></ActionForm>
                  </span>
                </div>
              ))}
            </div>
          )}
          {inbound.length > 0 && (
            <div className="space-y-1">
              <p className="text-xs font-medium text-muted-foreground">Recibidos recientemente</p>
              <div className="divide-y">
                {inbound.map((l) => (
                  <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-sm">
                    <span>{l.contact_id ? <Link href={`/contacts/${l.contact_id}`} className="hover:underline">{l.summary ?? "Lead"}</Link> : (l.summary ?? "Lead")}
                      <span className="text-muted-foreground"> · {sources.find((x) => x.id === l.source_id)?.name ?? "eliminada"} · <LocalTime iso={l.received_at} mode="relative" /></span></span>
                    <span className={`text-xs ${l.result === "rejected" ? "text-destructive" : l.result === "created" ? "text-emerald-600" : "text-muted-foreground"}`}>{({ created: "creado", updated: "actualizado", rejected: "rechazado", duplicate: "duplicado" } as Record<string, string>)[l.result] ?? l.result}{l.error ? ` · ${l.error}` : ""}{l.appointment_note ? ` · ${l.appointment_note}` : ""}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Agregar un destino</CardTitle></CardHeader>
        <CardContent><CreateIntegrationForm /></CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Conectadas</CardTitle></CardHeader>
        <CardContent>
          {list.length === 0 ? <p className="text-sm text-muted-foreground">Aún no hay nada conectado.</p> : (
            <div className="divide-y">
              {list.map((i) => (
                <div key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span><span className="font-medium">{i.name}</span> <span className="text-muted-foreground">· {KIND[i.kind]} · {i.url_hint}</span></span>
                  <span className="flex items-center gap-3">
                    <Badge>{i.status === "active" ? "Activa" : "Desactivada"}</Badge>
                    {i.status === "active" && <Cmd id={i.id} op="test" label="Enviar prueba" />}
                    <Cmd id={i.id} op={i.status === "active" ? "disable" : "enable"} label={i.status === "active" ? "Desactivar" : "Activar"} />
                    <Cmd id={i.id} op="delete" label="Eliminar" danger />
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Envíos recientes</CardTitle></CardHeader>
        <CardContent>
          {deliveries.length === 0 ? <p className="text-sm text-muted-foreground">Aún no hay envíos.</p> : (
            <div className="divide-y">
              {deliveries.map((d) => (
                <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span>
                    <span className="font-mono text-xs">{d.event_type}</span>
                    <span className="text-muted-foreground"> → {list.find((i) => i.id === d.integration_id)?.name ?? "eliminada"} · <LocalTime iso={d.created_at} mode="relative" /></span>
                  </span>
                  <span className="flex items-center gap-3 text-xs">
                    <span className={d.status === "failed" ? "text-destructive" : d.status === "sent" ? "text-emerald-600" : "text-muted-foreground"}>
                      {({ pending: "pendiente", sent: "enviado", failed: "fallido" } as Record<string, string>)[d.status] ?? d.status}{d.response_status ? ` · HTTP ${d.response_status}` : ""}{d.attempts > 1 ? ` · ${d.attempts} intentos` : ""}
                    </span>
                    {d.last_error && <span className="max-w-60 truncate text-muted-foreground" title={d.last_error}>{d.last_error}</span>}
                    {d.status === "failed" && <Cmd id={d.id} op="retry" label="Reintentar" />}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
