"use server";
import { z } from "zod";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { ACTIVE_ORG_COOKIE, getAppContext } from "@/lib/auth/context";
import { dbFail, fail, zodFail, type ActionResult } from "@/lib/actions";
import { ROLE_KEYS } from "@/lib/auth/roles";
import { slugify } from "@/lib/utils";

// All writes go through the user-scoped client: RLS + DB triggers are the final authority.
// The permission checks below are early, friendly rejections — not the security boundary.

const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}$/, "Slug: lowercase letters, numbers and dashes");

const cookieOpts = { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/" };

export async function createOrganization(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const name = String(fd.get("name") ?? "").trim();
  const p = z.object({ name: z.string().min(2, "Name too short").max(120), slug, offer: z.string().max(120) })
    .safeParse({ name, slug: slugify(String(fd.get("slug") || name)), offer: String(fd.get("offer") ?? "").trim() });
  if (!p.success) return zodFail(p.error);
  const supabase = await createClient();
  const { data: allowed } = await supabase.rpc("can_create_organization");
  if (!allowed) return fail("Only admins can create organizations.");
  const { data, error } = await supabase.rpc("create_organization", {
    p_name: p.data.name, p_slug: p.data.slug, p_offer_name: p.data.offer || null,
  });
  if (error) return dbFail(error);
  (await cookies()).set(ACTIVE_ORG_COOKIE, data as string, cookieOpts);
  redirect("/overview");
}

/** Switches the active organization and lands on the same module's root:
 *  ids and filters in the old URL belong to the previous organization. */
export async function switchOrganization(orgId: string, pathname = "/overview") {
  const ctx = await getAppContext();
  if (!ctx.orgs.some((o) => o.id === orgId)) return;
  (await cookies()).set(ACTIVE_ORG_COOKIE, orgId, cookieOpts);
  revalidatePath("/", "layout");
  const seg = /^\/([a-z-]+)/.exec(pathname)?.[1];
  redirect(seg && seg !== "organizations" ? `/${seg}` : "/overview");
}

export async function updateOrganization(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const ctx = await getAppContext();
  if (!ctx.permissions.has("org.manage")) return fail("You don't have permission to do that.");
  const p = z.object({
    name: z.string().trim().min(2).max(120),
    timezone: z.string().min(1).max(64),
    default_currency: z.string().regex(/^[A-Z]{3}$/, "Currency must be a 3-letter ISO code"),
    cycle_start_day: z.coerce.number().int().min(1).max(28),
  }).safeParse(Object.fromEntries(fd));
  if (!p.success) return zodFail(p.error);
  const supabase = await createClient();
  const { error } = await supabase.from("organizations").update(p.data).eq("id", ctx.org.id);
  if (error) return dbFail(error);
  revalidatePath("/", "layout");
  return { ok: true, message: "Organization updated" };
}

export async function createWorkspace(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const ctx = await getAppContext();
  if (!ctx.permissions.has("workspaces.manage")) return fail("You don't have permission to do that.");
  const name = String(fd.get("name") ?? "").trim();
  if (name.length < 1 || name.length > 120) return fail("Enter a workspace name");
  const supabase = await createClient();
  const { error } = await supabase.from("workspaces").insert({ organization_id: ctx.org.id, name, slug: slugify(name) || "ws" });
  if (error) return dbFail(error);
  revalidatePath("/settings");
  return { ok: true, message: "Workspace created" };
}

export async function createOffer(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const ctx = await getAppContext();
  if (!ctx.permissions.has("offers.manage")) return fail("You don't have permission to do that.");
  const p = z.object({
    name: z.string().trim().min(1, "Enter an offer name").max(120),
    workspace_id: z.string().uuid("Choose a workspace"),
    currency: z.string().regex(/^[A-Z]{3}$/, "Currency must be a 3-letter ISO code"),
  }).safeParse(Object.fromEntries(fd));
  if (!p.success) return zodFail(p.error);
  const supabase = await createClient();
  const { error } = await supabase.from("offers").insert({
    organization_id: ctx.org.id, ...p.data, slug: slugify(p.data.name) || "offer",
  });
  if (error) return dbFail(error);
  revalidatePath("/settings");
  return { ok: true, message: "Offer created" };
}

export async function setOfferStatus(offerId: string, status: "active" | "paused" | "archived"): Promise<ActionResult> {
  const ctx = await getAppContext();
  if (!ctx.permissions.has("offers.manage")) return fail("You don't have permission to do that.");
  if (!z.string().uuid().safeParse(offerId).success) return fail("Invalid offer");
  const supabase = await createClient();
  const { error } = await supabase.from("offers").update({ status }).eq("id", offerId).eq("organization_id", ctx.org.id);
  if (error) return dbFail(error);
  revalidatePath("/settings");
  return { ok: true, message: `Offer ${status}` };
}

// ---- members ----
const role = z.enum(ROLE_KEYS);

/** Adds an existing user to one or more of the actor's organizations.
 *  Each organization gets its own, independent membership; the DB checks
 *  members.manage and role rank per organization. */
export async function addMember(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const ctx = await getAppContext();
  const p = z.object({ email: z.string().email("Enter a valid email"), role })
    .safeParse({ email: fd.get("email"), role: fd.get("role") });
  if (!p.success) return zodFail(p.error);
  const picked = fd.getAll("orgs").map(String);
  if (fd.get("org_picker") && !picked.length) return fail("Tick at least one organization.");
  const targets = picked.length ? [...new Set(picked)] : [ctx.org.id];
  if (targets.some((id) => !ctx.orgs.some((o) => o.id === id))) return fail("Unknown organization.");
  const supabase = await createClient();
  const added: string[] = [], invited: string[] = [], failed: string[] = [];
  for (const id of targets) {
    const name = ctx.orgs.find((o) => o.id === id)!.name;
    const { data, error } = await supabase.rpc("invite_member", { p_org: id, p_email: p.data.email, p_role: p.data.role });
    if (error) failed.push(`${name}: ${error.message}`); else (data === "added" ? added : invited).push(name);
  }
  revalidatePath("/team");
  if (!added.length && !invited.length) return fail(failed.join(" · "));
  const parts = [
    added.length ? `Added to ${added.join(", ")}` : "",
    invited.length ? `Invitation saved for ${invited.join(", ")} — access activates when ${p.data.email} signs up and confirms the email` : "",
    failed.length ? `failed: ${failed.join(" · ")}` : "",
  ].filter(Boolean);
  return { ok: true, message: parts.join(". ") };
}

export async function revokeInvitation(id: string): Promise<ActionResult> {
  if (!z.string().uuid().safeParse(id).success) return fail("Invalid invitation");
  const supabase = await createClient();
  const { error } = await supabase.rpc("revoke_invitation", { p_id: id });
  if (error) return dbFail(error);
  revalidatePath("/team");
  return { ok: true, message: "Invitation revoked" };
}

export async function changeMemberRole(membershipId: string, newRole: string): Promise<ActionResult> {
  const ctx = await getAppContext();
  if (!ctx.permissions.has("members.manage")) return fail("You don't have permission to do that.");
  const p = z.object({ id: z.string().uuid(), role }).safeParse({ id: membershipId, role: newRole });
  if (!p.success) return zodFail(p.error);
  const supabase = await createClient();
  const { data, error } = await supabase.from("organization_memberships")
    .update({ role_key: p.data.role }).eq("id", p.data.id).eq("organization_id", ctx.org.id).select("id");
  if (error) return dbFail(error);
  if (!data?.length) return fail("Member not found or not editable.");
  revalidatePath("/team");
  return { ok: true, message: "Role updated" };
}

export async function setMemberStatus(membershipId: string, status: "active" | "suspended"): Promise<ActionResult> {
  const ctx = await getAppContext();
  if (!ctx.permissions.has("members.manage")) return fail("You don't have permission to do that.");
  if (!z.string().uuid().safeParse(membershipId).success) return fail("Invalid member");
  const supabase = await createClient();
  const { data, error } = await supabase.from("organization_memberships")
    .update({ status }).eq("id", membershipId).eq("organization_id", ctx.org.id).select("id");
  if (error) return dbFail(error);
  if (!data?.length) return fail("Member not found or not editable.");
  revalidatePath("/team");
  return { ok: true, message: status === "active" ? "Member reactivated" : "Member suspended" };
}

export async function toggleOfferAccess(userId: string, offerId: string, grant: boolean): Promise<ActionResult> {
  const ctx = await getAppContext();
  if (!ctx.permissions.has("members.manage")) return fail("You don't have permission to do that.");
  if (!z.string().uuid().safeParse(userId).success || !z.string().uuid().safeParse(offerId).success) return fail("Invalid input");
  const supabase = await createClient();
  const q = grant
    ? supabase.from("offer_access").upsert({ organization_id: ctx.org.id, offer_id: offerId, user_id: userId })
    : supabase.from("offer_access").delete().eq("offer_id", offerId).eq("user_id", userId);
  const { error } = await q;
  if (error) return dbFail(error);
  revalidatePath("/team");
  return { ok: true, message: grant ? "Access granted" : "Access removed" };
}
