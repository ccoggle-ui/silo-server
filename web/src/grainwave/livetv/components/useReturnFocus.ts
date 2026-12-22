// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo, useRef } from "react";

/**
 * Radix returns focus only to a dialog's own trigger, so a dialog opened from
 * state leaves keyboard focus nowhere when it closes. Spread these on its
 * content to send focus back to whatever opened it.
 */
export function useReturnFocus() {
  const openerRef = useRef<HTMLElement | null>(null);
  return useMemo(
    () => ({
      onOpenAutoFocus: () => {
        const active = document.activeElement;
        openerRef.current = active instanceof HTMLElement ? active : null;
      },
      onCloseAutoFocus: (event: Event) => {
        event.preventDefault();
        openerRef.current?.focus({ preventScroll: true });
      },
    }),
    [],
  );
}
