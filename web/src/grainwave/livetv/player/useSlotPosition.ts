// SPDX-License-Identifier: AGPL-3.0-or-later
import { useLayoutEffect, useState } from "react";

export interface SlotPosition {
  top: number;
  left: number;
  width: number;
  height: number;
}

/**
 * Where `slot` sits in the document, in physical pixels.
 *
 * Layout offsets rather than `getBoundingClientRect`: they ignore scrolling, so an absolutely
 * positioned overlay scrolls with the page on its own, and they ignore the transform that slides
 * the page while the sidebar collapses, which the overlay repeats with `follows-sidebar-collapse`.
 */
function measureSlot(slot: HTMLElement): SlotPosition {
  let top = 0;
  let left = 0;
  let element: Element | null = slot;
  while (element instanceof HTMLElement) {
    top += element.offsetTop;
    left += element.offsetLeft;
    element = element.offsetParent;
    if (element) {
      top += element.clientTop;
      left += element.clientLeft;
    }
  }
  return { top, left, width: slot.offsetWidth, height: slot.offsetHeight };
}

/** Tracks `slot` so an overlay outside its subtree can cover it. Measures before the first paint. */
export function useSlotPosition(slot: HTMLElement | null): SlotPosition | null {
  const [position, setPosition] = useState<SlotPosition | null>(null);

  useLayoutEffect(() => {
    if (!slot) {
      return;
    }
    const measure = () => {
      const next = measureSlot(slot);
      setPosition((prev) =>
        prev?.top === next.top &&
        prev.left === next.left &&
        prev.width === next.width &&
        prev.height === next.height
          ? prev
          : next,
      );
    };
    measure();
    // Content above the slot can move it without resizing it, but that resizes the body.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(slot);
    observer?.observe(document.body);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [slot]);

  return slot ? position : null;
}
