import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { createOrganization } from "@/lib/orgs/actions";

export default async function Onboarding() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  // Invited people land in their organization, never on "create one".
  const { data: accepted } = await supabase.rpc("accept_my_invitations");
  const { count } = await supabase.from("organization_memberships").select("id", { count: "exact", head: true })
    .eq("user_id", user.id).eq("status", "active");
  if (accepted || count) redirect("/overview");
  const { data: canCreate } = await supabase.rpc("can_create_organization");
  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-md space-y-6">
        <div className="rounded-lg border border-border p-4 text-sm">
          <p className="font-medium">Esperando una invitación</p>
          <p className="mt-1 text-muted-foreground">
            Iniciaste sesión como <span className="text-foreground">{user.email}</span> y aún no perteneces a ninguna organización.
            Pídele a tu manager que invite exactamente este correo desde Gestión de equipo y luego recarga esta página.
          </p>
        </div>
        {canCreate && (<>
        <div className="space-y-1">
          <h1 className="text-xl font-semibold">O crea una nueva organización</h1>
          <p className="text-sm text-muted-foreground">
            Serás su Super Admin. Si alguien de tu equipo ya usa Sales OS, pídele que te agregue.
          </p>
        </div>
        <ActionForm action={createOrganization} className="space-y-4">
          <div className="space-y-1.5"><Label htmlFor="name">Nombre de la organización</Label>
            <Input id="name" name="name" placeholder="Acme Acquisitions" required /></div>
          <div className="space-y-1.5"><Label htmlFor="slug">Slug de URL (opcional)</Label>
            <Input id="slug" name="slug" placeholder="acme" /></div>
          <div className="space-y-1.5"><Label htmlFor="offer">Primera oferta (opcional)</Label>
            <Input id="offer" name="offer" placeholder="Elite Coaching Program" /></div>
          <SubmitButton className="w-full" pendingText="Creando…">Crear organización</SubmitButton>
        </ActionForm>
        </>)}
      </div>
    </div>
  );
}
