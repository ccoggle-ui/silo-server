// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { Video } from "lucide-react";
import { useRecordingPreferences } from "../prefs/recordingPreferences";
import { RecordingPaddingSelect } from "./RecordingPaddingSelect";

const PADDING_FIELDS = [
  {
    name: "padStartMinutes",
    label: "Start early",
    description: "Begin recording before the program starts.",
  },
  {
    name: "padEndMinutes",
    label: "End late",
    description: "Keep recording after the program ends, in case it runs over.",
  },
] as const;

export function RecordingPreferencesSection() {
  const { preferences, update } = useRecordingPreferences();

  return (
    <section
      aria-labelledby="livetv-recordings-heading"
      className="border-border bg-card min-w-0 space-y-5 rounded-2xl border p-5 sm:p-6"
    >
      <div className="flex items-start gap-3">
        <div className="bg-muted text-foreground flex size-10 shrink-0 items-center justify-center rounded-xl">
          <Video className="size-5" aria-hidden="true" />
        </div>
        <div className="space-y-1">
          <h2
            id="livetv-recordings-heading"
            className="text-foreground text-base font-semibold tracking-tight"
          >
            Recordings
          </h2>
          <p className="text-muted-foreground text-sm">
            Used for new recordings. Stored on this device for your current profile.
          </p>
        </div>
      </div>

      {PADDING_FIELDS.map(({ name, label, description }) => (
        <div key={name} className="flex items-center justify-between gap-4">
          <div className="min-w-0 space-y-0.5">
            <label
              htmlFor={`livetv-${name}`}
              className="text-foreground block w-fit text-sm font-medium"
            >
              {label}
            </label>
            <p id={`livetv-${name}-help`} className="text-muted-foreground text-xs">
              {description}
            </p>
          </div>
          <RecordingPaddingSelect
            id={`livetv-${name}`}
            minutes={preferences[name]}
            onChange={(minutes) => update({ [name]: minutes })}
            aria-describedby={`livetv-${name}-help`}
            className="w-32 shrink-0"
          />
        </div>
      ))}
    </section>
  );
}
