// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useMemo } from "react";
import { CalendarDays, Check, Eye, EyeOff, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { useLiveTvChannels } from "../api/queries";
import { orderGroups, resolveGroupFilter } from "../prefs/channelOrder";
import { type GuideDensity, useGuidePreferences } from "../prefs/guidePreferences";
import { ReorderList } from "./ReorderList";

const DENSITY_OPTIONS: readonly { value: GuideDensity; label: string; description: string }[] = [
  { value: "comfortable", label: "Comfortable", description: "Taller rows, easier to read." },
  { value: "compact", label: "Compact", description: "Shorter rows, more channels on screen." },
];

export function GuidePreferencesSection({ baseUrl }: { baseUrl: string | null }) {
  const { preferences, update } = useGuidePreferences();
  const { hiddenGroupIds, groupOrder, density, genreColors, defaultGroup } = preferences;
  const { data } = useLiveTvChannels(baseUrl);

  const groups = useMemo(
    () => orderGroups(data?.groups ?? [], data?.channels ?? [], groupOrder),
    [data, groupOrder],
  );
  const groupItems = useMemo(() => {
    const counts = new Map<number, number>();
    for (const channel of data?.channels ?? []) {
      counts.set(channel.groupId, (counts.get(channel.groupId) ?? 0) + 1);
    }
    return groups.map((group) => {
      const count = counts.get(group.id) ?? 0;
      const hidden = hiddenGroupIds.includes(group.id);
      return {
        id: String(group.id),
        name: group.name,
        detail: `${hidden ? "Hidden, " : ""}${count} ${count === 1 ? "channel" : "channels"}`,
        dimmed: hidden,
      };
    });
  }, [groups, data, hiddenGroupIds]);
  const visibleGroups = groups.filter((group) => !hiddenGroupIds.includes(group.id));

  const handleReorderGroups = (orderedIds: string[]) => {
    const shown = orderedIds.map(Number);
    // Groups that are empty or missing right now keep their saved place after the shown ones.
    update({ groupOrder: [...shown, ...groupOrder.filter((id) => !shown.includes(id))] });
  };

  const handleToggleGroup = (id: number) => {
    update({
      hiddenGroupIds: hiddenGroupIds.includes(id)
        ? hiddenGroupIds.filter((hiddenId) => hiddenId !== id)
        : [...hiddenGroupIds, id],
    });
  };

  return (
    <section
      aria-labelledby="livetv-guide-heading"
      className="border-border bg-card min-w-0 space-y-5 rounded-2xl border p-5 sm:p-6"
    >
      <div className="flex items-start gap-3">
        <div className="bg-muted text-foreground flex size-10 shrink-0 items-center justify-center rounded-xl">
          <CalendarDays className="size-5" aria-hidden="true" />
        </div>
        <div className="space-y-1">
          <h2
            id="livetv-guide-heading"
            className="text-foreground text-base font-semibold tracking-tight"
          >
            Channels &amp; Guide
          </h2>
          <p className="text-muted-foreground text-sm">
            Stored on this device for your current profile.
          </p>
        </div>
      </div>

      <div className="space-y-2">
        <h3 id="livetv-density-heading" className="text-foreground text-sm font-medium">
          Guide row size
        </h3>
        <div
          role="radiogroup"
          aria-labelledby="livetv-density-heading"
          className="grid gap-2.5 sm:grid-cols-2"
        >
          {DENSITY_OPTIONS.map((option) => {
            const isSelected = density === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={isSelected}
                onClick={() => update({ density: option.value })}
                className={cn(
                  "flex items-start gap-3 rounded-xl border p-3.5 text-start transition-colors",
                  "focus-visible:ring-ring/50 focus-visible:ring-[3px] focus-visible:outline-none",
                  isSelected
                    ? "border-primary bg-primary/10 text-foreground"
                    : "border-border/80 bg-background/50 text-foreground hover:bg-accent/50",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border",
                    isSelected
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-input bg-background",
                  )}
                >
                  {isSelected ? <Check className="size-3" /> : null}
                </span>
                <span className="min-w-0 space-y-0.5">
                  <span className="block text-sm font-semibold">{option.label}</span>
                  <span className="text-muted-foreground block text-xs leading-relaxed">
                    {option.description}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex items-center justify-between gap-4">
        <label htmlFor="livetv-genre-colors" className="min-w-0 space-y-0.5">
          <span className="text-foreground block text-sm font-medium">Genre colors</span>
          <span className="text-muted-foreground block text-xs">
            Tint guide programmes by genre, such as sports, news, and movies.
          </span>
        </label>
        <Switch
          id="livetv-genre-colors"
          checked={genreColors}
          onCheckedChange={(checked) => update({ genreColors: checked })}
        />
      </div>

      {groups.length > 0 ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="min-w-0 space-y-0.5">
              <h3 className="text-foreground text-sm font-medium">Default group</h3>
              <p className="text-muted-foreground text-xs">
                Shown first when you open Channels or the TV Guide.
              </p>
            </div>
            <Select
              value={String(resolveGroupFilter(defaultGroup, visibleGroups))}
              onValueChange={(value) =>
                update({
                  defaultGroup: value === "all" || value === "favorites" ? value : Number(value),
                })
              }
            >
              <SelectTrigger size="sm" aria-label="Default group" className="max-w-full min-w-0">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value="all">All Channels</SelectItem>
                <SelectItem value="favorites">Favorites</SelectItem>
                {visibleGroups.map((group) => (
                  <SelectItem key={group.id} value={String(group.id)}>
                    {group.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <div className="min-w-0 space-y-0.5">
                <h3 className="text-foreground text-sm font-medium">Channel groups</h3>
                <p className="text-muted-foreground text-xs">
                  Hidden groups are left out of All Channels. Their favorites still show under
                  Favorites, and search still finds them.
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={hiddenGroupIds.length === 0 && groupOrder.length === 0}
                onClick={() => update({ hiddenGroupIds: [], groupOrder: [] })}
              >
                <RotateCcw className="size-3.5" aria-hidden="true" />
                Reset groups
              </Button>
            </div>
            <ReorderList
              items={groupItems}
              label="Channel groups"
              onReorder={handleReorderGroups}
              className="max-h-96"
              renderActions={(item) => (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Show ${item.name}`}
                  aria-pressed={!item.dimmed}
                  onClick={() => handleToggleGroup(Number(item.id))}
                >
                  {item.dimmed ? (
                    <EyeOff className="size-4" aria-hidden="true" />
                  ) : (
                    <Eye className="size-4" aria-hidden="true" />
                  )}
                </Button>
              )}
            />
          </div>
        </>
      ) : null}
    </section>
  );
}
