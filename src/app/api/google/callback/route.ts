import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

// Google redirects here. The code is handed to the database, which exchanges it for tokens.
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const to = new URL("/calendars", req.nextUrl.origin);
  if (p.get("error")) {
    to.searchParams.set("google_error", p.get("error") === "access_denied" ? "Google access was not granted" : "Google sign-in failed");
    return NextResponse.redirect(to);
  }
  const scope = p.get("scope") ?? "";
  if (!scope.includes("https://www.googleapis.com/auth/calendar.events")) {
    to.searchParams.set("google_error", "Please allow access to your calendar events");
    return NextResponse.redirect(to);
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("google_oauth_finish", { p_state: p.get("state") ?? "", p_code: p.get("code") ?? "" });
  if (error) to.searchParams.set("google_error", error.code === "P0001" ? error.message : "Google sign-in failed");
  else to.searchParams.set("google", "connecting");
  return NextResponse.redirect(to);
}
