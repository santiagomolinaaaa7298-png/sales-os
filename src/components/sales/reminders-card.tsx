import Link from "next/link";
import type { Reminders } from "@/lib/sales/data";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LocalTime } from "@/components/ui/datetime";

export function RemindersCard({ r }: { r: Reminders }) {
  const empty = !r.pendingReports.length && !r.upcomingCalls.length && !r.overdueTasks && !r.dueSoonTasks;
  return (
    <Card>
      <CardHeader><CardTitle>Your reminders</CardTitle></CardHeader>
      <CardContent className="space-y-4 text-sm">
        {empty && <p className="text-muted-foreground">Nothing pending. Calls in the next 24 h, unreported calls and due tasks show up here.</p>}
        {r.pendingReports.length > 0 && (
          <section>
            <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-destructive">Report these calls ({r.pendingReports.length})</h3>
            <ul className="space-y-1">{r.pendingReports.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3">
                <Link href={`/contacts/${a.contactId}`} className="hover:underline">{r.names[a.contactId] ?? "Contact"}</Link>
                <span className="flex items-center gap-3 text-xs text-muted-foreground">ended <LocalTime iso={a.endsAt} mode="relative" />
                  <Link href={`/appointments/${a.id}/report`} className="rounded-md bg-primary px-2 py-1 text-primary-foreground">Report</Link></span>
              </li>))}
            </ul>
          </section>
        )}
        {r.upcomingCalls.length > 0 && (
          <section>
            <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Calls in the next 24 h</h3>
            <ul className="space-y-1">{r.upcomingCalls.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3">
                <Link href={`/contacts/${a.contactId}`} className="hover:underline">{r.names[a.contactId] ?? "Contact"}</Link>
                <span className="flex items-center gap-3 text-xs text-muted-foreground"><LocalTime iso={a.startsAt} />
                  {a.meetingUrl && <a href={a.meetingUrl} target="_blank" rel="noopener noreferrer" className="underline">Join</a>}</span>
              </li>))}
            </ul>
          </section>
        )}
        {(r.overdueTasks > 0 || r.dueSoonTasks > 0) && (
          <Link href="/tasks" className="block hover:underline">
            {r.overdueTasks > 0 && <span className="font-medium text-destructive">{r.overdueTasks} overdue task{r.overdueTasks > 1 ? "s" : ""}</span>}
            {r.overdueTasks > 0 && r.dueSoonTasks > 0 && " · "}
            {r.dueSoonTasks > 0 && <span>{r.dueSoonTasks} due in the next 24 h</span>}
          </Link>
        )}
      </CardContent>
    </Card>
  );
}
