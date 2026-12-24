import { Ban, Check, Loader2, RefreshCw, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { MediaRequest } from "@/api/types";
import { Button } from "@/components/ui/button";
import { useT, type MessageKey } from "@/i18n";
import { requestQueueActions, type RequestQueueAction } from "./requestQueueModel";

/** Runs a queue action; decline and cancel ask for an optional reason first. */
export interface RequestQueueActionHandlers {
  run: (action: RequestQueueAction, request: MediaRequest) => void;
  /** The action for this request that is on its way to the server, if any. */
  busyAction: (id: string) => RequestQueueAction | undefined;
  /** Every action waits, as while a bulk action runs. */
  locked: boolean;
  /** Whether the plugin is cancelling this request. */
  isCancelling: (id: string) => boolean;
  /** Whether it is a sent request the plugin can cancel. */
  canStop: (request: MediaRequest) => boolean;
}

const ACTIONS: Record<
  RequestQueueAction,
  { label: MessageKey; icon: LucideIcon; variant: "default" | "outline" }
> = {
  approve: { label: "web.admin.requests.action.approve", icon: Check, variant: "default" },
  decline: { label: "web.admin.requests.action.decline", icon: X, variant: "outline" },
  retry: { label: "common.retry", icon: RefreshCw, variant: "default" },
  cancel: { label: "web.admin.requests.action.cancel", icon: Ban, variant: "outline" },
};

/** The actions a request allows in the queue; none for one that is done. */
export function RequestActionButtons({
  request,
  handlers,
}: {
  request: MediaRequest;
  handlers: RequestQueueActionHandlers;
}) {
  const t = useT();
  // Nothing while the plugin cancels it: Retry would undo the cancel.
  if (handlers.isCancelling(request.id)) return null;
  const allowed = requestQueueActions(request);
  // A sent request Silo can no longer withdraw is cancelled through the plugin.
  const actions: RequestQueueAction[] =
    allowed.length === 0 && handlers.canStop(request) ? ["cancel"] : allowed;
  if (actions.length === 0) return null;
  const running = handlers.busyAction(request.id);
  const disabled = handlers.locked || running !== undefined;
  return (
    <div className="flex flex-wrap gap-2">
      {actions.map((action) => {
        const { icon: Icon, variant } = ACTIONS[action];
        const label = t(ACTIONS[action].label);
        const isRunning = action === running;
        return (
          <Button
            key={action}
            size="sm"
            variant={variant}
            disabled={disabled}
            aria-label={t("web.admin.requests.action.ariaLabel", {
              action: label,
              title: request.title,
            })}
            aria-busy={isRunning || undefined}
            onClick={() => handlers.run(action, request)}
          >
            {isRunning ? (
              <Loader2 aria-hidden="true" className="animate-spin" />
            ) : (
              <Icon aria-hidden="true" />
            )}
            {label}
          </Button>
        );
      })}
    </div>
  );
}
