import { getAppContext } from "@/lib/auth/context";
import { visibleModules } from "@/lib/navigation";
import { Sidebar } from "@/components/shell/sidebar";
import { Topbar } from "@/components/shell/topbar";
import { getMyReminders } from "@/lib/sales/data";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getAppContext();
  const modules = visibleModules(ctx.permissions);
  const sales = ctx.permissions.has("contacts.read_all") || ctx.permissions.has("contacts.read_own");
  const reminders = sales ? (await getMyReminders(ctx)).total : null;
  return (
    <div className="flex h-screen overflow-hidden">
      <Sidebar modules={modules} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar orgs={ctx.orgs} org={ctx.org} email={ctx.user.email} modules={modules} reminders={reminders} canCreateOrg={ctx.canCreateOrg} />
        <main className="flex-1 overflow-y-auto p-6">{children}</main>
      </div>
    </div>
  );
}
