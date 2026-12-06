import {
  BarChart3, CalendarDays, CheckSquare, DollarSign, FileText, Gauge, Kanban, LayoutDashboard,
  Megaphone, Percent, PhoneCall, Plug, Repeat, Settings, Target, Trophy, UserCog, Users, Workflow,
  type LucideIcon,
} from "lucide-react";

const ICONS: Record<string, LucideIcon> = {
  BarChart3, CalendarDays, CheckSquare, DollarSign, FileText, Gauge, Kanban, LayoutDashboard,
  Megaphone, Percent, PhoneCall, Plug, Repeat, Settings, Target, Trophy, UserCog, Users, Workflow,
};
export function ModuleIcon({ name, className }: { name: string; className?: string }) {
  const I = ICONS[name] ?? LayoutDashboard;
  return <I className={className} aria-hidden />;
}
