import Link from "next/link";
import { getAppContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { getMembers, nameOf } from "@/lib/sales/data";
import { createTask } from "@/lib/sales/actions";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Select } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState } from "@/components/ui/card";
import { DateTimeInput, LocalTime } from "@/components/ui/datetime";
import { PageHeader } from "@/components/shell/page-header";
import { RealtimeRefresh } from "@/components/realtime-refresh";
import { TaskToggle } from "./task-toggle";

const KIND: Record<string, string> = { manual: "", follow_up: "Seguimiento", rebook_no_show: "Reagendar" };

export default async function TasksPage({ searchParams }: { searchParams: Promise<{ who?: string; done?: string }> }) {
  const ctx = await getAppContext();
  const all = ctx.permissions.has("tasks.read_all");
  const { who = "me", done } = await searchParams;
  const supabase = await createClient();
  let q = supabase.from("tasks").select("id, title, due_at, status, source_kind, contact_id, assignee_id, completed_at")
    .eq("organization_id", ctx.org.id).order("due_at", { ascending: true, nullsFirst: false }).limit(300);
  if (!all || who === "me") q = q.eq("assignee_id", ctx.user.id);
  q = done === "1" ? q.eq("status", "done").order("completed_at", { ascending: false }) : q.eq("status", "open");
  const [{ data: tasks, error }, members] = await Promise.all([q, getMembers(ctx.org.id)]);
  if (error) throw new Error(error.message);
  const cids = [...new Set((tasks ?? []).flatMap((t) => (t.contact_id ? [t.contact_id] : [])))];
  const { data: contacts } = cids.length ? await supabase.from("contacts").select("id, full_name").in("id", cids) : { data: [] };
  const cname = new Map((contacts ?? []).map((c) => [c.id, c.full_name]));
  const now = Date.now();
  const tab = (label: string, params: Record<string, string>, active: boolean) => (
    <Link href={`?${new URLSearchParams(params)}`} className={`rounded-md px-3 py-1.5 ${active ? "bg-muted font-medium" : "text-muted-foreground hover:bg-muted"}`}>{label}</Link>
  );

  return (
    <div className="space-y-6">
      <RealtimeRefresh table="tasks" orgId={ctx.org.id} />
      <PageHeader title="Tareas" description="Las tareas de seguimiento y reagendamiento se crean automáticamente desde los reportes de llamada.">
        <div className="flex gap-1 text-sm">
          {tab("Abiertas", { who }, done !== "1")}{tab("Hechas", { who, done: "1" }, done === "1")}
          {all && <>{tab("Mías", { who: "me", ...(done ? { done } : {}) }, who === "me")}{tab("Todos", { who: "all", ...(done ? { done } : {}) }, who === "all")}</>}
        </div>
      </PageHeader>

      <Card><CardContent className="pt-5">
        <ActionForm action={createTask} resetOnSuccess className="flex flex-wrap gap-2">
          <Input name="title" placeholder="Nueva tarea…" required maxLength={200} className="max-w-sm" aria-label="Título de la tarea" />
          <div className="w-52"><DateTimeInput name="due_at" /></div>
          {all && <Select name="assignee" defaultValue={ctx.user.id} aria-label="Responsable">{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select>}
          <SubmitButton pendingText="Agregando…">Agregar tarea</SubmitButton>
        </ActionForm>
      </CardContent></Card>

      {(tasks ?? []).length === 0 ? <EmptyState title={done === "1" ? "Aún no hay nada completado" : "No hay tareas abiertas"} /> : (
        <Card>
          <CardHeader className="sr-only"><CardTitle>Tareas</CardTitle></CardHeader>
          <CardContent className="divide-y divide-border p-0">
            {(tasks ?? []).map((t) => {
              const overdue = t.status === "open" && t.due_at && new Date(t.due_at).getTime() < now;
              return (
                <div key={t.id} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
                  <TaskToggle id={t.id} done={t.status === "done"} />
                  <div className="min-w-48 flex-1">
                    <div className={t.status === "done" ? "text-muted-foreground line-through" : ""}>{t.title}</div>
                    <div className="text-xs text-muted-foreground">
                      {t.contact_id && <Link href={`/contacts/${t.contact_id}`} className="hover:underline">{cname.get(t.contact_id) ?? "Contacto"}</Link>}
                      {who === "all" && <> · {nameOf(members, t.assignee_id)}</>}
                    </div>
                  </div>
                  {KIND[t.source_kind] && <Badge>{KIND[t.source_kind]}</Badge>}
                  {t.due_at && <span className={`text-xs ${overdue ? "font-medium text-destructive" : "text-muted-foreground"}`}><LocalTime iso={t.due_at} /></span>}
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
