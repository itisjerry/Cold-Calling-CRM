"use client";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Phone, Minimize2, Maximize2, ExternalLink, X } from "lucide-react";
import { cn } from "@/lib/utils";

const SOFTPHONE_URL = "https://phone.cloudtalk.io";

/**
 * Floating CloudTalk Phone (the official browser softphone) embedded as an iframe.
 * The agent signs into CloudTalk inside the iframe once; after that, click-to-call
 * triggered from Helio will ring INSIDE this panel.
 *
 * Note: CloudTalk requires microphone permission for the embedded iframe.
 */
export function SoftphonePanel() {
  // When the native (Depth-2) softphone is enabled, hide the iframe panel.
  if (process.env.NEXT_PUBLIC_SOFTPHONE_ENABLED === "true") return null;
  return <SoftphoneIframe />;
}

function SoftphoneIframe() {
  const [open, setOpen] = React.useState(false);
  const [collapsed, setCollapsed] = React.useState(false);

  if (!open) {
    return (
      <Button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed bottom-4 right-4 z-40 shadow-lg bg-gradient-to-r from-primary to-indigo-500"
        size="lg"
      >
        <Phone className="h-4 w-4 mr-1.5" /> Open softphone
      </Button>
    );
  }

  return (
    <div
      className={cn(
        "fixed bottom-4 right-4 z-40 rounded-xl border bg-card shadow-2xl overflow-hidden flex flex-col",
        collapsed ? "w-72 h-12" : "w-[380px] h-[600px] max-h-[85vh]",
      )}
    >
      <div className="flex items-center justify-between px-3 h-10 border-b bg-muted/40 shrink-0">
        <div className="flex items-center gap-1.5 text-xs font-medium">
          <Phone className="h-3.5 w-3.5" /> CloudTalk Phone
        </div>
        <div className="flex items-center gap-0.5">
          <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => setCollapsed(!collapsed)}>
            {collapsed ? <Maximize2 className="h-3.5 w-3.5" /> : <Minimize2 className="h-3.5 w-3.5" />}
          </Button>
          <Button size="icon" variant="ghost" className="h-7 w-7" asChild>
            <a href={SOFTPHONE_URL} target="_blank" rel="noreferrer" title="Open in new tab">
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </Button>
          <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => setOpen(false)}>
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
      {!collapsed && (
        <iframe
          src={SOFTPHONE_URL}
          allow="microphone; autoplay; clipboard-read; clipboard-write"
          className="flex-1 w-full border-0 bg-background"
          title="CloudTalk Phone"
        />
      )}
    </div>
  );
}
