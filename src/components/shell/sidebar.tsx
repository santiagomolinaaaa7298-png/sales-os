"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import type { NavModule } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { ModuleIcon } from "./icon";

const GROUPS: NavModule["group"][] = ["Workspace", "Sales", "Insights", "Finance", "Organization"];
const GROUP_LABELS: Record<NavModule["group"], string> = {
  Workspace: "Espacio de trabajo", Sales: "Ventas", Insights: "Análisis", Finance: "Finanzas", Organization: "Organización",
};

export function Sidebar({ modules }: { modules: NavModule[] }) {
  const path = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  // UI preference only (not business data) — fine to keep in localStorage.
  useEffect(() => setCollapsed(localStorage.getItem("sos.sidebar") === "1"), []);
  const toggle = () => setCollapsed((c) => { localStorage.setItem("sos.sidebar", c ? "0" : "1"); return !c; });

  return (
    <aside className={cn("hidden shrink-0 flex-col border-r border-border bg-sidebar transition-[width] md:flex", collapsed ? "w-14" : "w-60")}>
      <div className="flex h-12 items-center justify-between px-3">
        {!collapsed && <span className="text-sm font-semibold tracking-tight">Sales OS</span>}
        <button onClick={toggle} className="rounded p-1.5 text-muted-foreground hover:bg-muted" aria-label={collapsed ? "Expandir menú" : "Contraer menú"}>
          {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
        </button>
      </div>
      <nav className="flex-1 space-y-4 overflow-y-auto px-2 pb-4" aria-label="Principal">
        {GROUPS.map((g) => {
          const items = modules.filter((m) => m.group === g);
          if (!items.length) return null;
          return (
            <div key={g} className="space-y-0.5">
              {!collapsed && <div className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{GROUP_LABELS[g]}</div>}
              {items.map((m) => {
                const active = path === `/${m.slug}` || path.startsWith(`/${m.slug}/`);
                return (
                  <Link key={m.slug} href={`/${m.slug}`} title={m.label} aria-current={active ? "page" : undefined}
                    className={cn("flex h-8 items-center gap-2.5 rounded-md px-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground",
                      active && "bg-muted font-medium text-foreground", collapsed && "justify-center")}>
                    <ModuleIcon name={m.icon} className="h-4 w-4 shrink-0" />
                    {!collapsed && <span className="truncate">{m.label}</span>}
                    {!collapsed && m.status === "planned" && <span className="ml-auto text-[10px] text-muted-foreground/70">P{m.phase}</span>}
                  </Link>
                );
              })}
            </div>
          );
        })}
      </nav>
    </aside>
  );
}
