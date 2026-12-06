"use server";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getAppContext } from "@/lib/auth/context";
import { dbFail, zodFail, type ActionResult } from "@/lib/actions";

const uuid = z.string().uuid();
const optUuid = z.preprocess((v) => (v === "" || v == null ? null : v), uuid.nullable());
const money = z.coerce.number().positive("Amount must be greater than zero").max(10_000_000);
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
  return done(p.data.status === "verified" ? "Payment verified" : "Payment marked as failed");
}

export async function recordPayment(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const p = z.object({
    contact: uuid, amount: money, occurred_at: z.string().min(1, "Choose the payment date"),
    method: z.string().max(40).optional(), reference: z.string().max(120).optional(), installment: optUuid, key,
  }).safeParse(Object.fromEntries(fd));
  if (!p.success) return zodFail(p.error);
  const d = new Date(p.data.occurred_at);
  if (Number.isNaN(d.getTime())) return { ok: false, error: "Invalid payment date" };
  const { error } = await (await createClient()).rpc("record_payment", {
    p_contact: p.data.contact, p_amount: p.data.amount, p_occurred_at: d.toISOString(), p_method: p.data.method || null,
    p_reference: p.data.reference || null, p_installment: p.data.installment, p_idempotency_key: p.data.key ?? randomUUID(),
  });
  if (error) return dbFail(error);
  return done("Payment recorded");
}

export async function recordRefund(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const p = z.object({ id: uuid, type: z.enum(["refund", "chargeback"]), amount: money, note: z.string().max(500).optional(), key })
    .safeParse(Object.fromEntries(fd));
  if (!p.success) return zodFail(p.error);
  const { error } = await (await createClient()).rpc("record_refund", {
    p_tx: p.data.id, p_type: p.data.type, p_amount: p.data.amount, p_note: p.data.note || null, p_idempotency_key: p.data.key ?? randomUUID(),
  });
  if (error) return dbFail(error);
  return done(p.data.type === "refund" ? "Refund recorded" : "Chargeback recorded");
}

export async function createPaymentPlan(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const p = z.object({
    deal: uuid, installments: z.coerce.number().int().min(1).max(60), first_due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the first due date"),
    frequency: z.enum(["weekly", "biweekly", "monthly"]),
  }).safeParse(Object.fromEntries(fd));
  if (!p.success) return zodFail(p.error);
  const { error } = await (await createClient()).rpc("create_payment_plan", {
    p_call_outcome: p.data.deal, p_installments: p.data.installments, p_first_due: p.data.first_due, p_frequency: p.data.frequency,
  });
  if (error) return dbFail(error);
  return done("Payment plan created");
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
  return done(p.data.rate === null ? "Rule ended" : "Commission rate saved — applies to payments from now on");
}

export async function advanceCommissions(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const ctx = await getAppContext();
  const p = z.object({ to: z.enum(["approved", "paid"]), ids: z.array(uuid).min(1, "Select at least one commission").max(500) })
    .safeParse({ to: fd.get("to"), ids: fd.getAll("ids") });
  if (!p.success) return zodFail(p.error);
  const { data, error } = await (await createClient()).rpc("advance_commissions", { p_org: ctx.org.id, p_ids: p.data.ids, p_to: p.data.to });
  if (error) return dbFail(error);
  const n = Number(data ?? 0);
  return done(n === 0 ? `Nothing changed — only ${p.data.to === "approved" ? "pending" : "approved"} commissions can move to ${p.data.to}` : `${n} commission${n === 1 ? "" : "s"} marked ${p.data.to}`);
}
