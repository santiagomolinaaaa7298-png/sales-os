"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getAppContext } from "@/lib/auth/context";
import { dbFail, zodFail, type ActionResult } from "@/lib/actions";

export type CreateResult = ActionResult & { secret?: string | null };
const uuid = z.string().uuid();
const refresh = () => { revalidatePath("/integrations"); revalidatePath("/automations"); };

export async function createIntegration(_: CreateResult | null, fd: FormData): Promise<CreateResult> {
  const ctx = await getAppContext();
  const p = z.object({ kind: z.enum(["slack", "discord", "webhook"]), name: z.string().trim().min(1, "Ponle un nombre").max(80), url: z.string().trim().url("Ingresa una URL válida").max(500) })
    .safeParse(Object.fromEntries(fd));
  if (!p.success) return zodFail(p.error);
  const { data, error } = await (await createClient()).rpc("create_integration", { p_org: ctx.org.id, p_kind: p.data.kind, p_name: p.data.name, p_url: p.data.url });
  if (error) return dbFail(error);
  refresh();
  return { ok: true, message: "Integración agregada", secret: (data as { signing_secret: string | null }).signing_secret };
}

export async function integrationCommand(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const p = z.object({ id: uuid, op: z.enum(["test", "enable", "disable", "delete", "retry"]) }).safeParse(Object.fromEntries(fd));
  if (!p.success) return zodFail(p.error);
  const sb = await createClient();
  const { id, op } = p.data;
  const { error } = op === "test" ? await sb.rpc("test_integration", { p_id: id })
    : op === "delete" ? await sb.rpc("delete_integration", { p_id: id })
    : op === "retry" ? await sb.rpc("retry_delivery", { p_id: id })
    : await sb.rpc("set_integration_status", { p_id: id, p_status: op === "enable" ? "active" : "disabled" });
  if (error) return dbFail(error);
  refresh();
  return { ok: true, message: { test: "Prueba en cola: se envía en menos de un minuto", delete: "Integración eliminada", retry: "Envío en cola de nuevo", enable: "Activada", disable: "Desactivada" }[op] };
}

export async function saveRule(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const ctx = await getAppContext();
  const p = z.object({
    id: z.preprocess((v) => (v ? v : null), uuid.nullable()), name: z.string().trim().min(1, "Ponle nombre a la regla").max(80),
    event: z.string().min(1), integration: uuid, cond_key: z.string().trim().max(40).optional(), cond_value: z.string().trim().max(120).optional(),
    enabled: z.string().optional(),
  }).safeParse(Object.fromEntries(fd));
  if (!p.success) return zodFail(p.error);
  const d = p.data;
  if (d.cond_key && !/^[a-z_]+$/.test(d.cond_key)) return { ok: false, error: "El campo de condición debe tener solo minúsculas/guiones bajos" };
  const conditions = d.cond_key && d.cond_value ? { [d.cond_key]: d.cond_value } : {};
  const { error } = await (await createClient()).rpc("save_automation_rule", {
    p_org: ctx.org.id, p_id: d.id, p_name: d.name, p_event: d.event, p_integration: d.integration, p_conditions: conditions, p_enabled: d.id ? d.enabled === "on" : true,
  });
  if (error) return dbFail(error);
  refresh();
  return { ok: true, message: "Regla guardada" };
}

export async function deleteRule(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const p = z.object({ id: uuid }).safeParse(Object.fromEntries(fd));
  if (!p.success) return zodFail(p.error);
  const { error } = await (await createClient()).rpc("delete_automation_rule", { p_id: p.data.id });
  if (error) return dbFail(error);
  refresh();
  return { ok: true, message: "Regla eliminada" };
}

export type LeadSourceResult = ActionResult & { token?: string };
export async function createLeadSource(_: LeadSourceResult | null, fd: FormData): Promise<LeadSourceResult> {
  const ctx = await getAppContext();
  const p = z.object({ name: z.string().trim().min(1, "Ponle un nombre").max(80), offer: uuid, kind: z.enum(["ghl", "webhook"]) }).safeParse(Object.fromEntries(fd));
  if (!p.success) return zodFail(p.error);
  const { data, error } = await (await createClient()).rpc("create_lead_source", { p_org: ctx.org.id, p_offer: p.data.offer, p_name: p.data.name, p_kind: p.data.kind });
  if (error) return dbFail(error);
  refresh();
  return { ok: true, message: "Fuente de leads creada", token: (data as { token: string }).token };
}

export async function leadSourceCommand(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const p = z.object({ id: uuid, op: z.enum(["enable", "disable", "delete"]) }).safeParse(Object.fromEntries(fd));
  if (!p.success) return zodFail(p.error);
  const sb = await createClient();
  const { error } = p.data.op === "delete" ? await sb.rpc("delete_lead_source", { p_id: p.data.id })
    : await sb.rpc("set_lead_source_status", { p_id: p.data.id, p_status: p.data.op === "enable" ? "active" : "disabled" });
  if (error) return dbFail(error);
  refresh();
  return { ok: true, message: { enable: "Activada", disable: "Desactivada", delete: "Fuente de leads eliminada" }[p.data.op] };
}
