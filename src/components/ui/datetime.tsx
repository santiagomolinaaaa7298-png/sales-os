"use client";
import { useState } from "react";
import { Input } from "./input";

const pad = (n: number) => String(n).padStart(2, "0");
const toLocalValue = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** datetime-local in the user's timezone; submits an ISO-8601 UTC string under `name`. */
export function DateTimeInput({ name, required, defaultDate, id, min }: { name: string; required?: boolean; defaultDate?: Date; id?: string; min?: "now" }) {
  const [v, setV] = useState(defaultDate ? toLocalValue(defaultDate) : "");
  const iso = v ? new Date(v).toISOString() : "";
  return (
    <>
      <Input id={id} type="datetime-local" value={v} required={required} onChange={(e) => setV(e.target.value)}
        min={min === "now" ? toLocalValue(new Date()) : undefined} />
      <input type="hidden" name={name} value={iso} />
    </>
  );
}

/** Renders a timestamp in the viewer's timezone. */
export function LocalTime({ iso, mode = "datetime" }: { iso: string; mode?: "datetime" | "date" | "relative" }) {
  const d = new Date(iso);
  let text: string;
  if (mode === "date") text = d.toLocaleDateString(undefined, { dateStyle: "medium" });
  else if (mode === "relative") {
    const mins = Math.round((d.getTime() - Date.now()) / 60000);
    const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
    text = Math.abs(mins) < 60 ? rtf.format(mins, "minute") : Math.abs(mins) < 1440 ? rtf.format(Math.round(mins / 60), "hour") : rtf.format(Math.round(mins / 1440), "day");
  } else text = d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  return <time dateTime={iso} suppressHydrationWarning>{text}</time>;
}
