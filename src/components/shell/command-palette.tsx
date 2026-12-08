"use client";
import { Command } from "cmdk";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import { Search } from "lucide-react";
import type { NavModule } from "@/lib/navigation";
import { ModuleIcon } from "./icon";

export function CommandPalette({ modules }: { modules: NavModule[] }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const { resolvedTheme, setTheme } = useTheme();

  useEffect(() => {
    let lastG = 0;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setOpen((o) => !o); return; }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      // "g" then a key: g o = overview, g t = team, g s = settings
      if (e.key === "g") { lastG = Date.now(); return; }
      if (Date.now() - lastG < 800) {
        const map: Record<string, string> = { o: "/overview", t: "/team", s: "/settings" };
        if (map[e.key]) { router.push(map[e.key]); lastG = 0; }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);

  const go = (href: string) => { setOpen(false); router.push(href); };

  return (
    <>
      <button onClick={() => setOpen(true)}
        className="flex h-8 w-64 items-center gap-2 rounded-md border border-border px-2.5 text-sm text-muted-foreground hover:bg-muted">
        <Search className="h-3.5 w-3.5" /> Buscar o ir a…
        <kbd className="ml-auto rounded border border-border px-1 text-[10px]">⌘K</kbd>
      </button>
      <Command.Dialog open={open} onOpenChange={setOpen} label="Paleta de comandos"
        overlayClassName="fixed inset-0 z-40 bg-black/40"
        contentClassName="fixed left-1/2 top-24 z-50 w-full max-w-lg -translate-x-1/2 overflow-hidden rounded-lg border border-border bg-card shadow-2xl">
        <Command.Input placeholder="Escribe un comando o módulo…" className="h-11 w-full border-b border-border bg-transparent px-4 text-sm outline-none" />
        <Command.List className="max-h-80 overflow-y-auto p-1">
          <Command.Empty className="p-4 text-sm text-muted-foreground">Sin resultados.</Command.Empty>
          <Command.Group heading="Navegar" className="text-xs text-muted-foreground [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5">
            {modules.map((m) => (
              <Command.Item key={m.slug} value={m.label} onSelect={() => go(`/${m.slug}`)}
                className="flex cursor-pointer items-center gap-2 rounded px-2 py-2 text-sm text-foreground data-[selected=true]:bg-muted">
                <ModuleIcon name={m.icon} className="h-4 w-4" /> {m.label}
                {m.status === "planned" && <span className="ml-auto text-[10px] text-muted-foreground">Fase {m.phase}</span>}
              </Command.Item>
            ))}
          </Command.Group>
          <Command.Group heading="Acciones" className="text-xs text-muted-foreground [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5">
            <Command.Item onSelect={() => { setTheme(resolvedTheme === "dark" ? "light" : "dark"); setOpen(false); }}
              className="cursor-pointer rounded px-2 py-2 text-sm text-foreground data-[selected=true]:bg-muted">Cambiar tema</Command.Item>
          </Command.Group>
        </Command.List>
      </Command.Dialog>
    </>
  );
}
