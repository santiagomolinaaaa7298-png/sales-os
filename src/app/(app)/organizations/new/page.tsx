import Link from "next/link";
import { redirect } from "next/navigation";
import { getAppContext } from "@/lib/auth/context";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/shell/page-header";
import { createOrganization } from "@/lib/orgs/actions";

export default async function NewOrganization() {
  const ctx = await getAppContext();
  if (!ctx.canCreateOrg) redirect("/overview?denied=org.create");
  return (
    <div className="max-w-xl space-y-6">
      <PageHeader title="Nueva organización"
        description="Un negocio independiente con sus propios contactos, pipelines, llamadas, ingresos, comisiones, reportes, integraciones y equipo. No se comparte nada con tus otras organizaciones." />
      <Card>
        <CardHeader><CardTitle>Datos de la organización</CardTitle>
          <p className="text-xs text-muted-foreground">Serás su Super Admin. Luego agrega a su equipo desde Gestión de equipo.</p></CardHeader>
        <CardContent>
          <ActionForm action={createOrganization} className="space-y-4">
            <div className="space-y-1.5"><Label htmlFor="name">Nombre de la organización</Label>
              <Input id="name" name="name" placeholder="Acme Acquisitions" required /></div>
            <div className="space-y-1.5"><Label htmlFor="slug">Slug de URL (opcional)</Label>
              <Input id="slug" name="slug" placeholder="acme" /></div>
            <div className="space-y-1.5"><Label htmlFor="offer">Primera oferta (opcional)</Label>
              <Input id="offer" name="offer" placeholder="Programa de Coaching Elite" /></div>
            <div className="flex items-center gap-3">
              <SubmitButton pendingText="Creando…">Crear y cambiar</SubmitButton>
              <Link href="/settings" className="text-sm text-muted-foreground hover:underline">Cancelar</Link>
            </div>
          </ActionForm>
        </CardContent>
      </Card>
    </div>
  );
}
