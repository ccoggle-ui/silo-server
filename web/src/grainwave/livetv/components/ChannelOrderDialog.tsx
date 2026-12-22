// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useMemo,
  useRef,
  useState,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Loader2, RefreshCw, RotateCcw, Save, Search, X } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { fetchChannelOrder, fetchFavorites } from "../api/gatewayClient";
import {
  liveTvKeys,
  useLiveTvChannelOrder,
  useLiveTvFavorites,
  useSaveLiveTvChannelOrder,
  useSaveLiveTvFavorites,
} from "../api/queries";
import type { ChannelDto, ChannelGroupDto } from "../api/types";
import {
  clearChannelOrder,
  compareChannelsByNumber,
  fitChannelOrder,
  type GroupFilter,
  MAX_CHANNEL_ORDER_IDS,
  normalizeChannelIds,
  replaceGroupOrder,
  sortByCustomOrder,
} from "../prefs/channelOrder";
import { type ChannelListConflict, useChannelListDraft } from "../prefs/useChannelListDraft";
import { type ReorderItem, ReorderList } from "./ReorderList";
import { useReturnFocus } from "./useReturnFocus";

type EditorTab = "favorites" | "channels";

interface OrderEdit {
  /** True when the saved order of every group was reset before the `groups` edits. */
  cleared: boolean;
  /** The new order per edited group; null returns the group to number order. */
  groups: ReadonlyMap<number, string[] | null>;
}

export interface ChannelOrderDialogProps {
  onClose: () => void;
  baseUrl: string;
  channels: readonly ChannelDto[];
  /** Groups with channels, in display order. */
  groups: readonly ChannelGroupDto[];
  /** Raw gateway groups, including sports-only groups so their saved channel order stays intact. */
  allGroups?: readonly ChannelGroupDto[];
  hiddenGroupIds: readonly number[];
  /** The list open on the page, which the editor starts on. */
  initialFilter: GroupFilter;
}

function toItem(channel: ChannelDto): ReorderItem {
  return {
    id: String(channel.id),
    name: channel.name,
    detail: channel.number != null ? `Ch ${channel.number}` : undefined,
  };
}

function showSuccessToast(message: string): void {
  toast.success(message);
}

function applyFavoriteEdit(_savedIds: string[], edit: string[]): string[] {
  return edit;
}

function showErrorToast(message: string): void {
  toast.error(message);
}

/** Edits the favorites list and the channel order of each group. Mount it to open it. */
export function ChannelOrderDialog({
  onClose,
  baseUrl,
  channels,
  groups,
  allGroups,
  hiddenGroupIds,
  initialFilter,
}: ChannelOrderDialogProps) {
  const returnFocus = useReturnFocus();
  const queryClient = useQueryClient();
  const favoritesQuery = useLiveTvFavorites(baseUrl);
  const orderQuery = useLiveTvChannelOrder(baseUrl);
  const saveFavorites = useSaveLiveTvFavorites(baseUrl);
  const saveOrder = useSaveLiveTvChannelOrder(baseUrl);

  const editableGroups = useMemo(
    () => groups.filter((group) => group.sportsOnly !== true),
    [groups],
  );
  const groupCatalog = allGroups ?? groups;

  const [tab, setTab] = useState<EditorTab>(
    typeof initialFilter === "number" && editableGroups.some((group) => group.id === initialFilter)
      ? "channels"
      : "favorites",
  );
  const [groupId, setGroupId] = useState<number | null>(
    typeof initialFilter === "number" && editableGroups.some((group) => group.id === initialFilter)
      ? initialFilter
      : (editableGroups[0]?.id ?? null),
  );
  const [isSaving, setIsSaving] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [findText, setFindText] = useState("");
  const [findMissed, setFindMissed] = useState(false);
  const [focusRequest, setFocusRequest] = useState<{ id: string } | null>(null);
  const isDraggingRef = useRef(false);

  const favorites = useChannelListDraft<string[]>({
    current: favoritesQuery.data,
    apply: applyFavoriteEdit,
    save: saveFavorites.mutateAsync,
    reload: () =>
      queryClient.fetchQuery({
        queryKey: liveTvKeys.favorites(baseUrl),
        queryFn: ({ signal }) => fetchFavorites(baseUrl, signal),
        staleTime: 0,
      }),
  });
  const applyOrderEdit = useCallback(
    (savedIds: string[], edit: OrderEdit): string[] => {
      let ids = edit.cleared ? clearChannelOrder(savedIds, channels, groupCatalog) : savedIds;
      for (const [editedGroupId, groupIds] of edit.groups) {
        ids = replaceGroupOrder(ids, channels, editedGroupId, groupIds);
      }
      return fitChannelOrder(ids, channels);
    },
    [channels, groupCatalog],
  );
  const order = useChannelListDraft<OrderEdit>({
    current: orderQuery.data,
    apply: applyOrderEdit,
    save: async (input) => {
      if (input.channelIds.length > MAX_CHANNEL_ORDER_IDS) {
        throw new Error(
          `A channel order can hold ${MAX_CHANNEL_ORDER_IDS.toLocaleString()} channels. Reset the order of a large group and try again.`,
        );
      }
      return saveOrder.mutateAsync(input);
    },
    reload: () =>
      queryClient.fetchQuery({
        queryKey: liveTvKeys.channelOrder(baseUrl),
        queryFn: ({ signal }) => fetchChannelOrder(baseUrl, signal),
        staleTime: 0,
      }),
  });

  const channelById = useMemo(
    () => new Map(channels.map((channel) => [String(channel.id), channel])),
    [channels],
  );
  const favoriteItems = useMemo(
    () =>
      favorites.ids.map((id): ReorderItem => {
        const channel = channelById.get(id);
        return channel
          ? toItem(channel)
          : { id, name: `Channel ${id}`, detail: "Unavailable", dimmed: true };
      }),
    [channelById, favorites.ids],
  );
  const groupChannels = useMemo(
    () =>
      sortByCustomOrder(
        channels.filter((channel) => channel.groupId === groupId),
        order.ids,
      ),
    [channels, groupId, order.ids],
  );
  const orderedIds = useMemo(() => new Set(order.ids), [order.ids]);
  const isGroupCustomised = useMemo(
    () => groupChannels.some((channel) => orderedIds.has(String(channel.id))),
    [groupChannels, orderedIds],
  );
  const hasEditableOrder = useMemo(
    () => clearChannelOrder(order.ids, channels, groupCatalog).length !== order.ids.length,
    [channels, groupCatalog, order.ids],
  );
  const items = useMemo(
    () => (tab === "favorites" ? favoriteItems : groupChannels.map(toItem)),
    [favoriteItems, groupChannels, tab],
  );

  const active = tab === "favorites" ? favorites : order;
  const activeQuery = tab === "favorites" ? favoritesQuery : orderQuery;
  const isDirty = favorites.isDirty || order.isDirty;
  const hasConflict = favorites.conflict !== null || order.conflict !== null;

  const editGroup = (groupIds: string[] | null) => {
    if (groupId !== null) {
      order.setEdit({
        cleared: order.edit?.cleared ?? false,
        groups: new Map(order.edit?.groups).set(groupId, groupIds),
      });
    }
  };

  const handleReorder = (ids: string[]) => {
    if (tab === "favorites") {
      favorites.setEdit(ids);
    } else {
      editGroup(ids);
    }
  };

  const handleRemoveFavorite = (id: string) => {
    const index = favorites.ids.indexOf(id);
    const neighbour = favorites.ids[index + 1] ?? favorites.ids[index - 1];
    favorites.setEdit(favorites.ids.filter((item) => item !== id));
    setFocusRequest(neighbour === undefined ? null : { id: neighbour });
  };

  const handleResetFavorites = () => {
    const known = favorites.ids.flatMap((id) => channelById.get(id) ?? []);
    const missing = favorites.ids.filter((id) => !channelById.has(id));
    favorites.setEdit([
      ...known.sort(compareChannelsByNumber).map((channel) => String(channel.id)),
      ...missing,
    ]);
  };

  const handleFindKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    const query = findText.trim().toLowerCase();
    if (event.key !== "Enter" || !query) {
      return;
    }
    event.preventDefault();
    // Repeated searches continue after the previous match.
    const start = focusRequest ? items.findIndex((item) => item.id === focusRequest.id) + 1 : 0;
    const match = [...items.slice(start), ...items.slice(0, start)].find(
      (item) =>
        item.name.toLowerCase().includes(query) ||
        String(channelById.get(item.id)?.number) === query,
    );
    setFindMissed(match === undefined);
    if (match) {
      setFocusRequest({ id: match.id });
    }
  };

  const resetFind = () => {
    setFocusRequest(null);
    setFindMissed(false);
  };

  const runSave = async (save: () => Promise<boolean>) => {
    setIsSaving(true);
    try {
      if (await save()) {
        showSuccessToast("Channel lists saved");
        onClose();
      }
    } catch (error: unknown) {
      showErrorToast(error instanceof Error ? error.message : "Unable to save your changes.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleSave = () =>
    runSave(async () => {
      if (!(await favorites.save())) {
        setTab("favorites");
        return false;
      }
      if (!(await order.save())) {
        setTab("channels");
        return false;
      }
      return true;
    });

  const handleSaveOverConflict = () =>
    runSave(async () => {
      const other = tab === "favorites" ? order : favorites;
      const saved = await active.saveOverConflict();
      // Stay open while the other list still has edits.
      return saved && !other.isDirty;
    });

  const requestClose = () => {
    if (isSaving) {
      return;
    }
    if (isDirty) {
      setConfirmDiscard(true);
    } else {
      onClose();
    }
  };

  const list = !active.isLoaded ? (
    activeQuery.isError ? (
      <div className="border-border bg-card flex flex-col items-center gap-3 rounded-xl border p-6 text-center">
        <p className="text-foreground text-sm font-medium">
          Your saved {tab === "favorites" ? "favorites" : "channel order"} could not be loaded
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void activeQuery.refetch()}
        >
          <RefreshCw className="size-3.5" aria-hidden="true" />
          Try again
        </Button>
      </div>
    ) : (
      <div className="space-y-2" aria-busy="true" aria-label="Loading channels">
        {Array.from({ length: 6 }).map((_, index) => (
          <Skeleton key={index} className="h-12 w-full rounded-lg" />
        ))}
      </div>
    )
  ) : items.length === 0 ? (
    <p className="border-border text-muted-foreground rounded-xl border p-6 text-center text-sm">
      {tab === "favorites"
        ? "No favorite channels. Star a channel to add it here."
        : "No channels in this group."}
    </p>
  ) : (
    <ReorderList
      key={tab === "favorites" ? "favorites" : `group-${groupId}`}
      items={items}
      label={tab === "favorites" ? "Favorite channels" : "Channels in this group"}
      onReorder={handleReorder}
      focusRequest={focusRequest}
      onDraggingChange={(dragging) => {
        isDraggingRef.current = dragging;
      }}
      disabled={isSaving}
      className="min-h-52 flex-[1_1_0px]"
      renderActions={
        tab === "favorites"
          ? (item) => (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove ${item.name} from favorites`}
                disabled={isSaving}
                onClick={() => handleRemoveFavorite(item.id)}
              >
                <X className="size-4" aria-hidden="true" />
              </Button>
            )
          : undefined
      }
    />
  );

  return (
    <Dialog open onOpenChange={(open) => !open && requestClose()}>
      <DialogContent
        {...returnFocus}
        className="flex h-[min(48rem,calc(100dvh-2rem))] max-h-[calc(100dvh-2rem)] flex-col gap-3 overflow-y-auto p-4 sm:max-w-2xl sm:p-6"
        onEscapeKeyDown={(event) => {
          // Escape cancels a drag before it closes the dialog.
          if (isDraggingRef.current) {
            event.preventDefault();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>Edit channels</DialogTitle>
          <DialogDescription>
            Drag a row, use its arrow buttons, or press the arrow keys on its handle.
          </DialogDescription>
        </DialogHeader>

        <Tabs
          value={tab}
          onValueChange={(value) => {
            setTab(value === "channels" ? "channels" : "favorites");
            resetFind();
          }}
          className="flex-[1_0_auto] gap-3"
        >
          <TabsList className="min-h-9 w-full shrink-0 flex-wrap group-data-[orientation=horizontal]/tabs:h-auto sm:w-fit">
            <TabsTrigger
              value="favorites"
              className="h-auto whitespace-normal sm:whitespace-nowrap"
            >
              Favorites
            </TabsTrigger>
            <TabsTrigger value="channels" className="h-auto whitespace-normal sm:whitespace-nowrap">
              Channel order
            </TabsTrigger>
          </TabsList>

          <TabsContent value={tab} className="flex flex-[1_0_auto] flex-col gap-3">
            {tab === "channels" ? (
              <p className="text-muted-foreground text-xs">
                Each group has its own order; resetting returns it to channel number order. All
                Channels always follows channel numbers.
              </p>
            ) : null}

            <div className="flex flex-wrap items-center gap-2">
              {tab === "channels" && groupId !== null ? (
                <Select
                  value={String(groupId)}
                  onValueChange={(value) => {
                    setGroupId(Number(value));
                    resetFind();
                  }}
                >
                  <SelectTrigger
                    size="sm"
                    aria-label="Channel group"
                    className="max-w-full min-w-0"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper">
                    {editableGroups.map((group) => (
                      <SelectItem key={group.id} value={String(group.id)}>
                        {hiddenGroupIds.includes(group.id) ? `${group.name} (hidden)` : group.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : null}

              <div className="relative min-w-40 flex-1">
                <Search
                  className="text-muted-foreground pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2"
                  aria-hidden="true"
                />
                <Input
                  type="search"
                  value={findText}
                  onChange={(event) => {
                    setFindText(event.target.value);
                    resetFind();
                  }}
                  onKeyDown={handleFindKeyDown}
                  placeholder="Find, then press Enter"
                  aria-label="Find a channel in this list"
                  enterKeyHint="search"
                  className="h-8 ps-8"
                />
              </div>

              {tab === "favorites" ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={isSaving || favorites.ids.length < 2}
                  onClick={handleResetFavorites}
                  className="h-auto max-w-full text-start whitespace-normal"
                >
                  <RotateCcw className="size-3.5 shrink-0" aria-hidden="true" />
                  Reset to default order
                </Button>
              ) : (
                <div className="flex flex-wrap items-center">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={isSaving || !isGroupCustomised}
                    onClick={() => editGroup(null)}
                    className="h-auto max-w-full text-start whitespace-normal"
                  >
                    <RotateCcw className="size-3.5 shrink-0" aria-hidden="true" />
                    Reset this group
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={isSaving || !hasEditableOrder}
                    onClick={() => order.setEdit({ cleared: true, groups: new Map() })}
                    className="h-auto max-w-full text-start whitespace-normal"
                  >
                    Reset all groups
                  </Button>
                </div>
              )}
            </div>

            <p role="status" className="text-muted-foreground text-xs empty:hidden">
              {findMissed ? "No channel in this list matches." : null}
            </p>

            {active.conflict ? (
              <ConflictNotice
                conflict={active.conflict}
                tab={tab}
                draftIds={active.ids}
                clearedAllGroups={tab === "channels" && Boolean(order.edit?.cleared)}
                disabled={isSaving}
                onSaveOver={() => void handleSaveOverConflict()}
                onLoadLatest={active.discard}
                onRecheck={() => void active.recheckConflict()}
              />
            ) : null}

            {list}
          </TabsContent>
        </Tabs>

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
          {isDirty ? (
            <span className="text-muted-foreground me-auto text-xs">Unsaved changes</span>
          ) : null}
          <Button type="button" variant="outline" disabled={isSaving} onClick={requestClose}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={isSaving || !isDirty || hasConflict}
            onClick={() => void handleSave()}
          >
            {isSaving ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="size-4" aria-hidden="true" />
            )}
            Save
          </Button>
        </div>

        <AlertDialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Discard your changes?</AlertDialogTitle>
              <AlertDialogDescription>
                Your changes to favorites and channel order have not been saved.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep editing</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={onClose}>
                Discard
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}

interface ConflictNoticeProps {
  conflict: ChannelListConflict;
  tab: EditorTab;
  draftIds: readonly string[];
  clearedAllGroups: boolean;
  disabled: boolean;
  onSaveOver: () => void;
  onLoadLatest: () => void;
  onRecheck: () => void;
}

function ConflictNotice({
  conflict,
  tab,
  draftIds,
  clearedAllGroups,
  disabled,
  onSaveOver,
  onLoadLatest,
  onRecheck,
}: ConflictNoticeProps) {
  const listName = tab === "favorites" ? "favorites" : "channel order";
  const kept = new Set(draftIds);
  const lostCount =
    tab === "favorites" && conflict.latest
      ? normalizeChannelIds(conflict.latest.channelIds).filter((id) => !kept.has(id)).length
      : 0;

  return (
    <div
      role="alert"
      className="border-warning/40 bg-warning/10 text-warning-label space-y-2.5 rounded-xl border p-3 text-xs leading-relaxed"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <p>
          Your {listName} changed on another device. Your edits are still here and have not been
          saved.{" "}
          {conflict.latest === null
            ? "The other version could not be loaded."
            : tab === "favorites"
              ? "Saving yours replaces the other version."
              : clearedAllGroups
                ? "Saving yours clears the saved order of every group."
                : "Saving yours replaces the order of the groups you edited."}
          {lostCount > 0
            ? ` ${lostCount} ${lostCount === 1 ? "favorite" : "favorites"} in the other version would be removed.`
            : null}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {conflict.latest === null ? (
          <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={onRecheck}>
            Try again
          </Button>
        ) : (
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={onLoadLatest}
            >
              Discard mine and load theirs
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={onSaveOver}
            >
              Save mine
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
