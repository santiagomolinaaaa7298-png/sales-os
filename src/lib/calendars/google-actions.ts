"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { dbFail, type ActionResult } from "@/lib/actions";

export async function disconnectGoogle(): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("google_disconnect");
  if (error) return dbFail(error);
  revalidatePath("/calendars");
  return { ok: true, message: "Google Calendar disconnected" };
}

export async function retryGoogleSync(): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("retry_google_sync");
  if (error) return dbFail(error);
  revalidatePath("/calendars");
  return { ok: true, message: "Sync queued" };
}
