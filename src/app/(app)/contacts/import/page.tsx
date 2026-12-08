import Link from "next/link";
import { redirect } from "next/navigation";
import { getAppContext } from "@/lib/auth/context";
import { getActiveOffers } from "@/lib/sales/data";
import { IMPORT_COLUMNS } from "@/lib/csv";
import { Card, CardContent, CardHeader, CardTitle, EmptyState } from "@/components/ui/card";
import { PageHeader } from "@/components/shell/page-header";
import { ImportForm } from "./import-form";

export default async function ImportPage() {
  const ctx = await getAppContext();
  if (!ctx.permissions.has("contacts.import")) redirect("/contacts?denied=import");
  const offers = await getActiveOffers(ctx.org.id);
  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="Importar contactos" description="Sube un CSV. Cada fila crea un contacto y una oportunidad abierta en la primera etapa. Los duplicados (mismo email o teléfono) se omiten." />
      {offers.length === 0 ? <EmptyState title="No hay ofertas activas" description="Primero crea una oferta en Configuración." /> : (
        <Card><CardContent className="pt-5"><ImportForm offers={offers.map((o) => ({ id: o.id, name: o.name }))} /></CardContent></Card>
      )}
      <Card>
        <CardHeader><CardTitle>Columnas</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm text-muted-foreground">
          <p>La primera fila debe ser el encabezado. Solo <code className="text-foreground">full_name</code> es obligatorio (también se acepta: <code>name</code>, <code>nombre</code>). Las columnas desconocidas se ignoran.</p>
          <p className="flex flex-wrap gap-1">{IMPORT_COLUMNS.map((c) => <code key={c} className="rounded bg-muted px-1.5 py-0.5 text-foreground">{c}</code>)}</p>
          <p><code>tags</code> van separadas por comas dentro de la celda. <code>setter_email</code>/<code>closer_email</code> deben pertenecer a miembros activos del equipo. Máx. 2.000 filas / 2 MB por archivo. Delimitado por comas o punto y coma.</p>
          <p><Link href="/contacts" className="underline">Volver a contactos</Link></p>
        </CardContent>
      </Card>
    </div>
  );
}
