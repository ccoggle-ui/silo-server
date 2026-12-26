// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { RECORDING_PADDING_CHOICES } from "../prefs/recordingPreferences";

function formatChoice(minutes: number): string {
  if (minutes === 0) {
    return "None";
  }
  return minutes === 1 ? "1 minute" : `${minutes} minutes`;
}

export interface RecordingPaddingSelectProps {
  /** Ties the control to its `<label>`. */
  id: string;
  minutes: number;
  onChange: (minutes: number) => void;
  disabled?: boolean;
  className?: string;
  "aria-describedby"?: string;
}

export function RecordingPaddingSelect({
  id,
  minutes,
  onChange,
  disabled,
  className,
  "aria-describedby": describedBy,
}: RecordingPaddingSelectProps) {
  return (
    <Select
      value={String(minutes)}
      onValueChange={(value) => onChange(Number(value))}
      disabled={disabled}
    >
      <SelectTrigger
        id={id}
        size="sm"
        aria-describedby={describedBy}
        className={cn("max-sm:min-h-11", className)}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        {RECORDING_PADDING_CHOICES.map((choice) => (
          <SelectItem key={choice} value={String(choice)}>
            {formatChoice(choice)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
