import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAppContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { getActiveOffers, getMembers, nameOf } from "@/lib/sales/data";
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState } from "@/components/ui/card";
import { PageHeader } from "@/components/shell/page-header";
import { AvailabilityEditor, type Range } from "@/components/calendar/availability-editor";
import { CopyLink } from "@/components/calendar/copy-link";
import { WeekBoard, type BoardAppt } from "@/components/calendar/week-board";

const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const hhmm = (t: string) => t.slice(0, 5);

export default async function CalendarsPage({ searchParams }: { searchParams: Promise<{ rep?: string; week?: string }> }) {
  const ctx = await getAppContext();
  const manage = ctx.permissions.has("calendars.manage");
  const runsCalls = ctx.permissions.has("call_outcomes.report");
  if (!manage && !runsCalls && !ctx.permissions.has("appointments.book")) redirect("/overview?denied=calendars");
  const { rep, week: weekParam } = await searchParams;
  const supabase = await createClient();
  const [members, offers, { data: cals }, { data: cms }, { data: schedules }, { data: wins }] = await Promise.all([
    getMembers(ctx.org.id), getActiveOffers(ctx.org.id),
    supabase.from("calendars").select("*").eq("organization_id", ctx.org.id).order("name"),
    supabase.from("calendar_members").select("calendar_id, user_id").eq("organization_id", ctx.org.id),
    supabase.from("rep_schedules").select("user_id, timezone").eq("organization_id", ctx.org.id),
    supabase.from("availability_windows").select("user_id, weekday, start_time, end_time").eq("organization_id", ctx.org.id).order("start_time"),
  ]);
  const isSetter = ctx.org.role === "setter" || ctx.org.role === "sdr";
  const myRef = isSetter ? ((await supabase.rpc("my_booking_ref", { p_org: ctx.org.id })).data as string | null) : null;
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host")}`;
  const offerName = new Map(offers.map((o) => [o.id, o.name]));
  const tzOf = new Map((schedules ?? []).map((s) => [s.user_id, s.timezone as string]));
  const rangesOf = (uid: string): Range[] => (wins ?? []).filter((w) => w.user_id === uid)
    .map((w) => ({ weekday: w.weekday, start: hhmm(w.start_time), end: hhmm(w.end_time) }));
  const summary = (uid: string) => {
    const rs = rangesOf(uid);
    if (!rs.length) return null;
    return [1, 2, 3, 4, 5, 6, 0].filter((d) => rs.some((r) => r.weekday === d))
      .map((d) => `${DAY[d]} ${rs.filter((r) => r.weekday === d).map((r) => `${r.start}–${r.end}`).join(", ")}`).join(" · ");
  };
  const closers = members.filter((m) => m.canRunCalls);

  // Booked-calls board: fetch a padded window around the week; the client trims to its local week.
  const week = weekParam && /^\d{4}-\d{2}-\d{2}$/.test(weekParam) && !isNaN(Date.parse(weekParam)) ? weekParam : new Date().toISOString().slice(0, 10);
  const anchor = new Date(`${week}T00:00:00Z`).getTime();
  const seeAll = ctx.permissions.has("appointments.read_all");
  let q = supabase.from("appointments").select("id, contact_id, closer_id, setter_id, starts_at, ends_at, status, meeting_url")
    .eq("organization_id", ctx.org.id).gte("starts_at", new Date(anchor - 8 * 86400e3).toISOString())
    .lt("starts_at", new Date(anchor + 9 * 86400e3).toISOString()).order("starts_at").limit(1000);
  if (!seeAll) q = q.or(`closer_id.eq.${ctx.user.id},setter_id.eq.${ctx.user.id}`);
  const { data: rawAppts } = await q;
  const ids = (rawAppts ?? []).map((a) => a.id);
  const cids = [...new Set((rawAppts ?? []).map((a) => a.contact_id))];
  const [{ data: outs }, { data: cts }] = await Promise.all([
    ids.length ? supabase.from("call_outcomes").select("appointment_id, attendance").in("appointment_id", ids) : Promise.resolve({ data: [] as { appointment_id: string; attendance: string }[] }),
    cids.length ? supabase.from("contacts").select("id, full_name").in("id", cids) : Promise.resolve({ data: [] as { id: string; full_name: string }[] }),
  ]);
  const att = new Map((outs ?? []).map((o) => [o.appointment_id, o.attendance as string]));
  const cn = new Map((cts ?? []).map((c) => [c.id, c.full_name as string]));
  const boardAppts: BoardAppt[] = (rawAppts ?? []).map((a) => ({ ...a, contact: cn.get(a.contact_id) ?? "Contact",
    setter: a.setter_id ? nameOf(members, a.setter_id) : null, attendance: att.get(a.id) ?? null }));
  const boardIds = new Set(boardAppts.map((a) => a.closer_id));
  const boardClosers = members.filter((m) => m.canRunCalls || boardIds.has(m.id))
    .filter((m) => seeAll || boardIds.has(m.id)).map((m) => ({ id: m.id, name: m.name }));
  const editing = manage && rep && closers.some((m) => m.id === rep) ? rep : null;

  return (
    <div className="space-y-6">
      <PageHeader title="Calendars" description="Weekly availability per rep, round-robin calendars and public booking links. Free times are computed from availability minus booked calls.">
        {manage && <Link href="/calendars/new" className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">New calendar</Link>}
      </PageHeader>

      <Card>
        <CardHeader><CardTitle>Booked calls</CardTitle>
          <p className="text-xs text-muted-foreground">{seeAll ? "Every closer's calls, one colour each. Click a closer to hide or show them." : "Calls where you are the closer or the setter."}</p></CardHeader>
        <CardContent><WeekBoard week={week} appts={boardAppts} closers={boardClosers} /></CardContent>
      </Card>

      {(runsCalls || editing) && (
        <Card>
          <CardHeader>
            <CardTitle>{editing ? `Availability — ${nameOf(members, editing)}` : "My availability"}</CardTitle>
            <p className="text-xs text-muted-foreground">Calendars only offer times inside these hours, skipping calls already booked.
              {editing && <> <Link href="/calendars" className="underline">Back to mine</Link></>}</p>
          </CardHeader>
          <CardContent>
            {(() => { const uid = editing ?? ctx.user.id;
              return <AvailabilityEditor key={uid} userId={uid} initialTz={tzOf.get(uid) ?? null} initial={rangesOf(uid)} />; })()}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle>Calendars ({(cals ?? []).length})</CardTitle></CardHeader>
        <CardContent className="divide-y divide-border p-0">
          {(cals ?? []).length === 0 ? (
            <div className="px-5 pb-5"><EmptyState title="No calendars yet"
              description={manage ? "Create one to pool closers, share a booking link and let setters book into free slots." : "A manager hasn't created a calendar for your offers yet."} /></div>
          ) : (cals ?? []).map((c) => {
            const ms = (cms ?? []).filter((m) => m.calendar_id === c.id).map((m) => m.user_id);
            const url = `${origin}/book/${c.slug}${myRef ? `?ref=${myRef}` : ""}`;
            return (
              <div key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-sm">
                <div className="min-w-56 flex-1">
                  <div className="flex items-center gap-2 font-medium">{c.name}
                    {!c.active && <Badge>Inactive</Badge>}{c.is_public && c.active && <Badge>Public link</Badge>}</div>
                  <div className="text-xs text-muted-foreground">
                    {offerName.get(c.offer_id) ?? "Offer"} · {c.duration_minutes} min · {ms.length} closer{ms.length === 1 ? "" : "s"}: {ms.map((u) => nameOf(members, u)).join(", ")}
                  </div>
                  {c.is_public && c.active && myRef && <div className="text-xs text-muted-foreground">Your personal link — calls booked through it count as your sets:</div>}
                  {c.is_public && c.active && <a href={url} target="_blank" rel="noreferrer" className="break-all text-xs text-primary hover:underline">{url}</a>}
                </div>
                {c.is_public && c.active && <CopyLink url={url} />}
                {manage && <Link href={`/calendars/${c.id}`} className="text-xs font-medium hover:underline">Edit</Link>}
              </div>
            );
          })}
        </CardContent>
      </Card>

      {manage && (
        <Card>
          <CardHeader><CardTitle>Team availability</CardTitle>
            <p className="text-xs text-muted-foreground">Reps without hours never get offered on a calendar.</p></CardHeader>
          <CardContent className="divide-y divide-border p-0">
            {closers.length === 0 ? <p className="px-5 pb-5 text-sm text-muted-foreground">No members who run sales calls yet.</p>
              : closers.map((m) => {
                const s = summary(m.id);
                return (
                  <div key={m.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-sm">
                    <div className="min-w-56 flex-1">
                      <div className="font-medium">{m.name}</div>
                      <div className="text-xs text-muted-foreground">{s ? `${s} (${tzOf.get(m.id)})` : <span className="text-amber-600">No hours set</span>}</div>
                    </div>
                    <Link href={`/calendars?rep=${m.id}`} className="text-xs font-medium hover:underline">Edit hours</Link>
                  </div>
                );
              })}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
