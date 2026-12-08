"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getAppContext } from "@/lib/auth/context";
import { dbFail, zodFail, type ActionResult } from "@/lib/actions";

export async function regenerateReport(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const ctx = await getAppContext();
  const p = z.object({ type: z.enum(["daily", "weekly", "monthly", "cycle"]) }).safeParse(Object.fromEntries(fd));
  if (!p.success) return zodFail(p.error);
  const { error } = await (await createClient()).rpc("ensure_reports", { p_org: ctx.org.id, p_regenerate: p.data.type });
  if (error) return dbFail(error);
  revalidatePath("/reports");
  return { ok: true, message: "Reporte regenerado con los datos actuales" };
}

export async function addReportComment(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const p = z.object({ report: z.string().uuid(), body: z.string().trim().min(1, "Escribe un comentario").max(4000) }).safeParse(Object.fromEntries(fd));
  if (!p.success) return zodFail(p.error);
  const { error } = await (await createClient()).rpc("add_report_comment", { p_report: p.data.report, p_body: p.data.body });
  if (error) return dbFail(error);
  revalidatePath("/reports");
  return { ok: true, message: "Comentario agregado" };
}

export async function deleteReportComment(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const p = z.object({ id: z.string().uuid() }).safeParse(Object.fromEntries(fd));
  if (!p.success) return zodFail(p.error);
  const { error } = await (await createClient()).rpc("delete_report_comment", { p_comment: p.data.id });
  if (error) return dbFail(error);
  revalidatePath("/reports");
  return { ok: true, message: "Comentario eliminado" };
}
