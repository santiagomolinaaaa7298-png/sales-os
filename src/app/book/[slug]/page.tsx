import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { BookingWidget } from "./booking-widget";

type Info = { name: string; description: string | null; duration_minutes: number; organization: string; offer: string; max_days_ahead: number };

async function load(slug: string): Promise<Info | null> {
  if (!/^[a-z0-9][a-z0-9-]{2,59}$/.test(slug)) return null;
  const supabase = await createClient();
  const { data } = await supabase.rpc("public_calendar", { p_slug: slug });
  return (data as Info | null) ?? null;
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const info = await load((await params).slug);
  return { title: info ? `${info.name} · ${info.organization}` : "Agendar llamada", robots: { index: false } };
}

/** Public booking page. Anonymous visitors only ever see start times, never reps or other bookings. */
export default async function BookPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ ref?: string }> }) {
  const { slug } = await params;
  const { ref } = await searchParams;
  const info = await load(slug);
  if (!info) notFound();
  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-6 px-4 py-10">
      <header className="space-y-1">
        <p className="text-sm text-muted-foreground">{info.organization}</p>
        <h1 className="text-2xl font-semibold tracking-tight">{info.name}</h1>
        <p className="text-sm text-muted-foreground">{info.duration_minutes} min · {info.offer}</p>
        {info.description && <p className="whitespace-pre-line pt-2 text-sm">{info.description}</p>}
      </header>
      <BookingWidget slug={slug} maxDays={info.max_days_ahead} refCode={typeof ref === "string" ? ref.slice(0, 8) : undefined} />
    </main>
  );
}
