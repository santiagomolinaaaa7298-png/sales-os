import Link from "next/link";
import { redirect } from "next/navigation";
import { getAppContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { getActiveOffers } from "@/lib/sales/data";
import { EmptyState } from "@/components/ui/card";
import { Select } from "@/components/ui/input";
import { PageHeader } from "@/components/shell/page-header";
import { StageEditor } from "./stage-editor";

export default async function PipelineSettings({ searchParams }: { searchParams: Promise<{ offer?: string }> }) {
  const ctx = await getAppContext();
  if (!ctx.permissions.has("pipelines.manage")) redirect("/pipelines?denied=settings");
  const { offer: wanted } = await searchParams;
  const supabase = await createClient();
  const [offers, { data: pipes }] = await Promise.all([
    getActiveOffers(ctx.org.id),
    supabase.from("pipelines").select("id, offer_id, name").eq("organization_id", ctx.org.id).eq("is_default", true),
  ]);
  const usable = offers.filter((o) => (pipes ?? []).some((p) => p.offer_id === o.id));
  if (usable.length === 0) return <div><PageHeader title="Etapas del pipeline" /><EmptyState title="Aún no hay pipeline" /></div>;
  const offer = usable.find((o) => o.id === wanted) ?? usable[0];
  const pipe = (pipes ?? []).find((p) => p.offer_id === offer.id)!;
  const [{ data: stages }, { data: opps }] = await Promise.all([
    supabase.from("pipeline_stages").select("id, name, kind, position").eq("pipeline_id", pipe.id).order("position"),
    supabase.from("opportunities").select("stage_id").eq("pipeline_id", pipe.id).limit(10000),
  ]);
  const counts: Record<string, number> = {};
  for (const o of opps ?? []) counts[o.stage_id] = (counts[o.stage_id] ?? 0) + 1;

  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader title="Etapas del pipeline" description={`${offer.name}. Renombra, reordena y agrega etapas. Las etapas predeterminadas impulsan la automatización de reportes de llamada, así que puedes renombrarlas pero no eliminarlas.`}>
        <div className="flex items-center gap-2 text-sm">
          {usable.length > 1 && (
            <form className="flex gap-2"><Select name="offer" defaultValue={offer.id} aria-label="Oferta">{usable.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select>
              <button className="h-9 rounded-md border border-border px-3 hover:bg-muted">Ir</button></form>
          )}
          <Link href={`/pipelines?offer=${offer.id}`} className="h-9 rounded-md border border-border px-3 leading-9 hover:bg-muted">Volver al tablero</Link>
        </div>
      </PageHeader>
      <StageEditor pipelineId={pipe.id} stages={stages ?? []} counts={counts} />
    </div>
  );
}
