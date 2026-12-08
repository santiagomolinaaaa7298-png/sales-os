"use server";
import { z } from "zod";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getAppContext } from "@/lib/auth/context";
import { dbFail, fail, zodFail, type ActionResult } from "@/lib/actions";

// Every write is a single RPC: the database re-checks permissions and runs the
// business rules transactionally. Validation here only gives faster feedback.

const uuid = z.string().uuid();
const optUuid = z.preprocess((v) => (v === "" || v == null ? null : v), uuid.nullable());
const optText = (max: number) => z.preprocess((v) => (typeof v === "string" ? v.trim() || null : null), z.string().max(max).nullable());
const iso = z.string().datetime({ offset: true, message: "Elige una fecha y hora válidas" });
const tags = (v: FormDataEntryValue | null) => String(v ?? "").split(",").map((t) => t.trim()).filter(Boolean).slice(0, 20);

export async function createContact(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const ctx = await getAppContext();
  const p = z.object({
    offer: uuid, full_name: z.string().trim().min(1, "El nombre es obligatorio").max(160),
    email: optText(254).pipe(z.string().email("Email inválido").nullable()),
    phone: optText(32), setter: optUuid, closer: optUuid,
    utm_source: optText(200), utm_medium: optText(200), utm_campaign: optText(200), channel: optText(60),
  }).safeParse(Object.fromEntries(fd));
  if (!p.success) return zodFail(p.error);
  const d = p.data;
  const attribution = Object.fromEntries(Object.entries({ utm_source: d.utm_source, utm_medium: d.utm_medium, utm_campaign: d.utm_campaign, channel: d.channel }).filter(([, v]) => v));
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_contact", {
    p_org: ctx.org.id, p_offer: d.offer, p_full_name: d.full_name, p_email: d.email, p_phone: d.phone,
    p_setter: d.setter, p_closer: d.closer, p_tags: tags(fd.get("tags")),
    p_attribution: Object.keys(attribution).length ? attribution : null,
  });
  if (error) return dbFail(error);
  redirect(`/contacts/${data}`);
}

export async function updateContact(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const p = z.object({
    id: uuid, full_name: z.string().trim().min(1, "El nombre es obligatorio").max(160),
    email: optText(254).pipe(z.string().email("Email inválido").nullable()), phone: optText(32), setter: optUuid, closer: optUuid,
  }).safeParse(Object.fromEntries(fd));
  if (!p.success) return zodFail(p.error);
  const supabase = await createClient();
  const { error } = await supabase.rpc("update_contact", {
    p_contact: p.data.id, p_full_name: p.data.full_name, p_email: p.data.email, p_phone: p.data.phone,
    p_setter: p.data.setter, p_closer: p.data.closer, p_tags: tags(fd.get("tags")),
  });
  if (error) return dbFail(error);
  revalidatePath(`/contacts/${p.data.id}`);
  return { ok: true, message: "Contacto actualizado" };
}

export async function addNote(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const p = z.object({ id: uuid, body: z.string().trim().min(1, "Escribe una nota").max(5000) }).safeParse(Object.fromEntries(fd));
  if (!p.success) return zodFail(p.error);
  const supabase = await createClient();
  const { error } = await supabase.rpc("add_contact_note", { p_contact: p.data.id, p_body: p.data.body });
  if (error) return dbFail(error);
  revalidatePath(`/contacts/${p.data.id}`);
  return { ok: true, message: "Nota agregada" };
}

export async function moveOpportunity(opp: string, stage: string, version: number): Promise<ActionResult & { version?: number }> {
  if (!uuid.safeParse(opp).success || !uuid.safeParse(stage).success) return fail("Solicitud inválida");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("move_opportunity", { p_opp: opp, p_stage: stage, p_expected_version: version });
  if (error) return dbFail(error);
  revalidatePath("/pipelines");
  return { ok: true, version: data as number };
}

export async function bookAppointment(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const p = z.object({
    contact: uuid, closer: z.string().uuid("Elige un closer"), starts_at: iso,
    minutes: z.coerce.number().int().min(10).max(480), meeting_url: optText(500), notes: optText(2000),
  }).safeParse(Object.fromEntries(fd));
  if (!p.success) return zodFail(p.error);
  const supabase = await createClient();
  const { error } = await supabase.rpc("book_appointment", {
    p_contact: p.data.contact, p_closer: p.data.closer, p_starts_at: p.data.starts_at, p_minutes: p.data.minutes,
    p_meeting_url: p.data.meeting_url, p_notes: p.data.notes,
  });
  if (error) return dbFail(error);
  revalidatePath(`/contacts/${p.data.contact}`);
  revalidatePath("/appointments");
  return { ok: true, message: "Llamada agendada" };
}

export async function cancelAppointment(id: string, reason: string): Promise<ActionResult> {
  if (!uuid.safeParse(id).success) return fail("Solicitud inválida");
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_appointment", { p_appt: id, p_reason: reason.slice(0, 500) || null });
  if (error) return dbFail(error);
  revalidatePath("/appointments");
  return { ok: true, message: "Llamada cancelada" };
}

export async function rescheduleAppointment(id: string, startsAt: string): Promise<ActionResult> {
  if (!uuid.safeParse(id).success || !iso.safeParse(startsAt).success) return fail("Elige una fecha y hora válidas");
  const supabase = await createClient();
  const { error } = await supabase.rpc("reschedule_appointment", { p_appt: id, p_starts_at: startsAt, p_minutes: null });
  if (error) return dbFail(error);
  revalidatePath("/appointments");
  return { ok: true, message: "Llamada reagendada" };
}

const reportSchema = z.object({
  appointment: uuid,
  idempotency_key: z.string().min(8).max(120),
  attendance: z.enum(["showed", "no_show", "cancelled"], { message: "¿El lead se presentó?" }),
  outcome: z.enum(["won", "lost", "follow_up", "disqualified"]).optional(),
  qualification: z.enum(["qualified", "unqualified"]).optional(),
  lead_score: z.coerce.number().int().min(1).max(5).optional(),
  urgency: z.enum(["low", "medium", "high"]).optional(),
  stated_budget: z.coerce.number().min(0).optional(),
  main_objection_id: uuid.optional(),
  contract_value: z.coerce.number().min(0).optional(),
  cash_collected: z.coerce.number().min(0).optional(),
  payment_type: z.enum(["paid_in_full", "payment_plan", "deposit"]).optional(),
  follow_up_at: iso.optional(),
  reason: z.string().trim().max(500).optional(),
  notes: z.string().trim().max(5000).optional(),
});

export async function submitPostCallReport(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  // empty strings → undefined so optional fields stay optional
  const raw = Object.fromEntries([...fd.entries()].filter(([k, v]) => v !== "" && k !== "objection_ids"));
  const p = reportSchema.safeParse(raw);
  if (!p.success) return zodFail(p.error);
  const { appointment, idempotency_key, ...payload } = p.data;
  const objection_ids = fd.getAll("objection_ids").map(String).filter((v) => uuid.safeParse(v).success);
  const supabase = await createClient();
  const { error } = await supabase.rpc("submit_post_call_report", {
    p_appointment: appointment, p_payload: { ...payload, objection_ids }, p_idempotency_key: idempotency_key,
  });
  if (error) return dbFail(error);
  revalidatePath("/appointments");
  revalidatePath("/tasks");
  redirect("/appointments?reported=1");
}

export async function createTask(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const ctx = await getAppContext();
  const p = z.object({
    title: z.string().trim().min(1, "Escribe una tarea").max(200),
    due_at: z.preprocess((v) => (v === "" ? undefined : v), iso.optional()),
    contact: optUuid, assignee: optUuid,
  }).safeParse(Object.fromEntries(fd));
  if (!p.success) return zodFail(p.error);
  const supabase = await createClient();
  const { error } = await supabase.rpc("create_task", {
    p_org: ctx.org.id, p_title: p.data.title, p_due_at: p.data.due_at ?? null, p_contact: p.data.contact, p_assignee: p.data.assignee,
  });
  if (error) return dbFail(error);
  revalidatePath("/tasks");
  if (p.data.contact) revalidatePath(`/contacts/${p.data.contact}`);
  return { ok: true, message: "Tarea creada" };
}

export async function setTaskStatus(id: string, status: "open" | "done" | "cancelled"): Promise<ActionResult> {
  if (!uuid.safeParse(id).success) return fail("Solicitud inválida");
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_task_status", { p_task: id, p_status: status });
  if (error) return dbFail(error);
  revalidatePath("/tasks");
  revalidatePath("/follow-ups");
  return { ok: true, message: status === "done" ? "Hecho" : "Actualizado" };
}

// ---------------------------------------------------------------------
// Phase 2b: pipeline editor + CSV import
// ---------------------------------------------------------------------
type Ok<T> = { ok: true } & T;
const revalidatePipeline = () => { revalidatePath("/pipelines"); revalidatePath("/pipelines/settings"); };

export async function renameStage(stage: string, name: string): Promise<ActionResult> {
  const p = z.object({ stage: uuid, name: z.string().trim().min(1, "El nombre es obligatorio").max(60) }).safeParse({ stage, name });
  if (!p.success) return zodFail(p.error);
  const { error } = await (await createClient()).rpc("rename_stage", { p_stage: p.data.stage, p_name: p.data.name });
  if (error) return dbFail(error);
  revalidatePipeline();
  return { ok: true, message: "Etapa renombrada" };
}

export async function addStage(pipeline: string, name: string, after: string | null): Promise<ActionResult> {
  const p = z.object({ pipeline: uuid, name: z.string().trim().min(1, "El nombre es obligatorio").max(60), after: uuid.nullable() }).safeParse({ pipeline, name, after });
  if (!p.success) return zodFail(p.error);
  const { error } = await (await createClient()).rpc("add_stage", { p_pipeline: p.data.pipeline, p_name: p.data.name, p_after: p.data.after });
  if (error) return dbFail(error);
  revalidatePipeline();
  return { ok: true, message: "Etapa agregada" };
}

export async function reorderStages(pipeline: string, ids: string[]): Promise<ActionResult> {
  const p = z.object({ pipeline: uuid, ids: z.array(uuid).min(1).max(30) }).safeParse({ pipeline, ids });
  if (!p.success) return zodFail(p.error);
  const { error } = await (await createClient()).rpc("reorder_stages", { p_pipeline: p.data.pipeline, p_ids: p.data.ids });
  if (error) return dbFail(error);
  revalidatePipeline();
  return { ok: true };
}

export async function deleteStage(stage: string, moveTo: string | null): Promise<ActionResult> {
  const p = z.object({ stage: uuid, moveTo: uuid.nullable() }).safeParse({ stage, moveTo });
  if (!p.success) return zodFail(p.error);
  const { data, error } = await (await createClient()).rpc("delete_stage", { p_stage: p.data.stage, p_move_to: p.data.moveTo });
  if (error) return dbFail(error);
  revalidatePipeline();
  return { ok: true, message: data ? `Etapa eliminada · ${data} oportunidad(es) movida(s)` : "Etapa eliminada" };
}

export interface ImportSummary { total: number; created: number; duplicates: number; failed: number; errors: { row: number; error: string }[]; ignored: string[] }

export async function importContacts(_: (Ok<{ summary: ImportSummary }> | ActionResult) | null, fd: FormData): Promise<Ok<{ summary: ImportSummary }> | ActionResult> {
  const ctx = await getAppContext();
  if (!ctx.permissions.has("contacts.import")) return fail("No tienes permiso para importar contactos.");
  const offer = uuid.safeParse(fd.get("offer"));
  if (!offer.success) return fail("Elige una oferta");
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return fail("Elige un archivo CSV");
  if (file.size > 2 * 1024 * 1024) return fail("El archivo pesa más de 2 MB: divídelo");
  const { parseCsv, rowsFromCsv } = await import("@/lib/csv");
  const { rows, ignored, missingName } = rowsFromCsv(parseCsv(await file.text()));
  if (missingName) return fail("El CSV necesita una columna full_name (o name)");
  if (rows.length === 0) return fail("El archivo no tiene filas de datos");
  if (rows.length > 2000) return fail(`El archivo tiene ${rows.length} filas: importa máximo 2.000 a la vez`);
  const { data, error } = await (await createClient()).rpc("import_contacts", { p_org: ctx.org.id, p_offer: offer.data, p_rows: rows });
  if (error) return dbFail(error);
  revalidatePath("/contacts");
  // the RPC counts rows from 1; the user sees the header as line 1
  const s = data as Omit<ImportSummary, "ignored">;
  return { ok: true, summary: { ...s, errors: s.errors.map((e) => ({ ...e, row: e.row + 1 })), ignored } };
}
