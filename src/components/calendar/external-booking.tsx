import { ActionForm } from "@/components/ui/action-form";
import { SubmitButton } from "@/components/ui/submit-button";
import { deleteExternalBookingLink, saveExternalBookingLink } from "@/lib/calendars/actions";

type Link = { id: string; name: string; url: string };

/** Adds the setter's ref (utm_content=set-<code>) so the GHL webhook can credit the set. */
export function withRef(url: string, ref: string | null) {
  try {
    const u = new URL(url);
    u.searchParams.set("utm_source", "salesos");
    if (ref) { u.searchParams.set("utm_medium", "setter"); u.searchParams.set("utm_content", `set-${ref}`); }
    return u.toString();
  } catch { return url; }
}

export function ExternalBooking({ links, myRef, manage }: { links: Link[]; myRef: string | null; manage: boolean }) {
  return (
    <div className="space-y-3 text-sm">
      {links.length === 0 && <p className="text-muted-foreground">{manage ? "Pega el link de tu calendario de GHL (leadconnector) para que los setters agenden desde aquí." : "Tu admin todavía no ha agregado el link de agenda de GHL."}</p>}
      {links.map((l) => (
        <div key={l.id} className="flex flex-wrap items-center gap-3">
          <a href={withRef(l.url, myRef)} target="_blank" rel="noreferrer"
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">Agendar cita · {l.name}</a>
          {myRef && <span className="text-xs text-muted-foreground">Las citas agendadas desde este botón cuentan como tus sets.</span>}
          {manage && (
            <ActionForm action={deleteExternalBookingLink} className="ml-auto">
              <input type="hidden" name="id" value={l.id} />
              <SubmitButton variant="ghost" size="sm" className="text-destructive">Eliminar</SubmitButton>
            </ActionForm>
          )}
        </div>
      ))}
      {manage && (
        <ActionForm action={saveExternalBookingLink} resetOnSuccess className="flex flex-wrap items-end gap-2 border-t border-border pt-3">
          <input name="name" placeholder="Nombre (ej. Llamada de venta)" maxLength={80} className="h-9 w-56 rounded-md border border-border bg-background px-2" />
          <input name="url" required placeholder="https://api.leadconnectorhq.com/widget/booking/..." className="h-9 min-w-72 flex-1 rounded-md border border-border bg-background px-2" />
          <SubmitButton>Agregar link</SubmitButton>
        </ActionForm>
      )}
    </div>
  );
}
