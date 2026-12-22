// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { cn } from "@/lib/utils";
import { BOARD_FOCUS_INSET } from "./boardClasses";
import { BoardButton, BoardSection } from "./BoardKit";
import { ChannelButton, type ChannelButtonProps } from "./ChannelButton";
import { channelCountLabel } from "./gameText";

/** How many channels a section lists before the viewer asks for all of them. */
const FOLDED_CHANNELS = 6;

export type ChannelItem = Omit<ChannelButtonProps, "className">;

export interface ChannelSectionProps {
  title: string;
  /** In tune order, each `channelId` once. */
  channels: readonly ChannelItem[];
  /** Keeps the title and "Show fewer" in view while all channels are listed. */
  pinTitle?: boolean;
}

/** A titled list of channels: the first few, then a button for the rest. */
export function ChannelSection({ title, channels, pinTitle = false }: ChannelSectionProps) {
  const [showAll, setShowAll] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  const allButtonRef = useRef<HTMLButtonElement>(null);
  const canFold = channels.length > FOLDED_CHANNELS;
  const isUnfolded = canFold && showAll;
  const shown = canFold && !showAll ? channels.slice(0, FOLDED_CHANNELS) : channels;

  // Each button goes away when it is pressed, so focus moves to where the list changed.
  const unfold = () => {
    flushSync(() => setShowAll(true));
    listRef.current?.children[FOLDED_CHANNELS]?.querySelector<HTMLElement>("a, button")?.focus();
  };
  const fold = () => {
    flushSync(() => setShowAll(false));
    allButtonRef.current?.focus();
  };

  return (
    <BoardSection
      title={title}
      pinHeader={pinTitle && isUnfolded}
      action={
        isUnfolded ? (
          <BoardButton aria-label={`Show fewer, ${title}`} onClick={fold}>
            Show fewer
          </BoardButton>
        ) : null
      }
    >
      <ul ref={listRef} className="space-y-2">
        {shown.map((channel) => (
          <li
            key={channel.channelId}
            // Of a list of hundreds, only the channels on screen are laid out and painted.
            className={cn(
              "flex min-w-0",
              isUnfolded && "[contain-intrinsic-size:auto_4rem] [content-visibility:auto]",
            )}
          >
            <ChannelButton {...channel} className={cn("flex-1", BOARD_FOCUS_INSET)} />
          </li>
        ))}
      </ul>
      {canFold && !showAll ? (
        <BoardButton
          ref={allButtonRef}
          aria-label={`All ${channelCountLabel(channels.length)}, ${title}`}
          onClick={unfold}
          className="w-full"
        >
          All {channelCountLabel(channels.length)}
        </BoardButton>
      ) : null}
    </BoardSection>
  );
}
