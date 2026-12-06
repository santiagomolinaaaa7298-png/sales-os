import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

// Starts Google OAuth. The database issues a single-use state bound to the signed-in user;
// the client secret never leaves the database.
export async function GET(req: NextRequest) {
  const origin = req.nextUrl.origin;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("google_oauth_begin", { p_redirect_uri: `${origin}/api/google/callback` });
  if (error || !data) {
    const to = new URL("/calendars", origin);
    to.searchParams.set("google_error", error?.code === "P0001" || error?.code === "42501" ? error.message : "Could not start Google sign-in");
    return NextResponse.redirect(to);
  }
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: data.client_id, redirect_uri: `${origin}/api/google/callback`, response_type: "code",
    scope: "openid email https://www.googleapis.com/auth/calendar.events",
    access_type: "offline", prompt: "consent", include_granted_scopes: "true", state: data.state,
  }).toString();
  return NextResponse.redirect(url);
}
