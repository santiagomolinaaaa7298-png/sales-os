import Link from "next/link";
import { redirect } from "next/navigation";
import { getAppContext } from "@/lib/auth/context";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/shell/page-header";
import { createOrganization } from "@/lib/orgs/actions";

export default async function NewOrganization() {
  const ctx = await getAppContext();
  if (!ctx.canCreateOrg) redirect("/overview?denied=org.create");
  return (
    <div className="max-w-xl space-y-6">
      <PageHeader title="New organization"
        description="A separate business with its own contacts, pipelines, calls, revenue, commissions, reports, integrations and team. Nothing is shared with your other organizations." />
      <Card>
        <CardHeader><CardTitle>Organization details</CardTitle>
          <p className="text-xs text-muted-foreground">You&apos;ll be its Super Admin. Add its team afterwards from Team Management.</p></CardHeader>
        <CardContent>
          <ActionForm action={createOrganization} className="space-y-4">
            <div className="space-y-1.5"><Label htmlFor="name">Organization name</Label>
              <Input id="name" name="name" placeholder="Acme Acquisitions" required /></div>
            <div className="space-y-1.5"><Label htmlFor="slug">URL slug (optional)</Label>
              <Input id="slug" name="slug" placeholder="acme" /></div>
            <div className="space-y-1.5"><Label htmlFor="offer">First offer (optional)</Label>
              <Input id="offer" name="offer" placeholder="Elite Coaching Program" /></div>
            <div className="flex items-center gap-3">
              <SubmitButton pendingText="Creating…">Create and switch</SubmitButton>
              <Link href="/settings" className="text-sm text-muted-foreground hover:underline">Cancel</Link>
            </div>
          </ActionForm>
        </CardContent>
      </Card>
    </div>
  );
}
