"use server";
import { z } from "zod";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getAppContext } from "@/lib/auth/context";
import { dbFail, fail, zodFail, type ActionResult } from "@/lib/actions";

// Every write is one RPC; the database re-checks permissions (calendars.manage,
// appointments.book, offer access) and computes availability. Nothing is computed here.

const uuid = z.string().uuid();
const iso = z.string().datetime({ offset: true });
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Usa horarios HH:MM");
const windows = z.array(z.object({ weekday: z.number().int().min(0).max(6), start: time, end: time })).max(70);

export type SlotsResult = { ok: true; slots: string[] } | { ok: false; error: string };

export async function saveAvailability(userId: string, timezone: string, ranges: unknown): Promise<ActionResult> {
  const ctx = await getAppContext();
  const w = windows.safeParse(ranges);
  if (!uuid.safeParse(userId).success || !w.success || !timezone || timezone.length > 64) return fail("Disponibilidad inválida");
  if (w.data.some((r) => r.end <= r.start)) return fail("Cada rango debe terminar después de su inicio");
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_availability", { p_org: ctx.org.id, p_user: userId, p_timezone: timezone, p_windows: w.data });
  if (error) return dbFail(error);
  revalidatePath("/calendars");
  return { ok: true, message: "Disponibilidad guardada" };
}

const intIn = (min: number, max: number) => z.coerce.number().int().min(min).max(max);

export async function saveCalendar(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const ctx = await getAppContext();
  const p = z.object({
    id: z.preprocess((v) => (v ? v : null), uuid.nullable()),
    offer: z.string().uuid("Elige una oferta"),
    name: z.string().trim().min(1, "El nombre es obligatorio").max(80),
    slug: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{2,59}$/, "El link debe tener de 3 a 60 letras minúsculas, números o guiones"),
    duration: intIn(10, 240), interval: intIn(5, 240), buffer: intIn(0, 120),
    min_notice_hours: z.coerce.number().min(0).max(336), max_days: intIn(1, 90),
    meeting_url: z.preprocess((v) => (typeof v === "string" && v.trim() ? v.trim() : null),
      z.string().max(500).url().startsWith("https://", "El link de la reunión debe empezar con https://").nullable()),
    description: z.preprocess((v) => (typeof v === "string" && v.trim() ? v.trim() : null), z.string().max(1000).nullable()),
  }).safeParse(Object.fromEntries(fd));
  if (!p.success) return zodFail(p.error);
  const members = fd.getAll("members").map(String).filter((m) => uuid.safeParse(m).success);
  if (!members.length) return fail("Agrega al menos un closer");
  const d = p.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("save_calendar", {
    p_org: ctx.org.id, p_id: d.id, p_offer: d.offer, p_name: d.name, p_slug: d.slug, p_duration: d.duration,
    p_interval: d.interval, p_buffer: d.buffer, p_min_notice: Math.round(d.min_notice_hours * 60), p_max_days: d.max_days,
    p_meeting_url: d.meeting_url, p_description: d.description,
    p_public: fd.get("is_public") === "on", p_active: fd.get("active") === "on", p_members: members,
  });
  if (error) return dbFail(error);
  revalidatePath("/calendars");
  if (!d.id) redirect(`/calendars/${data}?saved=1`);
  return { ok: true, message: "Calendario guardado" };
}

export async function deleteCalendar(id: string): Promise<ActionResult> {
  if (!uuid.safeParse(id).success) return fail("Solicitud inválida");
  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_calendar", { p_id: id });
  if (error) return dbFail(error);
  revalidatePath("/calendars");
  redirect("/calendars");
}

export async function calendarSlots(calendarId: string, from: string, to: string): Promise<SlotsResult> {
  if (!uuid.safeParse(calendarId).success || !iso.safeParse(from).success || !iso.safeParse(to).success) return fail("Solicitud inválida") as SlotsResult;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("calendar_slots", { p_cal: calendarId, p_from: from, p_to: to });
  if (error) return dbFail(error) as SlotsResult;
  return { ok: true, slots: (data ?? []).map((r: { starts_at: string }) => new Date(r.starts_at).toISOString()) };
}

export async function bookFromCalendar(calendarId: string, contactId: string, startsAt: string, notes: string): Promise<ActionResult> {
  if (!uuid.safeParse(calendarId).success || !uuid.safeParse(contactId).success || !iso.safeParse(startsAt).success) return fail("Solicitud inválida");
  const supabase = await createClient();
  const { error } = await supabase.rpc("book_from_calendar", {
    p_cal: calendarId, p_contact: contactId, p_starts_at: startsAt, p_notes: notes.trim().slice(0, 2000) || null,
  });
  if (error) return dbFail(error);
  revalidatePath(`/contacts/${contactId}`);
  revalidatePath("/appointments");
  return { ok: true, message: "Llamada agendada: closer asignado por round-robin" };
}

// ---- public booking link (no session required) ----
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{2,59}$/);

export async function publicSlots(s: string, from: string, to: string): Promise<SlotsResult> {
  if (!slug.safeParse(s).success || !iso.safeParse(from).success || !iso.safeParse(to).success) return fail("Solicitud inválida") as SlotsResult;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("public_calendar_slots", { p_slug: s, p_from: from, p_to: to });
  if (error) return dbFail(error) as SlotsResult;
  return { ok: true, slots: ((data ?? []) as string[]).map((t) => new Date(t).toISOString()) };
}

export type BookResult = { ok: true; starts_at: string; ends_at: string; meeting_url: string | null } | { ok: false; error: string };

export async function publicBook(s: string, input: { starts_at: string; name: string; email: string; phone: string; notes: string; timezone: string; website: string; ref?: string }): Promise<BookResult> {
  if (input.website) return fail("No se pudo agendar") as BookResult;          // honeypot field, invisible to people
  const p = z.object({
    starts_at: iso, name: z.string().trim().min(1, "Ingresa tu nombre").max(160),
    email: z.string().trim().max(254).email("Ingresa un email válido"),
    phone: z.string().trim().max(32), notes: z.string().max(2000), timezone: z.string().max(64),
  }).safeParse(input);
  if (!slug.safeParse(s).success) return fail("Este link de agenda no está disponible") as BookResult;
  if (!p.success) return zodFail(p.error) as BookResult;
  const supabase = await createClient();
  const ref = /^[a-z0-9]{8}$/.test(input.ref ?? "") ? input.ref : null;
  const { data, error } = await supabase.rpc("public_book_ref", {
    p_ref: ref, p_slug: s, p_starts_at: p.data.starts_at, p_name: p.data.name, p_email: p.data.email,
    p_phone: p.data.phone || null, p_notes: p.data.notes.trim() || null, p_timezone: p.data.timezone || null,
  });
  if (error) return dbFail(error) as BookResult;
  return { ok: true, starts_at: data.starts_at, ends_at: data.ends_at, meeting_url: data.meeting_url ?? null };
}

export async function saveExternalBookingLink(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const ctx = await getAppContext();
  const p = z.object({ name: z.string().trim().max(80), url: z.string().trim().url("Pega un link válido").startsWith("https://", "El link debe empezar con https://").max(600) })
    .safeParse({ name: fd.get("name") ?? "", url: fd.get("url") ?? "" });
  if (!p.success) return zodFail(p.error);
  const supabase = await createClient();
  const { error } = await supabase.rpc("save_external_booking_link", { p_org: ctx.org.id, p_name: p.data.name, p_url: p.data.url });
  if (error) return dbFail(error);
  revalidatePath("/calendars");
  return { ok: true, message: "Link de agenda guardado" };
}

export async function deleteExternalBookingLink(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = uuid.safeParse(fd.get("id"));
  if (!id.success) return fail("Link inválido");
  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_external_booking_link", { p_id: id.data });
  if (error) return dbFail(error);
  revalidatePath("/calendars");
  return { ok: true, message: "Link eliminado" };
}
