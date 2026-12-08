import { Badge } from "@/components/ui/card";

export type ApptState = "upcoming" | "pending_outcome" | "reported" | "cancelled" | "rescheduled";

/** "Pending outcome" is derived (scheduled + already ended) — mirrors v_pending_outcomes. */
export function apptState(a: { status: string; ends_at: string }): ApptState {
  if (a.status === "scheduled") return new Date(a.ends_at).getTime() <= Date.now() ? "pending_outcome" : "upcoming";
  return a.status as ApptState;
}

const LABEL: Record<ApptState, string> = {
  upcoming: "Próxima", pending_outcome: "Resultado pendiente", reported: "Reportada", cancelled: "Cancelada", rescheduled: "Reagendada",
};
const TONE: Record<ApptState, string> = {
  upcoming: "border-sky-500/40 text-sky-600 dark:text-sky-400",
  pending_outcome: "border-amber-500/50 text-amber-600 dark:text-amber-400",
  reported: "border-emerald-500/40 text-emerald-600 dark:text-emerald-400",
  cancelled: "", rescheduled: "",
};
export const StateBadge = ({ state }: { state: ApptState }) => <Badge className={TONE[state]}>{LABEL[state]}</Badge>;
