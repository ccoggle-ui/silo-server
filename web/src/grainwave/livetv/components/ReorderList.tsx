// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { closestCenter, DndContext, type DragEndEvent, type UniqueIdentifier } from "@dnd-kit/core";
import { arrayMove, SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { defaultRangeExtractor, type Range, useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp, ArrowUpToLine, GripVertical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useGripDragSensors, useMotionSafeSortable } from "@/hooks/useSortableList";
import { cn } from "@/lib/utils";

const PAGE_STEP = 10;
const ROW_HEIGHT_PX = 52;

export interface ReorderItem {
  id: string;
  name: string;
  detail?: string;
  dimmed?: boolean;
  editing?: boolean;
}

export interface ReorderListProps<T extends ReorderItem> {
  items: readonly T[];
  /** Names the list for screen readers. */
  label: string;
  onReorder: (orderedIds: string[]) => void;
  /** Replaces the default name and detail display for a row (e.g. an inline rename input). */
  renderContent?: (item: T) => ReactNode;
  /** Extra controls at the end of each row. */
  renderActions?: (item: T) => ReactNode;
  /** Scrolls to a row and focuses its handle whenever a new object is passed. */
  focusRequest?: { id: string } | null;
  onDraggingChange?: (dragging: boolean) => void;
  disabled?: boolean;
  className?: string;
}

/**
 * A virtualised list whose rows move by dragging, with buttons, or with keys on the focused handle
 * (arrows, Page Up/Down, Home, End).
 */
export function ReorderList<T extends ReorderItem>({
  items,
  label,
  onReorder,
  renderContent,
  renderActions,
  focusRequest = null,
  onDraggingChange,
  disabled = false,
  className,
}: ReorderListProps<T>) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const movedIdRef = useRef<string | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [handledFocusRequest, setHandledFocusRequest] = useState(focusRequest);
  const sensors = useGripDragSensors();

  // The requested row must be mounted before the effect below can focus it.
  if (focusRequest !== handledFocusRequest) {
    setHandledFocusRequest(focusRequest);
    if (focusRequest) {
      setFocusedId(focusRequest.id);
    }
  }

  const ids = items.map((item) => item.id);
  const draggedIndex = draggedId === null ? -1 : ids.indexOf(draggedId);
  const focusedIndex = focusedId === null ? -1 : ids.indexOf(focusedId);

  // Keeps the dragged and the focused row mounted while they are scrolled out of view; without
  // them the drag or the keyboard focus would be lost.
  const rangeExtractor = useCallback(
    (range: Range) => {
      const pinned = [draggedIndex, focusedIndex].filter(
        (index) => index >= 0 && index < range.count,
      );
      return [...new Set([...pinned, ...defaultRangeExtractor(range)])].sort((a, b) => a - b);
    },
    [draggedIndex, focusedIndex],
  );

  const rowVirtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    getItemKey: (index) => items[index]?.id ?? index,
    estimateSize: () => ROW_HEIGHT_PX,
    overscan: 8,
    rangeExtractor,
  });

  useEffect(() => {
    const movedId = movedIdRef.current;
    if (movedId === null) {
      return;
    }
    movedIdRef.current = null;
    const index = items.findIndex((item) => item.id === movedId);
    if (index >= 0) {
      rowVirtualizer.scrollToIndex(index, { align: "auto" });
    }
  }, [items, rowVirtualizer]);

  useEffect(() => {
    const index = focusRequest ? items.findIndex((item) => item.id === focusRequest.id) : -1;
    if (!focusRequest || index < 0) {
      return;
    }
    rowVirtualizer.scrollToIndex(index, { align: "center" });
    const handles = scrollRef.current?.querySelectorAll<HTMLElement>("[data-reorder-handle]") ?? [];
    for (const handle of handles) {
      if (handle.dataset.reorderHandle === focusRequest.id) {
        handle.focus({ preventScroll: true });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new request moves focus, not every later change to the list
  }, [focusRequest]);

  const move = (from: number, to: number) => {
    const target = Math.min(Math.max(0, to), items.length - 1);
    const item = items[from];
    if (disabled || !item || target === from) {
      return;
    }
    movedIdRef.current = item.id;
    setAnnouncement(`${item.name} moved to position ${target + 1} of ${items.length}.`);
    onReorder(arrayMove(ids, from, target));
  };

  const handleGripKeyDown = (event: ReactKeyboardEvent, index: number) => {
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    const targets: Partial<Record<string, number>> = {
      ArrowUp: index - 1,
      ArrowDown: index + 1,
      PageUp: index - PAGE_STEP,
      PageDown: index + PAGE_STEP,
      Home: 0,
      End: items.length - 1,
    };
    const target = targets[event.key];
    if (target !== undefined) {
      event.preventDefault();
      move(index, target);
    }
  };

  const endDrag = () => {
    setDraggedId(null);
    onDraggingChange?.(false);
  };

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    endDrag();
    if (over) {
      move(ids.indexOf(String(active.id)), ids.indexOf(String(over.id)));
    }
  };

  const nameOf = (id: UniqueIdentifier) => items.find((item) => item.id === id)?.name ?? "Item";

  return (
    <>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        accessibility={{
          screenReaderInstructions: {
            draggable:
              "Press the up or down arrow to move by one place, Page Up or Page Down to move by ten, and Home or End to move to the top or bottom.",
          },
          announcements: {
            onDragStart: ({ active }) => `Picked up ${nameOf(active.id)}.`,
            onDragOver: () => undefined,
            // The list's own live region reports the new position.
            onDragEnd: () => undefined,
            onDragCancel: ({ active }) => `${nameOf(active.id)} was not moved.`,
          },
        }}
        onDragStart={({ active }) => {
          setDraggedId(String(active.id));
          onDraggingChange?.(true);
        }}
        onDragEnd={handleDragEnd}
        onDragCancel={endDrag}
      >
        <SortableContext items={ids} strategy={verticalListSortingStrategy} disabled={disabled}>
          <div
            ref={scrollRef}
            className={cn(
              "border-border/80 bg-card/45 @container/reorder min-w-0 overflow-x-hidden overflow-y-auto rounded-xl border",
              className,
            )}
          >
            <ul
              aria-label={label}
              className="relative w-full"
              style={{ height: `${rowVirtualizer.getTotalSize()}px` }}
            >
              {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                const item = items[virtualRow.index];
                if (!item) {
                  return null;
                }
                return (
                  <li
                    key={item.id}
                    ref={rowVirtualizer.measureElement}
                    data-index={virtualRow.index}
                    aria-setsize={items.length}
                    aria-posinset={virtualRow.index + 1}
                    onFocus={() => setFocusedId(item.id)}
                    className={cn("absolute start-0 top-0 w-full", item.id === draggedId && "z-10")}
                    style={{ transform: `translateY(${virtualRow.start}px)` }}
                  >
                    <ReorderRow
                      item={item}
                      index={virtualRow.index}
                      count={items.length}
                      disabled={disabled}
                      content={renderContent?.(item)}
                      actions={renderActions?.(item)}
                      onMove={move}
                      onGripKeyDown={handleGripKeyDown}
                    />
                  </li>
                );
              })}
            </ul>
          </div>
        </SortableContext>
      </DndContext>
    </>
  );
}

interface ReorderRowProps {
  item: ReorderItem;
  index: number;
  count: number;
  disabled: boolean;
  content?: ReactNode;
  actions: ReactNode;
  onMove: (from: number, to: number) => void;
  onGripKeyDown: (event: ReactKeyboardEvent, index: number) => void;
}

function ReorderRow({
  item,
  index,
  count,
  disabled,
  content,
  actions,
  onMove,
  onGripKeyDown,
}: ReorderRowProps) {
  const rowDisabled = disabled || Boolean(item.editing);
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useMotionSafeSortable({ id: item.id, disabled: rowDisabled });
  const isFirst = index === 0;
  const isLast = index === count - 1;
  const moves = [
    { icon: ArrowUpToLine, label: "to top", to: 0, unavailable: isFirst },
    { icon: ArrowUp, label: "up", to: index - 1, unavailable: isFirst },
    { icon: ArrowDown, label: "down", to: index + 1, unavailable: isLast },
  ];

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "border-border/60 flex min-h-13 items-center gap-1 border-b px-1.5 py-1.5 sm:gap-2 sm:px-2.5",
        // In a narrow list the buttons go under the name, which would otherwise get no room.
        "@max-[26rem]/reorder:flex-wrap @max-[26rem]/reorder:gap-y-0",
        isDragging && "bg-accent rounded-lg shadow-lg",
      )}
    >
      <button
        ref={setActivatorNodeRef}
        type="button"
        {...attributes}
        {...listeners}
        data-reorder-handle={item.id}
        aria-label={`Move ${item.name}`}
        aria-roledescription={undefined}
        onKeyDown={(event) => {
          if (!rowDisabled) {
            onGripKeyDown(event, index);
          }
        }}
        className="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring/50 flex size-8 shrink-0 cursor-grab touch-manipulation items-center justify-center rounded-md focus-visible:ring-[3px] focus-visible:outline-none active:cursor-grabbing aria-disabled:cursor-default aria-disabled:opacity-50 pointer-coarse:size-[max(2rem,44px)]"
      >
        <GripVertical className="size-4" aria-hidden="true" />
      </button>

      {content ? (
        <div className="min-w-0 flex-1">{content}</div>
      ) : (
        <div className={cn("min-w-0 flex-1", item.dimmed && "opacity-60")}>
          <span
            className="text-foreground line-clamp-2 text-sm font-medium break-words sm:line-clamp-1"
            title={item.name}
          >
            {item.name}
          </span>
          {item.detail ? (
            <span className="text-muted-foreground block truncate text-xs tabular-nums">
              {item.detail}
            </span>
          ) : null}
        </div>
      )}

      <div
        className={cn(
          "flex shrink-0 items-center pointer-coarse:[&>button]:size-[max(2rem,44px)]",
          // While renaming, the two buttons stay next to the input.
          !item.editing &&
            "@max-[26rem]/reorder:w-full @max-[26rem]/reorder:justify-end @max-[26rem]/reorder:[&>button]:min-w-0 @max-[26rem]/reorder:[&>button]:shrink",
        )}
      >
        {item.editing
          ? null
          : moves.map(({ icon: Icon, label, to, unavailable }) => (
              // aria-disabled keeps keyboard focus on the button when a move reaches the end.
              <Button
                key={label}
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Move ${item.name} ${label}`}
                aria-disabled={disabled || unavailable}
                onClick={() => onMove(index, to)}
                className="aria-disabled:opacity-35"
              >
                <Icon className="size-4" aria-hidden="true" />
              </Button>
            ))}
        {actions}
      </div>
    </div>
  );
}
