import { getAppContext } from "@/lib/auth/context";
import { visibleModules } from "@/lib/navigation";
import { Sidebar } from "@/components/shell/sidebar";
import { Topbar } from "@/components/shell/topbar";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getAppContext();
  const modules = visibleModules(ctx.permissions);
  return (
    <div className="flex h-screen overflow-hidden">
      <Sidebar modules={modules} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar orgs={ctx.orgs} org={ctx.org} email={ctx.user.email} modules={modules} />
        <main className="flex-1 overflow-y-auto p-6">{children}</main>
      </div>
    </div>
  );
}
