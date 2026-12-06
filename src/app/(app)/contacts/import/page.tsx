import Link from "next/link";
import { redirect } from "next/navigation";
import { getAppContext } from "@/lib/auth/context";
import { getActiveOffers } from "@/lib/sales/data";
import { IMPORT_COLUMNS } from "@/lib/csv";
import { Card, CardContent, CardHeader, CardTitle, EmptyState } from "@/components/ui/card";
import { PageHeader } from "@/components/shell/page-header";
import { ImportForm } from "./import-form";

export default async function ImportPage() {
  const ctx = await getAppContext();
  if (!ctx.permissions.has("contacts.import")) redirect("/contacts?denied=import");
  const offers = await getActiveOffers(ctx.org.id);
  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="Import contacts" description="Upload a CSV. Each row creates a contact and an open deal at “New lead”. Duplicates (same email or phone) are skipped." />
      {offers.length === 0 ? <EmptyState title="No active offer" description="Create an offer in Settings first." /> : (
        <Card><CardContent className="pt-5"><ImportForm offers={offers.map((o) => ({ id: o.id, name: o.name }))} /></CardContent></Card>
      )}
      <Card>
        <CardHeader><CardTitle>Columns</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm text-muted-foreground">
          <p>First row must be the header. Only <code className="text-foreground">full_name</code> is required (also accepted: <code>name</code>, <code>nombre</code>). Unknown columns are ignored.</p>
          <p className="flex flex-wrap gap-1">{IMPORT_COLUMNS.map((c) => <code key={c} className="rounded bg-muted px-1.5 py-0.5 text-foreground">{c}</code>)}</p>
          <p><code>tags</code> are comma-separated inside the cell. <code>setter_email</code>/<code>closer_email</code> must belong to active team members. Max 2,000 rows / 2 MB per file. Comma or semicolon delimited.</p>
          <p><Link href="/contacts" className="underline">Back to contacts</Link></p>
        </CardContent>
      </Card>
    </div>
  );
}
