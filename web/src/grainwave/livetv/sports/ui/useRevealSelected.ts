// SPDX-License-Identifier: AGPL-3.0-or-later
import { useLayoutEffect, useRef } from "react";

/** Keeps the pressed or selected button of a sideways list on screen. */
export function useRevealSelected<T extends HTMLElement = HTMLDivElement>(selected: string) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const reveal = () => {
      const list = ref.current;
      const button = list?.querySelector<HTMLElement>(
        '[aria-pressed="true"], [aria-selected="true"]',
      );
      if (list && button) {
        list.scrollLeft = button.offsetLeft - (list.clientWidth - button.offsetWidth) / 2;
      }
    };
    reveal();
    window.addEventListener("resize", reveal);
    return () => window.removeEventListener("resize", reveal);
  }, [selected]);
  return ref;
}
