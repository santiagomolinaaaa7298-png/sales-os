"use server";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getAppContext } from "@/lib/auth/context";
import { dbFail, zodFail, type ActionResult } from "@/lib/actions";

const uuid = z.string().uuid();
const optUuid = z.preprocess((v) => (v === "" || v == null ? null : v), uuid.nullable());
const money = z.coerce.number().positive("El monto debe ser mayor que cero").max(10_000_000);
const key = z.string().min(8).max(120).optional();
const done = (msg: string): ActionResult => {
  revalidatePath("/revenue"); revalidatePath("/commissions");
  return { ok: true, message: msg };
};

export async function reviewTransaction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const p = z.object({ id: uuid, status: z.enum(["verified", "failed"]), note: z.string().max(500).optional() }).safeParse(Object.fromEntries(fd));
  if (!p.success) return zodFail(p.error);
  const { error } = await (await createClient()).rpc("review_transaction", { p_tx: p.data.id, p_status: p.data.status, p_note: p.data.note || null });
  if (error) return dbFail(error);
  return done(p.data.status === "verified" ? "Pago verificado" : "Pago marcado como fallido");
}

export async function recordPayment(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const p = z.object({
    contact: uuid, amount: money, occurred_at: z.string().min(1, "Elige la fecha del pago"),
    method: z.string().max(40).optional(), reference: z.string().max(120).optional(), installment: optUuid, key,
  }).safeParse(Object.fromEntries(fd));
  if (!p.success) return zodFail(p.error);
  const d = new Date(p.data.occurred_at);
  if (Number.isNaN(d.getTime())) return { ok: false, error: "Fecha de pago inválida" };
  const { error } = await (await createClient()).rpc("record_payment", {
    p_contact: p.data.contact, p_amount: p.data.amount, p_occurred_at: d.toISOString(), p_method: p.data.method || null,
    p_reference: p.data.reference || null, p_installment: p.data.installment, p_idempotency_key: p.data.key ?? randomUUID(),
  });
  if (error) return dbFail(error);
  return done("Pago registrado");
}

export async function recordRefund(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const p = z.object({ id: uuid, type: z.enum(["refund", "chargeback"]), amount: money, note: z.string().max(500).optional(), key })
    .safeParse(Object.fromEntries(fd));
  if (!p.success) return zodFail(p.error);
  const { error } = await (await createClient()).rpc("record_refund", {
    p_tx: p.data.id, p_type: p.data.type, p_amount: p.data.amount, p_note: p.data.note || null, p_idempotency_key: p.data.key ?? randomUUID(),
  });
  if (error) return dbFail(error);
  return done(p.data.type === "refund" ? "Reembolso registrado" : "Contracargo registrado");
}

export async function createPaymentPlan(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const p = z.object({
    deal: uuid, installments: z.coerce.number().int().min(1).max(60), first_due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Elige la fecha del primer vencimiento"),
    frequency: z.enum(["weekly", "biweekly", "monthly"]),
  }).safeParse(Object.fromEntries(fd));
  if (!p.success) return zodFail(p.error);
  const { error } = await (await createClient()).rpc("create_payment_plan", {
    p_call_outcome: p.data.deal, p_installments: p.data.installments, p_first_due: p.data.first_due, p_frequency: p.data.frequency,
  });
  if (error) return dbFail(error);
  return done("Plan de pago creado");
}

export async function setCommissionRule(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const ctx = await getAppContext();
  const p = z.object({
    role: z.enum(["closer", "setter"]), offer: optUuid, user: optUuid,
    rate: z.preprocess((v) => (v === "" ? null : v), z.coerce.number().min(0).max(100).nullable()),
  }).safeParse(Object.fromEntries(fd));
  if (!p.success) return zodFail(p.error);
  const { error } = await (await createClient()).rpc("set_commission_rule", {
    p_org: ctx.org.id, p_role: p.data.role, p_offer: p.data.offer, p_user: p.data.user, p_rate: p.data.rate,
  });
  if (error) return dbFail(error);
  return done(p.data.rate === null ? "Regla finalizada" : "Tasa de comisión guardada — aplica a los pagos desde ahora");
}

export async function advanceCommissions(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const ctx = await getAppContext();
  const p = z.object({ to: z.enum(["approved", "paid"]), ids: z.array(uuid).min(1, "Selecciona al menos una comisión").max(500) })
    .safeParse({ to: fd.get("to"), ids: fd.getAll("ids") });
  if (!p.success) return zodFail(p.error);
  const { data, error } = await (await createClient()).rpc("advance_commissions", { p_org: ctx.org.id, p_ids: p.data.ids, p_to: p.data.to });
  if (error) return dbFail(error);
  const n = Number(data ?? 0);
  return done(n === 0 ? `No cambió nada — solo las comisiones ${p.data.to === "approved" ? "pendientes" : "aprobadas"} pueden pasar a ${p.data.to === "approved" ? "aprobadas" : "pagadas"}` : `${n} comisi${n === 1 ? "ón marcada" : "ones marcadas"} como ${p.data.to === "approved" ? (n === 1 ? "aprobada" : "aprobadas") : (n === 1 ? "pagada" : "pagadas")}`);
}
