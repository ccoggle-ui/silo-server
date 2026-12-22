// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useLiveTvChannels, useLiveTvFavorites } from "../api/queries";
import type { ChannelDto, NowEntryDto } from "../api/types";
import { ChannelLogo } from "../components/ChannelLogo";
import { compareChannelsByNumber, selectChannels } from "../prefs/channelOrder";
import { useGuidePreferences } from "../prefs/guidePreferences";

/** Lineups can hold thousands of channels; searching is faster than scrolling through them. */
const MAX_RESULTS = 100;

interface ChannelPickerProps {
  baseUrl: string;
  lineup: readonly ChannelDto[];
  nowMap: Record<string, NowEntryDto>;
  usedChannelIds: ReadonlySet<number>;
  onPick: (channel: ChannelDto) => void;
}

function ChannelPicker({ baseUrl, lineup, nowMap, usedChannelIds, onPick }: ChannelPickerProps) {
  const [searchInput, setSearchInput] = useState("");
  const channelsQuery = useLiveTvChannels(baseUrl);
  const favoritesQuery = useLiveTvFavorites(baseUrl);
  const favoriteIds = favoritesQuery.data?.channelIds;
  const groups = channelsQuery.data?.groups;
  const { preferences } = useGuidePreferences();
  const { hiddenGroupIds } = preferences;
  const query = searchInput.trim().toLowerCase();

  const matches = useMemo(() => {
    if (!query) {
      const lists = {
        channels: lineup,
        groups,
        favoriteIds: favoriteIds ?? [],
        orderIds: [],
        hiddenGroupIds,
      };
      return [
        ...new Set([
          ...selectChannels({ ...lists, filter: "favorites" }),
          ...selectChannels({ ...lists, filter: "all" }),
        ]),
      ];
    }
    // A search also finds channels in groups hidden from the guide.
    return lineup
      .filter(
        (channel) =>
          channel.name.toLowerCase().includes(query) ||
          String(channel.number ?? "").includes(query) ||
          nowMap[String(channel.id)]?.current?.title.toLowerCase().includes(query),
      )
      .sort(compareChannelsByNumber);
  }, [favoriteIds, groups, hiddenGroupIds, lineup, nowMap, query]);
  const results = matches.slice(0, MAX_RESULTS);

  return (
    <>
      <form
        className="relative"
        onSubmit={(event) => {
          event.preventDefault();
          const first = results.find((channel) => !usedChannelIds.has(channel.id));
          if (query && first) {
            onPick(first);
          }
        }}
      >
        <Search
          className="text-muted-foreground pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2"
          aria-hidden="true"
        />
        <Input
          type="search"
          autoFocus
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          placeholder="Channel, number or program"
          aria-label="Search channels"
          className="ps-9"
        />
      </form>

      {results.length === 0 ? (
        <p className="text-muted-foreground py-8 text-center text-sm">No matching channels.</p>
      ) : (
        <ul className="-mx-2 max-h-[50dvh] overflow-y-auto">
          {results.map((channel) => {
            const isUsed = usedChannelIds.has(channel.id);
            const programme = nowMap[String(channel.id)]?.current?.title;
            return (
              <li key={channel.id}>
                <button
                  type="button"
                  disabled={isUsed}
                  onClick={() => onPick(channel)}
                  className="hover:bg-accent focus-visible:ring-ring/50 flex w-full items-center gap-3 rounded-lg px-2 py-2 text-start transition-colors focus-visible:ring-[3px] focus-visible:outline-none focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-50"
                >
                  <ChannelLogo baseUrl={baseUrl} channel={channel} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 text-sm font-medium">
                      {channel.number != null ? (
                        <span className="text-muted-foreground font-mono text-xs tabular-nums">
                          {channel.number}
                        </span>
                      ) : null}
                      <span className="truncate">{channel.name}</span>
                    </span>
                    {programme ? (
                      <span className="text-muted-foreground block truncate text-xs">
                        {programme}
                      </span>
                    ) : null}
                  </span>
                  {isUsed ? (
                    <span className="text-muted-foreground shrink-0 text-xs">In the grid</span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {matches.length > results.length ? (
        <p className="text-muted-foreground text-xs">
          Showing the first {MAX_RESULTS} of {matches.length} channels. Search to find the rest.
        </p>
      ) : null}
    </>
  );
}

export interface ChannelPickerDialogProps extends ChannelPickerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The channel being replaced, or null when adding one. */
  replacing: ChannelDto | null;
}

export function ChannelPickerDialog({
  open,
  onOpenChange,
  replacing,
  ...picker
}: ChannelPickerDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{replacing ? `Replace ${replacing.name}` : "Add a channel"}</DialogTitle>
          <DialogDescription>Each channel can be in the grid once.</DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so every search starts empty. */}
        <ChannelPicker {...picker} />
      </DialogContent>
    </Dialog>
  );
}
