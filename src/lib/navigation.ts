import type { Permission } from "@/lib/auth/roles";

export type ModuleStatus = "live" | "planned";
export interface NavModule {
  slug: string;
  label: string;
  icon: string; // lucide icon name, resolved in the sidebar
  group: "Workspace" | "Sales" | "Insights" | "Finance" | "Organization";
  /** user needs ANY of these permissions; empty = every member */
  anyOf: Permission[];
  status: ModuleStatus;
  phase: number;
  description: string;
  /** still routable (links from other pages) but not in the sidebar / command palette */
  hidden?: boolean;
}

/** Single registry of modules. Adding a module = adding an entry + a route. */
export const MODULES: NavModule[] = [
  { slug: "overview", label: "Overview", icon: "LayoutDashboard", group: "Workspace", anyOf: [], status: "live", phase: 1, description: "Organization at a glance." },
  { slug: "my-dashboard", label: "My Dashboard", icon: "Gauge", group: "Workspace", anyOf: [], status: "live", phase: 3, description: "Your personal KPIs, calls and commissions." },
  { slug: "contacts", hidden: true, label: "Contacts", icon: "Users", group: "Sales", anyOf: ["contacts.read_all", "contacts.read_own"], status: "live", phase: 2, description: "Centralized contact profiles with attribution and history." },
  { slug: "opportunities", hidden: true, label: "Opportunities", icon: "Target", group: "Sales", anyOf: ["contacts.read_all", "contacts.read_own"], status: "live", phase: 2, description: "Deals per contact and offer." },
  { slug: "pipelines", hidden: true, label: "Pipelines", icon: "Kanban", group: "Sales", anyOf: ["contacts.read_all", "contacts.read_own"], status: "live", phase: 2, description: "Kanban pipelines with automatic stage transitions." },
  { slug: "calendars", label: "Calendars", icon: "CalendarDays", group: "Sales", anyOf: ["call_outcomes.report", "appointments.book", "calendars.manage"], status: "live", phase: 2, description: "Rep availability, round-robin calendars and public booking links." },
  { slug: "appointments", label: "Appointments", icon: "PhoneCall", group: "Sales", anyOf: ["call_outcomes.report", "appointments.read_all", "appointments.book"], status: "live", phase: 2, description: "Calls, pending outcomes and the post-call report." },
  { slug: "follow-ups", hidden: true, label: "Follow-ups", icon: "Repeat", group: "Sales", anyOf: ["contacts.read_all", "contacts.read_own"], status: "live", phase: 2, description: "Scheduled follow-ups created from call outcomes." },
  { slug: "tasks", hidden: true, label: "Tasks", icon: "CheckSquare", group: "Sales", anyOf: [], status: "live", phase: 2, description: "Your task list." },
  { slug: "sales-analytics", label: "Sales Analytics", icon: "BarChart3", group: "Insights", anyOf: ["analytics.sales"], status: "live", phase: 3, description: "Show, close and cash KPIs by rep, team and offer." },
  { slug: "marketing-analytics", label: "Marketing Analytics", icon: "Megaphone", group: "Insights", anyOf: ["analytics.marketing"], status: "live", phase: 3, description: "Attribution to revenue, CAC, ROAS." },
  { slug: "leaderboards", label: "Leaderboards", icon: "Trophy", group: "Insights", anyOf: [], status: "live", phase: 3, description: "Real-time rankings." },
  { slug: "reports", label: "Reports", icon: "FileText", group: "Insights", anyOf: ["reports.read"], status: "live", phase: 3, description: "Auto-generated daily/weekly/monthly reports." },
  { slug: "revenue", label: "Revenue", icon: "DollarSign", group: "Finance", anyOf: ["revenue.read"], status: "live", phase: 4, description: "Contracted vs collected revenue." },
  { slug: "commissions", label: "Commissions", icon: "Percent", group: "Finance", anyOf: ["commissions.read_all", "commissions.read_own"], status: "live", phase: 4, description: "Estimated, approved and paid commissions." },
  { slug: "team", label: "Team Management", icon: "UserCog", group: "Organization", anyOf: ["members.manage", "teams.manage"], status: "live", phase: 1, description: "Members, roles and offer access." },
  { slug: "automations", label: "Automations", icon: "Workflow", group: "Organization", anyOf: ["automations.manage"], status: "live", phase: 5, description: "Rules triggered by domain events." },
  { slug: "integrations", label: "Integrations", icon: "Plug", group: "Organization", anyOf: ["integrations.manage"], status: "live", phase: 5, description: "Ads, calendars, payments, messaging." },
  { slug: "settings", label: "Settings", icon: "Settings", group: "Organization", anyOf: ["org.manage", "workspaces.manage", "offers.manage", "audit.read"], status: "live", phase: 1, description: "Organization, workspaces, offers and audit log." },
];

export function visibleModules(perms: ReadonlySet<string>): NavModule[] {
  return MODULES.filter((m) => !m.hidden && (m.anyOf.length === 0 || m.anyOf.some((p) => perms.has(p))));
}

export const findModule = (slug: string) => MODULES.find((m) => m.slug === slug);
