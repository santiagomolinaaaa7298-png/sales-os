"use client";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

export function CopyLink({ url }: { url: string }) {
  return (
    <Button type="button" size="sm" variant="ghost" onClick={async () => {
      try { await navigator.clipboard.writeText(url); toast.success("Link copied"); } catch { toast.error("Copy failed — select the link instead"); }
    }}>Copy link</Button>
  );
}
