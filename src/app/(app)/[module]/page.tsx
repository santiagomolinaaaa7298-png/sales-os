import { notFound, redirect } from "next/navigation";
import { getAppContext } from "@/lib/auth/context";
import { findModule, visibleModules } from "@/lib/navigation";
import { EmptyState } from "@/components/ui/card";
import { PageHeader } from "@/components/shell/page-header";

/** Honest placeholder for modules scheduled in later phases. Live modules have their own routes. */
export default async function ModulePage({ params }: { params: Promise<{ module: string }> }) {
  const { module } = await params;
  const mod = findModule(module);
  if (!mod || mod.status === "live") notFound();
  const ctx = await getAppContext();
  if (!visibleModules(ctx.permissions).includes(mod)) redirect("/overview?denied=" + module);
  return (
    <div>
      <PageHeader title={mod.label} description={mod.description} />
      <EmptyState title={`Programado para la Fase ${mod.phase}`}
        description="Este módulo aún no está construido. Su modelo de datos y permisos están planeados en ROADMAP.md; nada aquí es simulado." />
    </div>
  );
}
