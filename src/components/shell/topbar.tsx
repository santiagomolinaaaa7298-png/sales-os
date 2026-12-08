"use client";
import { useTransition } from "react";
import { useTheme } from "next-themes";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Bell, LogOut, Moon, Sun } from "lucide-react";
import type { NavModule } from "@/lib/navigation";
import type { OrgSummary } from "@/lib/auth/context";
import { ROLE_LABELS } from "@/lib/auth/roles";
import { switchOrganization } from "@/lib/orgs/actions";
import { signOut } from "@/app/(auth)/actions";
import { Select } from "@/components/ui/input";
import { CommandPalette } from "./command-palette";

export function Topbar({ orgs, org, email, modules, reminders = null, canCreateOrg = false }: { orgs: OrgSummary[]; org: OrgSummary; email: string; modules: NavModule[]; reminders?: number | null; canCreateOrg?: boolean }) {
  const { resolvedTheme, setTheme } = useTheme();
  const [pending, start] = useTransition();
  const router = useRouter();
  const pathname = usePathname();
  return (
    <header className="flex h-12 items-center gap-3 border-b border-border px-4">
      <Select aria-label="Organización" value={org.id} disabled={pending || (orgs.length < 2 && !canCreateOrg)}
        onChange={(e) => {
          const v = e.target.value;
          if (v === "__new") { e.target.value = org.id; router.push("/organizations/new"); return; }
          start(() => switchOrganization(v, pathname));
        }} className="max-w-56">
        {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        {canCreateOrg && <option value="__new">+ Nueva organización…</option>}
      </Select>
      <span className="hidden text-xs text-muted-foreground sm:inline">{ROLE_LABELS[org.role]}</span>
      <div className="ml-auto flex items-center gap-2">
        <CommandPalette modules={modules} />
        {reminders !== null && (
          <Link href="/overview" aria-label={`Recordatorios: ${reminders}`} title="Llamadas sin reportar, tareas vencidas y llamadas en las próximas 2 h"
            className="relative rounded p-1.5 text-muted-foreground hover:bg-muted">
            <Bell className="h-4 w-4" />
            {reminders > 0 && <span className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-destructive px-1 text-center text-[10px] font-semibold leading-4 text-white">{reminders > 99 ? "99+" : reminders}</span>}
          </Link>
        )}
        <button aria-label="Cambiar tema" className="rounded p-1.5 text-muted-foreground hover:bg-muted"
          onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}>
          <Sun className="hidden h-4 w-4 dark:block" /><Moon className="h-4 w-4 dark:hidden" />
        </button>
        <span className="hidden text-xs text-muted-foreground lg:inline">{email}</span>
        <form action={signOut}>
          <button aria-label="Cerrar sesión" title="Cerrar sesión" className="rounded p-1.5 text-muted-foreground hover:bg-muted"><LogOut className="h-4 w-4" /></button>
        </form>
      </div>
    </header>
  );
}
