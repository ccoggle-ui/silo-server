// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect } from "react";

const TEXT_ENTRY_SELECTOR =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]';

/** True for a plain key press outside text fields and open dialogs or menus. */
export function isShortcutKeyPress(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) {
    return false;
  }
  if (event.target instanceof Element && event.target.closest(TEXT_ENTRY_SELECTOR)) {
    return false;
  }
  return !document.querySelector('[role="dialog"], [role="alertdialog"], [role="listbox"]');
}

/** Calls `onOpen` when `?` is pressed. */
export function useShortcutsHotkey(onOpen: () => void): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "?" && isShortcutKeyPress(event)) {
        event.preventDefault();
        onOpen();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onOpen]);
}

/** Dialogs open in the page body, which a fullscreen player would cover. */
export function leaveFullscreen(): void {
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  }
}
