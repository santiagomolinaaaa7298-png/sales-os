/** Mirrors public.roles. Permissions themselves live ONLY in the DB (role_permissions)
 *  and are fetched per request via my_permissions(); never duplicated here. */
export const ROLE_KEYS = [
  "super_admin", "business_owner", "sales_manager", "marketing_manager",
  "finance_manager", "closer", "setter", "sdr",
] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

export const ROLE_LABELS: Record<RoleKey, string> = {
  super_admin: "Super Admin", business_owner: "Dueño del negocio", sales_manager: "Gerente de ventas",
  marketing_manager: "Gerente de marketing", finance_manager: "Gerente de finanzas",
  closer: "Closer", setter: "Setter", sdr: "SDR",
};

export type Permission =
  | "org.manage" | "workspaces.manage" | "offers.manage" | "members.read" | "members.manage"
  | "teams.manage" | "audit.read" | "contacts.read_all" | "contacts.read_own" | "contacts.write"
  | "pipelines.manage" | "appointments.read_all" | "call_outcomes.report" | "call_outcomes.edit_any"
  | "analytics.sales" | "analytics.marketing" | "marketing.spend.manage" | "revenue.read"
  | "transactions.verify" | "commissions.read_all" | "commissions.read_own" | "commissions.manage"
  | "reports.read" | "automations.manage" | "integrations.manage"
  | "appointments.book" | "tasks.read_all" | "reports.comment" | "contacts.import" | "contacts.export" | "transactions.record" | "calendars.manage";
