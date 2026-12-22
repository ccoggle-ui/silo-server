// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { useReturnFocus } from "./useReturnFocus";

interface Shortcut {
  /** Alternatives, any of which works. */
  keys: readonly string[];
  action: string;
}

/** Mirrors the key handlers in useShortcutsHotkey, TvGuidePage, LiveTvPlayer and MultiViewPage. */
const SHORTCUT_SECTIONS: readonly { title: string; shortcuts: readonly Shortcut[] }[] = [
  {
    title: "Live TV pages and players",
    shortcuts: [{ keys: ["?"], action: "Show this list" }],
  },
  {
    title: "TV Guide",
    shortcuts: [
      { keys: ["↑", "↓"], action: "Previous or next channel" },
      { keys: ["←", "→"], action: "Previous or next program" },
      { keys: ["Enter"], action: "Program details" },
      { keys: ["N"], action: "Jump to now" },
    ],
  },
  {
    title: "Player",
    shortcuts: [
      { keys: ["Space", "K"], action: "Play or pause" },
      { keys: ["↑", "Page Up"], action: "Channel up: the previous in the list" },
      { keys: ["↓", "Page Down"], action: "Channel down: the next in the list" },
      { keys: ["0-9", "."], action: "Type a channel number" },
      { keys: ["Enter"], action: "Go to the typed number" },
      { keys: ["Backspace"], action: "Delete the last typed digit" },
      { keys: ["L"], action: "Last channel" },
      { keys: ["G"], action: "Show or hide the mini guide" },
      { keys: ["I"], action: "Show or hide program info" },
      { keys: ["M"], action: "Mute or unmute" },
      { keys: ["F"], action: "Full screen" },
      { keys: ["P"], action: "Picture in picture" },
      { keys: ["Esc"], action: "Close the open panel or clear the typed number" },
    ],
  },
  {
    title: "Multi-view",
    shortcuts: [
      { keys: ["1-4"], action: "Play sound from that tile" },
      { keys: ["A"], action: "Add a channel" },
      { keys: ["F"], action: "Full screen" },
    ],
  },
];

export interface LiveTvShortcutsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function LiveTvShortcutsDialog({ open, onOpenChange }: LiveTvShortcutsDialogProps) {
  const returnFocus = useReturnFocus();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent {...returnFocus}>
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>
            In the guide, select the schedule grid first to use the arrow keys and Enter.
          </DialogDescription>
        </DialogHeader>

        {SHORTCUT_SECTIONS.map((section) => (
          <section key={section.title} aria-label={section.title} className="space-y-1.5">
            <h3 className="text-muted-foreground text-xs font-semibold tracking-wider uppercase">
              {section.title}
            </h3>
            <dl className="divide-border/60 border-border/80 bg-card/70 divide-y rounded-xl border">
              {section.shortcuts.map((shortcut) => (
                <div
                  key={shortcut.action}
                  className="flex items-center justify-between gap-4 px-3 py-2"
                >
                  <dt className="text-foreground min-w-0 text-sm">{shortcut.action}</dt>
                  <dd className="flex shrink-0 items-center gap-1.5">
                    {shortcut.keys.map((key) => (
                      <Kbd key={key} className="text-foreground text-xs">
                        {key}
                      </Kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </DialogContent>
    </Dialog>
  );
}

export default LiveTvShortcutsDialog;
