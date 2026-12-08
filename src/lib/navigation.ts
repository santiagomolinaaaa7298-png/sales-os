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
  { slug: "overview", label: "Resumen", icon: "LayoutDashboard", group: "Workspace", anyOf: [], status: "live", phase: 1, description: "Tu organización de un vistazo." },
  { slug: "my-dashboard", label: "Mi panel", icon: "Gauge", group: "Workspace", anyOf: [], status: "live", phase: 3, description: "Tus KPIs, llamadas y comisiones." },
  { slug: "contacts", hidden: true, label: "Contactos", icon: "Users", group: "Sales", anyOf: ["contacts.read_all", "contacts.read_own"], status: "live", phase: 2, description: "Perfiles de contacto centralizados con atribución e historial." },
  { slug: "opportunities", hidden: true, label: "Oportunidades", icon: "Target", group: "Sales", anyOf: ["contacts.read_all", "contacts.read_own"], status: "live", phase: 2, description: "Negocios por contacto y oferta." },
  { slug: "pipelines", hidden: true, label: "Pipelines", icon: "Kanban", group: "Sales", anyOf: ["contacts.read_all", "contacts.read_own"], status: "live", phase: 2, description: "Pipelines kanban con cambios de etapa automáticos." },
  { slug: "calendars", label: "Calendarios", icon: "CalendarDays", group: "Sales", anyOf: ["call_outcomes.report", "appointments.book", "calendars.manage"], status: "live", phase: 2, description: "Disponibilidad del equipo, calendarios round-robin y links públicos para agendar." },
  { slug: "appointments", label: "Citas", icon: "PhoneCall", group: "Sales", anyOf: ["call_outcomes.report", "appointments.read_all", "appointments.book"], status: "live", phase: 2, description: "Llamadas, resultados pendientes y reporte post-llamada." },
  { slug: "follow-ups", hidden: true, label: "Seguimientos", icon: "Repeat", group: "Sales", anyOf: ["contacts.read_all", "contacts.read_own"], status: "live", phase: 2, description: "Seguimientos programados a partir de los resultados de llamadas." },
  { slug: "tasks", hidden: true, label: "Tareas", icon: "CheckSquare", group: "Sales", anyOf: [], status: "live", phase: 2, description: "Tu lista de tareas." },
  { slug: "sales-analytics", label: "Analítica de ventas", icon: "BarChart3", group: "Insights", anyOf: ["analytics.sales"], status: "live", phase: 3, description: "KPIs de asistencia, cierre y cobro por rep, equipo y oferta." },
  { slug: "marketing-analytics", label: "Analítica de marketing", icon: "Megaphone", group: "Insights", anyOf: ["analytics.marketing"], status: "live", phase: 3, description: "Atribución a ingresos, CAC, ROAS." },
  { slug: "leaderboards", label: "Ranking", icon: "Trophy", group: "Insights", anyOf: [], status: "live", phase: 3, description: "Rankings en tiempo real." },
  { slug: "reports", label: "Reportes", icon: "FileText", group: "Insights", anyOf: ["reports.read"], status: "live", phase: 3, description: "Reportes diarios, semanales y mensuales automáticos." },
  { slug: "revenue", label: "Ingresos", icon: "DollarSign", group: "Finance", anyOf: ["revenue.read"], status: "live", phase: 4, description: "Ingresos contratados vs. cobrados." },
  { slug: "commissions", label: "Comisiones", icon: "Percent", group: "Finance", anyOf: ["commissions.read_all", "commissions.read_own"], status: "live", phase: 4, description: "Comisiones estimadas, aprobadas y pagadas." },
  { slug: "team", label: "Equipo", icon: "UserCog", group: "Organization", anyOf: ["members.manage", "teams.manage"], status: "live", phase: 1, description: "Miembros, roles y acceso a ofertas." },
  { slug: "automations", label: "Automatizaciones", icon: "Workflow", group: "Organization", anyOf: ["automations.manage"], status: "live", phase: 5, description: "Reglas que se activan con eventos." },
  { slug: "integrations", label: "Integraciones", icon: "Plug", group: "Organization", anyOf: ["integrations.manage"], status: "live", phase: 5, description: "Anuncios, calendarios, pagos, mensajería." },
  { slug: "settings", label: "Configuración", icon: "Settings", group: "Organization", anyOf: ["org.manage", "workspaces.manage", "offers.manage", "audit.read"], status: "live", phase: 1, description: "Organización, espacios de trabajo, ofertas y registro de auditoría." },
];

export function visibleModules(perms: ReadonlySet<string>): NavModule[] {
  return MODULES.filter((m) => !m.hidden && (m.anyOf.length === 0 || m.anyOf.some((p) => perms.has(p))));
}

export const findModule = (slug: string) => MODULES.find((m) => m.slug === slug);
