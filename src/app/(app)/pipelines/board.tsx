"use client";
import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { moveOpportunity } from "@/lib/sales/actions";
import { cn } from "@/lib/utils";

export interface Card { id: string; contactId: string; name: string; stageId: string; value: number | null; version: number; closer: string | null; setter: string | null }
interface Stage { id: string; name: string; kind: string }

const TONE: Record<string, string> = { won: "text-emerald-600 dark:text-emerald-400", lost: "text-muted-foreground", disqualified: "text-muted-foreground", no_show: "text-amber-600 dark:text-amber-400" };

export function Board({ stages, cards: initial, currency, canMove }: { stages: Stage[]; cards: Card[]; currency: string; canMove: boolean }) {
  const [cards, setCards] = useState(initial);
  const [over, setOver] = useState<string | null>(null);
  const [, start] = useTransition();
  useEffect(() => setCards(initial), [initial]);
  const fmt = new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 0 });

  const move = (cardId: string, stageId: string) => {
    const card = cards.find((c) => c.id === cardId);
    if (!card || card.stageId === stageId) return;
    const prev = cards;
    setCards((cs) => cs.map((c) => (c.id === cardId ? { ...c, stageId } : c))); // optimistic
    start(async () => {
      const r = await moveOpportunity(cardId, stageId, card.version);
      if (r.ok) setCards((cs) => cs.map((c) => (c.id === cardId ? { ...c, version: r.version ?? c.version + 1 } : c)));
      else { setCards(prev); toast.error(r.error); }
    });
  };

  return (
    <div className="flex gap-3 overflow-x-auto pb-4">
      {stages.map((s) => {
        const col = cards.filter((c) => c.stageId === s.id);
        const total = col.reduce((n, c) => n + (c.value ?? 0), 0);
        return (
          <section key={s.id} aria-label={s.name}
            onDragOver={(e) => { if (canMove) { e.preventDefault(); setOver(s.id); } }}
            onDragLeave={() => setOver((o) => (o === s.id ? null : o))}
            onDrop={(e) => { e.preventDefault(); setOver(null); move(e.dataTransfer.getData("text/plain"), s.id); }}
            className={cn("flex w-64 shrink-0 flex-col rounded-lg border border-border bg-muted/30", over === s.id && "ring-2 ring-ring")}>
            <header className="flex items-baseline justify-between px-3 py-2">
              <h2 className={cn("text-xs font-semibold uppercase tracking-wide", TONE[s.kind])}>{s.name}</h2>
              <span className="text-xs tabular-nums text-muted-foreground">{col.length}{total > 0 && ` · ${fmt.format(total)}`}</span>
            </header>
            <div className="flex min-h-24 flex-col gap-2 px-2 pb-2">
              {col.map((c) => (
                <article key={c.id} draggable={canMove} onDragStart={(e) => e.dataTransfer.setData("text/plain", c.id)}
                  className={cn("rounded-md border border-border bg-card p-2.5 text-sm shadow-sm", canMove && "cursor-grab active:cursor-grabbing")}>
                  <Link href={`/contacts/${c.contactId}`} className="font-medium hover:underline">{c.name}</Link>
                  <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                    {c.value != null && <span className="tabular-nums">{fmt.format(c.value)}</span>}
                    {c.setter && <span title="Setter">S·{c.setter}</span>}
                    {c.closer && <span title="Closer">C·{c.closer}</span>}
                  </div>
                  {canMove && (
                    <select aria-label={`Move ${c.name}`} value={c.stageId} onChange={(e) => move(c.id, e.target.value)}
                      className="mt-2 w-full rounded border border-border bg-background px-1 py-0.5 text-xs sm:hidden">
                      {stages.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </select>
                  )}
                </article>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
