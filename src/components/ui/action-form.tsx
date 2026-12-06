"use client";
import { useActionState, useEffect, useRef } from "react";
import { toast } from "sonner";
import type { ActionResult } from "@/lib/actions";

/** Form wrapper that runs a server action and reports the result as a toast. */
export function ActionForm({
  action, children, className, resetOnSuccess = false,
}: {
  action: (prev: ActionResult | null, fd: FormData) => Promise<ActionResult>;
  children: React.ReactNode;
  className?: string;
  resetOnSuccess?: boolean;
}) {
  const [state, run] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!state) return;
    if (state.ok) {
      if (state.message) toast.success(state.message);
      if (resetOnSuccess) ref.current?.reset();
    } else toast.error(state.error);
  }, [state, resetOnSuccess]);
  return <form ref={ref} action={run} className={className}>{children}</form>;
}
