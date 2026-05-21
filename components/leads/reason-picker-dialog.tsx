"use client";
import * as React from "react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

// A tiny modal for capturing "why" when an admin moves a lead to the Recycle
// Bin or sends one to the Sandbox. Presents a fixed set of preset reasons and
// always lets the user fall back to a free-form custom reason. Designed to be
// reused by both flows — call sites just hand it their preset list, a title,
// and an onConfirm(reason) callback.

export type ReasonPickerProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  presets: readonly string[];
  /** Submit button label, e.g. "Move to Recycle Bin" or "Send to Sandbox". */
  confirmLabel: string;
  /** Default preset to pre-select when the modal opens. Pass undefined to start unselected. */
  defaultPreset?: string;
  /** Fires with the final trimmed reason. Empty string is allowed only if the
   *  user explicitly clears all selections — most call sites should require
   *  a non-empty reason via `requireReason`. */
  onConfirm: (reason: string) => void;
  /** When true, the confirm button stays disabled until the user picks a preset
   *  or types a non-empty custom reason. Default: true. */
  requireReason?: boolean;
  /** Optional supplementary line shown above the picker (e.g. lead count). */
  contextLine?: string;
};

export function ReasonPickerDialog({
  open,
  onOpenChange,
  title,
  description,
  presets,
  confirmLabel,
  defaultPreset,
  onConfirm,
  requireReason = true,
  contextLine,
}: ReasonPickerProps) {
  const [selected, setSelected] = React.useState<string | null>(defaultPreset ?? null);
  const [custom, setCustom] = React.useState("");

  // Reset state when the modal reopens for a different lead/batch.
  React.useEffect(() => {
    if (open) {
      setSelected(defaultPreset ?? null);
      setCustom("");
    }
  }, [open, defaultPreset]);

  const isOther = selected === "Other";
  const finalReason = isOther ? custom.trim() : (selected ?? "").trim();
  const disabled = requireReason && finalReason.length === 0;

  const submit = () => {
    if (disabled) return;
    onConfirm(finalReason);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>

        {contextLine && (
          <div className="text-xs text-muted-foreground -mt-1">{contextLine}</div>
        )}

        <div className="space-y-1.5 max-h-[280px] overflow-y-auto pr-1">
          {presets.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setSelected(p)}
              className={cn(
                "w-full text-left px-3 py-2 rounded-md border text-sm transition-colors",
                selected === p
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border hover:bg-accent text-foreground",
              )}
            >
              {p}
            </button>
          ))}
        </div>

        {isOther && (
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">
              Custom reason
            </label>
            <Input
              autoFocus
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              placeholder="e.g. Out of geography, budget too small, off-pattern…"
              onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
            />
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={disabled} onClick={submit}>
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
