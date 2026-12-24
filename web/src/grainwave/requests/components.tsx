// SPDX-License-Identifier: AGPL-3.0-or-later
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Badge } from "@/components/ui/badge";
import { useT } from "@/i18n";
import { cn } from "@/lib/utils";
import type { Cancellation } from "./client";
import { CANCELLING_LABEL, CONFIRM_TEXT, cancellationNote } from "./rules";

/** Takes the state badge's place while a cancel runs, whatever Silo says. */
export function CancellingBadge() {
  return <Badge variant="secondary">{CANCELLING_LABEL}</Badge>;
}

export function CancelNote({
  record,
  stillActive,
  className,
}: {
  record: Cancellation | undefined;
  stillActive: boolean;
  className?: string;
}) {
  const note = cancellationNote(record, stillActive);
  return note ? (
    <p className={cn("text-muted-foreground text-xs leading-snug", className)}>{note}</p>
  ) : null;
}

/** Confirms stopping a request that has already been sent. */
export function StopRequestDialog<T>({
  target,
  onClose,
  onConfirm,
}: {
  /** The request waiting for confirmation; null closes the dialog. */
  target: T | null;
  onClose: () => void;
  onConfirm: (target: T) => void;
}) {
  const t = useT();
  return (
    <ConfirmDialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("web.requests.cancel.title")}
      description={CONFIRM_TEXT}
      confirmLabel={t("web.requests.cancel.action")}
      cancelLabel={t("web.requests.cancel.keep")}
      variant="destructive"
      onConfirm={() => {
        if (target !== null) onConfirm(target);
      }}
    />
  );
}
