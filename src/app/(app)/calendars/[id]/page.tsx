import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getAppContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { getActiveOffers, getMembers } from "@/lib/sales/data";
import { saveCalendar } from "@/lib/calendars/actions";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label, Select } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/shell/page-header";
import { DeleteCalendar } from "./delete-calendar";

export default async function CalendarEditPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string }> }) {
  const { id } = await params;
  const { saved } = await searchParams;
  const ctx = await getAppContext();
  if (!ctx.permissions.has("calendars.manage")) redirect("/overview?denied=calendars");
  const isNew = id === "new";
  if (!isNew && !/^[0-9a-f-]{36}$/.test(id)) notFound();
  const supabase = await createClient();
  const [members, offers, { data: cal }, { data: cms }] = await Promise.all([
    getMembers(ctx.org.id), getActiveOffers(ctx.org.id),
    isNew ? Promise.resolve({ data: null }) : supabase.from("calendars").select("*").eq("id", id).eq("organization_id", ctx.org.id).maybeSingle(),
    isNew ? Promise.resolve({ data: [] }) : supabase.from("calendar_members").select("user_id").eq("calendar_id", id),
  ]);
  if (!isNew && !cal) notFound();
  const closers = members.filter((m) => m.canRunCalls);
  const chosen = new Set((cms ?? []).map((m) => m.user_id));
  const c = cal ?? { name: "", slug: "", offer_id: offers[0]?.id, duration_minutes: 45, slot_interval_minutes: 30, buffer_minutes: 10,
    min_notice_minutes: 240, max_days_ahead: 21, meeting_url: "", description: "", is_public: true, active: true };

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title={isNew ? "New calendar" : `Edit ${c.name}`} description="Closers in this calendar share its slots; each booking goes to whoever was assigned least recently among those free.">
        <Link href="/calendars" className="text-sm hover:underline">← Calendars</Link>
      </PageHeader>
      {saved && <div role="status" className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm">Calendar created.</div>}
      <Card>
        <CardContent className="pt-5">
          <ActionForm action={saveCalendar} className="grid gap-4 sm:grid-cols-2">
            <input type="hidden" name="id" value={isNew ? "" : id} />
            <div className="space-y-1"><Label htmlFor="name">Name</Label><Input id="name" name="name" required maxLength={80} defaultValue={c.name} placeholder="Discovery call" /></div>
            <div className="space-y-1"><Label htmlFor="offer">Offer</Label>
              <Select id="offer" name="offer" className="w-full" defaultValue={c.offer_id}>
                {offers.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></div>
            <div className="space-y-1 sm:col-span-2"><Label htmlFor="slug">Booking link</Label>
              <div className="flex items-center gap-1 text-sm"><span className="text-muted-foreground">/book/</span>
                <Input id="slug" name="slug" required pattern="[a-z0-9][a-z0-9\-]{2,59}" defaultValue={c.slug} placeholder="discovery-call" /></div></div>
            <div className="space-y-1"><Label htmlFor="duration">Call length (min)</Label><Input id="duration" name="duration" type="number" min={10} max={240} defaultValue={c.duration_minutes} /></div>
            <div className="space-y-1"><Label htmlFor="interval">Start times every (min)</Label><Input id="interval" name="interval" type="number" min={5} max={240} defaultValue={c.slot_interval_minutes} /></div>
            <div className="space-y-1"><Label htmlFor="buffer">Buffer between calls (min)</Label><Input id="buffer" name="buffer" type="number" min={0} max={120} defaultValue={c.buffer_minutes} /></div>
            <div className="space-y-1"><Label htmlFor="notice">Minimum notice (hours)</Label><Input id="notice" name="min_notice_hours" type="number" min={0} max={336} step="0.5" defaultValue={c.min_notice_minutes / 60} /></div>
            <div className="space-y-1"><Label htmlFor="max_days">Bookable up to (days ahead)</Label><Input id="max_days" name="max_days" type="number" min={1} max={90} defaultValue={c.max_days_ahead} /></div>
            <div className="space-y-1"><Label htmlFor="meeting_url">Meeting link (sent with the booking)</Label><Input id="meeting_url" name="meeting_url" type="url" defaultValue={c.meeting_url ?? ""} placeholder="https://zoom.us/j/…" /></div>
            <div className="space-y-1 sm:col-span-2"><Label htmlFor="description">Description shown on the booking page</Label><Input id="description" name="description" maxLength={1000} defaultValue={c.description ?? ""} /></div>
            <fieldset className="space-y-1 sm:col-span-2">
              <legend className="text-xs font-medium text-muted-foreground">Closers (round-robin)</legend>
              {closers.length === 0 ? <p className="text-sm text-muted-foreground">No members who run sales calls. Add closers in Team Management.</p>
                : <div className="grid gap-1 sm:grid-cols-2">{closers.map((m) => (
                  <label key={m.id} className="flex items-center gap-2 text-sm"><input type="checkbox" name="members" value={m.id} defaultChecked={chosen.has(m.id)} />{m.name}</label>
                ))}</div>}
              <p className="text-xs text-muted-foreground">Each closer needs access to the offer and weekly hours set in Calendars.</p>
            </fieldset>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="is_public" defaultChecked={c.is_public} />Public booking link (anyone with the link can book)</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={c.active} />Active</label>
            <div className="sm:col-span-2"><SubmitButton pendingText="Saving…">{isNew ? "Create calendar" : "Save changes"}</SubmitButton></div>
          </ActionForm>
        </CardContent>
      </Card>
      {!isNew && (
        <Card><CardHeader><CardTitle>Delete calendar</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm"><p className="text-muted-foreground">Booked calls stay; they just lose the link to this calendar.</p><DeleteCalendar id={id} /></CardContent></Card>
      )}
    </div>
  );
}
