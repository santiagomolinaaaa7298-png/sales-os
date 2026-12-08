"use server";
import { z } from "zod";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { fail, zodFail, type ActionResult } from "@/lib/actions";
import { safeNext } from "@/lib/auth/paths";

const creds = z.object({
  email: z.string().email("Ingresa un correo válido"),
  password: z.string().min(8, "La contraseña debe tener al menos 8 caracteres"),
});

export async function signIn(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const p = creds.safeParse({ email: fd.get("email"), password: fd.get("password") });
  if (!p.success) return zodFail(p.error);
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(p.data);
  if (error) return fail("Correo o contraseña incorrectos.");
  redirect(safeNext(fd.get("next") as string | null));
}

export async function signUp(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const p = creds.extend({ fullName: z.string().trim().min(2, "Ingresa tu nombre").max(120) })
    .safeParse({ email: fd.get("email"), password: fd.get("password"), fullName: fd.get("fullName") });
  if (!p.success) return zodFail(p.error);
  const origin = (await headers()).get("origin") ?? process.env.NEXT_PUBLIC_SITE_URL ?? "";
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: p.data.email, password: p.data.password,
    options: { data: { full_name: p.data.fullName }, emailRedirectTo: `${origin}/auth/callback` },
  });
  if (error) return fail(error.message);
  if (!data.session) return { ok: true, message: "Revisa tu correo para confirmar tu cuenta." };
  redirect("/overview"); // context sends people without an organization to /onboarding
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
