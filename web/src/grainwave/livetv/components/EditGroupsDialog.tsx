// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type MutableRefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Check, Eye, EyeOff, Pencil, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import type { ChannelDto, ChannelGroupDto } from "../api/types";
import { mergeGroupOrder, orderGroups } from "../prefs/channelOrder";
import {
  MAX_GROUP_NAME_LENGTH,
  setGroupName,
  useGuidePreferences,
} from "../prefs/guidePreferences";
import { type ReorderItem, ReorderList } from "./ReorderList";
import { useReturnFocus } from "./useReturnFocus";

interface GroupEditorItem extends ReorderItem {
  groupId: number;
  serverName: string;
  hasCustomName: boolean;
}

export interface ChannelGroupEditorProps {
  /** Raw groups from the gateway, before renaming or filtering. */
  rawGroups: readonly ChannelGroupDto[];
  channels: readonly ChannelDto[];
  /** Current gateway URL, used with the active profile to reset an in-progress rename on switch. */
  baseUrl?: string | null;
  /** Shows the section heading used in Live TV Settings. */
  showHeading?: boolean;
  listClassName?: string;
  onDraggingChange?: (dragging: boolean) => void;
  onEditingChange?: (editing: boolean) => void;
  cancelEditRef?: MutableRefObject<(() => void) | null>;
}

/**
 * Reorders, renames, and hides channel groups on this device. Shared between Live TV Settings
 * and the Edit groups dialog.
 */
export function ChannelGroupEditor(props: ChannelGroupEditorProps) {
  const { profile } = useCurrentProfile();
  return <ChannelGroupEditorInner key={`${profile?.id ?? ""}|${props.baseUrl ?? ""}`} {...props} />;
}

function ChannelGroupEditorInner({
  rawGroups,
  channels,
  showHeading = false,
  listClassName,
  onDraggingChange,
  onEditingChange,
  cancelEditRef,
}: ChannelGroupEditorProps) {
  const { preferences, update } = useGuidePreferences();
  const { hiddenGroupIds, groupOrder, groupNames } = preferences;
  const [editingGroupId, setEditingGroupId] = useState<number | null>(null);
  const [draftName, setDraftName] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const returnFocusGroupIdRef = useRef<number | null>(null);

  useEffect(() => {
    onEditingChange?.(editingGroupId !== null);
  }, [editingGroupId, onEditingChange]);

  useEffect(
    () => () => {
      onEditingChange?.(false);
      onDraggingChange?.(false);
    },
    [onDraggingChange, onEditingChange],
  );

  useEffect(() => {
    if (!cancelEditRef) {
      return;
    }
    cancelEditRef.current =
      editingGroupId === null
        ? null
        : () => {
            returnFocusGroupIdRef.current = editingGroupId;
            setEditingGroupId(null);
          };
    return () => {
      cancelEditRef.current = null;
    };
  }, [cancelEditRef, editingGroupId]);

  useEffect(() => {
    if (editingGroupId !== null || returnFocusGroupIdRef.current === null) {
      return;
    }
    const targetId = returnFocusGroupIdRef.current;
    returnFocusGroupIdRef.current = null;
    containerRef.current
      ?.querySelector<HTMLButtonElement>(`[data-rename-group="${targetId}"]`)
      ?.focus({ preventScroll: true });
  }, [editingGroupId]);

  const serverNameById = useMemo(
    () => new Map(rawGroups.map((group) => [group.id, group.name])),
    [rawGroups],
  );

  const groups = useMemo(
    () => orderGroups(rawGroups, channels, groupOrder, groupNames),
    [rawGroups, channels, groupOrder, groupNames],
  );

  const groupItems = useMemo<GroupEditorItem[]>(() => {
    const counts = new Map<number, number>();
    for (const channel of channels) {
      counts.set(channel.groupId, (counts.get(channel.groupId) ?? 0) + 1);
    }
    return groups.map((group) => {
      const count = counts.get(group.id) ?? 0;
      const hidden = hiddenGroupIds.includes(group.id);
      const serverName = serverNameById.get(group.id) ?? group.name;
      const hasCustomName = Object.prototype.hasOwnProperty.call(groupNames, group.id);
      const parts: string[] = [];
      if (hidden) {
        parts.push("Hidden");
      }
      parts.push(`${count} ${count === 1 ? "channel" : "channels"}`);
      if (hasCustomName) {
        parts.push(`Default: ${serverName}`);
      }
      return {
        id: String(group.id),
        groupId: group.id,
        name: group.name,
        serverName,
        hasCustomName,
        detail: parts.join(" · "),
        dimmed: hidden,
        editing: editingGroupId === group.id,
      };
    });
  }, [channels, editingGroupId, groupNames, groups, hiddenGroupIds, serverNameById]);

  const hasChanges =
    hiddenGroupIds.length > 0 || groupOrder.length > 0 || Object.keys(groupNames).length > 0;

  const handleReorderGroups = (orderedIds: string[]) => {
    update({ groupOrder: mergeGroupOrder(groupOrder, orderedIds.map(Number)) });
  };

  const handleToggleGroup = (id: number) => {
    update({
      hiddenGroupIds: hiddenGroupIds.includes(id)
        ? hiddenGroupIds.filter((hiddenId) => hiddenId !== id)
        : [...hiddenGroupIds, id],
    });
  };

  const startRename = (item: GroupEditorItem) => {
    setEditingGroupId(item.groupId);
    setDraftName(item.name);
  };

  const saveRename = (item: GroupEditorItem) => {
    update({ groupNames: setGroupName(groupNames, item.groupId, draftName, item.serverName) });
    returnFocusGroupIdRef.current = item.groupId;
    setEditingGroupId(null);
  };

  const cancelRename = (groupId: number) => {
    returnFocusGroupIdRef.current = groupId;
    setEditingGroupId(null);
  };

  const handleResetName = (item: GroupEditorItem) => {
    update({ groupNames: setGroupName(groupNames, item.groupId, "", item.serverName) });
    if (editingGroupId === item.groupId) {
      returnFocusGroupIdRef.current = item.groupId;
      setEditingGroupId(null);
    }
  };

  const handleResetAll = () => {
    setEditingGroupId(null);
    update({ hiddenGroupIds: [], groupOrder: [], groupNames: {} });
  };

  const handleRenameEscape = (event: ReactKeyboardEvent, groupId: number) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      event.nativeEvent.stopImmediatePropagation();
      cancelRename(groupId);
    }
  };

  const handleInputKeyDown = (
    event: ReactKeyboardEvent<HTMLInputElement>,
    item: GroupEditorItem,
  ) => {
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      saveRename(item);
    } else {
      handleRenameEscape(event, item.groupId);
    }
  };

  const handleDraggingChange = (dragging: boolean) => {
    if (dragging) {
      setEditingGroupId(null);
    }
    onDraggingChange?.(dragging);
  };

  return (
    <div ref={containerRef} className="flex flex-[1_0_auto] flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 space-y-0.5">
          {showHeading ? (
            <h3 className="text-foreground text-sm font-medium">Channel groups</h3>
          ) : null}
          <p className="text-muted-foreground text-xs">
            Hidden groups are left out of All Channels. Their favorites still show under Favorites,
            and search still finds them.
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!hasChanges}
          onClick={handleResetAll}
        >
          <RotateCcw className="size-3.5" aria-hidden="true" />
          Reset groups
        </Button>
      </div>

      {groupItems.length === 0 ? (
        <p className="border-border text-muted-foreground rounded-xl border p-6 text-center text-sm">
          No channel groups to edit.
        </p>
      ) : (
        <ReorderList
          items={groupItems}
          label="Channel groups"
          onReorder={handleReorderGroups}
          onDraggingChange={handleDraggingChange}
          className={listClassName}
          renderContent={(item) =>
            item.editing ? (
              <Input
                type="text"
                autoFocus
                value={draftName}
                maxLength={MAX_GROUP_NAME_LENGTH}
                placeholder={item.serverName}
                aria-label={`Group name for ${item.name}`}
                onChange={(event) => setDraftName(event.target.value)}
                onKeyDown={(event) => handleInputKeyDown(event, item)}
                className="h-8 text-sm"
              />
            ) : undefined
          }
          renderActions={(item) =>
            item.editing ? (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Save name for ${item.name}`}
                  onClick={() => saveRename(item)}
                  onKeyDown={(event) => handleRenameEscape(event, item.groupId)}
                >
                  <Check className="size-4" aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Cancel renaming ${item.name}`}
                  onClick={() => cancelRename(item.groupId)}
                  onKeyDown={(event) => handleRenameEscape(event, item.groupId)}
                >
                  <X className="size-4" aria-hidden="true" />
                </Button>
              </>
            ) : (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  data-rename-group={item.groupId}
                  aria-label={`Rename ${item.name}`}
                  title="Rename"
                  onClick={() => startRename(item)}
                >
                  <Pencil className="size-4" aria-hidden="true" />
                </Button>
                {item.hasCustomName ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Reset name for ${item.name}`}
                    title="Reset name"
                    onClick={() => handleResetName(item)}
                  >
                    <RotateCcw className="size-4" aria-hidden="true" />
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Show ${item.name}`}
                  aria-pressed={!item.dimmed}
                  onClick={() => handleToggleGroup(item.groupId)}
                >
                  {item.dimmed ? (
                    <EyeOff className="size-4" aria-hidden="true" />
                  ) : (
                    <Eye className="size-4" aria-hidden="true" />
                  )}
                </Button>
              </>
            )
          }
        />
      )}
    </div>
  );
}

export interface EditGroupsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Raw groups from the gateway, before renaming or filtering. */
  groups: readonly ChannelGroupDto[];
  channels: readonly ChannelDto[];
  baseUrl?: string | null;
}

export function EditGroupsDialog({
  open,
  onOpenChange,
  groups,
  channels,
  baseUrl,
}: EditGroupsDialogProps) {
  const returnFocus = useReturnFocus();
  const isDraggingRef = useRef(false);
  const isEditingRef = useRef(false);
  const cancelEditRef = useRef<(() => void) | null>(null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        {...returnFocus}
        className="flex h-[min(42rem,calc(100dvh-2rem))] max-h-[calc(100dvh-2rem)] flex-col gap-3 overflow-y-auto p-4 sm:max-w-2xl sm:p-6"
        onEscapeKeyDown={(event) => {
          // Escape cancels an active drag or inline rename before closing the dialog.
          if (isDraggingRef.current || isEditingRef.current) {
            event.preventDefault();
            cancelEditRef.current?.();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>Edit groups</DialogTitle>
          <DialogDescription>
            Drag a row, use its arrow buttons, rename a group, or hide it on this device.
          </DialogDescription>
        </DialogHeader>

        <ChannelGroupEditor
          rawGroups={groups}
          channels={channels}
          baseUrl={baseUrl}
          listClassName="min-h-52 flex-[1_1_0px]"
          cancelEditRef={cancelEditRef}
          onDraggingChange={(dragging) => {
            isDraggingRef.current = dragging;
          }}
          onEditingChange={(editing) => {
            isEditingRef.current = editing;
          }}
        />

        <div className="flex shrink-0 justify-end">
          <Button type="button" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
