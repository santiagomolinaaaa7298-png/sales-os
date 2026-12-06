import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { createOrganization } from "@/lib/orgs/actions";

export default async function Onboarding() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-md space-y-6">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold">Set up your organization</h1>
          <p className="text-sm text-muted-foreground">
            You&apos;ll be its Business Owner. If a teammate already uses Sales OS, ask them to add you instead.
          </p>
        </div>
        <ActionForm action={createOrganization} className="space-y-4">
          <div className="space-y-1.5"><Label htmlFor="name">Organization name</Label>
            <Input id="name" name="name" placeholder="Acme Acquisitions" required /></div>
          <div className="space-y-1.5"><Label htmlFor="slug">URL slug (optional)</Label>
            <Input id="slug" name="slug" placeholder="acme" /></div>
          <div className="space-y-1.5"><Label htmlFor="offer">First offer (optional)</Label>
            <Input id="offer" name="offer" placeholder="Elite Coaching Program" /></div>
          <SubmitButton className="w-full" pendingText="Creating…">Create organization</SubmitButton>
        </ActionForm>
      </div>
    </div>
  );
}
