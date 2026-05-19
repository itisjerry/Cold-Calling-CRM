"use client";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Phone } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

type Props = {
  phone: string | null | undefined;
  leadId?: string | null;
  className?: string;
  size?: "default" | "sm" | "lg" | "icon";
  variant?: "default" | "outline" | "ghost" | "secondary";
  label?: string;
  showIcon?: boolean;
};

/**
 * One-click dial via CloudTalk. Rings the agent's CloudTalk Phone first
 * (desktop app, iframe in Call Mode, or browser softphone at phone.cloudtalk.io),
 * then bridges to the lead. Logs a "Dialing" history row so the timeline updates.
 */
export function CallButton({
  phone,
  leadId,
  className,
  size = "sm",
  variant = "default",
  label = "Call",
  showIcon = true,
}: Props) {
  const [busy, setBusy] = React.useState(false);

  const onClick = async (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (!phone) {
      toast.error("No phone number on this lead");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/cloudtalk/call", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, lead_id: leadId ?? undefined }),
      });
      const body = await res.json();
      if (!res.ok || !body?.ok) {
        throw new Error(body?.error || `Failed (${res.status})`);
      }
      toast.success("Calling…", {
        description: "Your CloudTalk Phone should be ringing now. Pick up to connect to the lead.",
      });
    } catch (err: any) {
      toast.error("Couldn't start call", { description: err?.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button
      type="button"
      onClick={onClick}
      disabled={busy || !phone}
      size={size}
      variant={variant}
      className={cn(className)}
      title={phone ? `Call ${phone} via CloudTalk` : "No phone number"}
    >
      {showIcon && <Phone className={cn("h-4 w-4", label && "mr-1.5")} />}
      {busy ? "Dialing…" : label}
    </Button>
  );
}
