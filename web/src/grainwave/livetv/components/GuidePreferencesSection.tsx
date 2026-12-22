// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useMemo } from "react";
import { CalendarDays, Check } from "lucide-react";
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
import { ChannelGroupEditor } from "./EditGroupsDialog";

const DENSITY_OPTIONS: readonly { value: GuideDensity; label: string; description: string }[] = [
  { value: "comfortable", label: "Comfortable", description: "Taller rows, easier to read." },
  { value: "compact", label: "Compact", description: "Shorter rows, more channels on screen." },
];

export function GuidePreferencesSection({ baseUrl }: { baseUrl: string | null }) {
  const { preferences, update } = useGuidePreferences();
  const { hiddenGroupIds, groupOrder, groupNames, density, genreColors, defaultGroup } =
    preferences;
  const { data } = useLiveTvChannels(baseUrl);

  const rawGroups = useMemo(() => data?.groups ?? [], [data?.groups]);
  const channels = useMemo(() => data?.channels ?? [], [data?.channels]);

  const groups = useMemo(
    () => orderGroups(rawGroups, channels, groupOrder, groupNames),
    [rawGroups, channels, groupOrder, groupNames],
  );
  const visibleGroups = groups.filter((group) => !hiddenGroupIds.includes(group.id));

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
            Tint guide programs by genre, such as sports, news, and movies.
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

          <ChannelGroupEditor
            rawGroups={rawGroups}
            channels={channels}
            baseUrl={baseUrl}
            showHeading
            listClassName="max-h-96"
          />
        </>
      ) : null}
    </section>
  );
}
