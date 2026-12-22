// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useEffect, useMemo, useRef, type ReactNode, type RefObject } from "react";
import { ChevronDown, MapPin, RefreshCw } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { GatewayProblemError } from "../api/gatewayClient";
import {
  useLiveTvAccess,
  useSportsGameDetail,
  useSportsGameEnrichment,
  useSportsTeams,
} from "../api/queries";
import type {
  OddsLineDto,
  ScheduleGameDto,
  SportsBroadcastDto,
  SportsGameChannelDto,
  SportsInjuryTeamDto,
  SportsTeamDto,
} from "../api/types";
import { gameTeamPath } from "../sports/hub/followedTeams";
import { RemindButton } from "../sports/hub/RemindButton";
import { localDayOf } from "../sports/hubSections";
import { prepareSportsWatch } from "../player/sportsWatch";
import { isScoreHidden, normalizeGameState } from "../sports/spoiler";
import {
  channelKind,
  channelStationLabel,
  groupChannelsByKind,
  isExpectedChannel,
  rankChannelsByTuneOrder,
  tuneOrder,
  type SportsTuneTarget,
} from "../sports/tuneOrder";
import { BOARD_FOCUS_INSET } from "../sports/ui/boardClasses";
import { BoardButton, BoardDialogHeader, BoardNote, BoardSection } from "../sports/ui/BoardKit";
import { BOARD_NEUTRAL, channelTag, teamPaint } from "../sports/ui/boardPaint";
import { ChannelSection, type ChannelItem } from "../sports/ui/ChannelSection";
import { fitWord } from "../sports/ui/fitWord";
import { FollowButton } from "../sports/ui/FollowButton";
import {
  canRemind,
  formatDateTime,
  formatStart,
  matchupTitle,
  teamCode,
  teamShortName,
} from "../sports/ui/gameText";
import { RevealRow } from "../sports/ui/RevealRow";
import { Scoreboard } from "../sports/ui/Scoreboard";
import { useFollowToggle } from "../sports/ui/useFollowToggle";
import { useReturnFocus } from "./useReturnFocus";

const NO_TEAMS: SportsTeamDto[] = [];

function gameStateRank(state: string): number {
  switch (normalizeGameState(state)) {
    case "unknown":
      return 0;
    case "pre":
      return 1;
    case "delayed":
      return 2;
    case "in":
      return 3;
    case "post":
    case "postponed":
    case "canceled":
      return 4;
  }
}

function resolveEffectiveGame(
  parent: ScheduleGameDto,
  detail: ScheduleGameDto | undefined,
): ScheduleGameDto {
  if (!detail) {
    return parent;
  }
  const aliases = [
    ...new Set([
      ...(parent.aliases ?? []),
      ...(detail.aliases ?? []),
      ...(detail.id !== parent.id ? [detail.id] : []),
    ]),
  ];
  if (gameStateRank(detail.state) > gameStateRank(parent.state)) {
    return { ...detail, id: parent.id, aliases };
  }
  return aliases.length === (parent.aliases ?? []).length ? parent : { ...parent, aliases };
}

function shouldHideOdds(
  game: ScheduleGameDto,
  line: OddsLineDto,
  scoresHidden: boolean,
  nowMs: number,
): boolean {
  if (!scoresHidden) {
    return false;
  }
  const asOfMs = Date.parse(line.asOfUtc);
  const startMs = Date.parse(game.startUtc);
  if (Number.isFinite(asOfMs) && Number.isFinite(startMs) && asOfMs <= startMs) {
    return false;
  }
  if (isScoreHidden(game.state, true)) {
    return true;
  }
  if (Number.isFinite(asOfMs) && Number.isFinite(startMs) && asOfMs > startMs) {
    return true;
  }
  return !Number.isFinite(asOfMs) && Number.isFinite(startMs) && startMs <= nowMs;
}

export interface SportsGameDetailSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  baseUrl: string | null;
  tz: string;
  /** The board's live-merged copy, shown at once while channels and enrichment load. */
  game: ScheduleGameDto | null;
  nowMs: number;
  /** The viewer's setting. `isRevealed` lifts it for this game. */
  hideScores: boolean;
  isRevealed: boolean;
  onRevealedChange: (game: ScheduleGameDto, isRevealed: boolean) => void;
  /** Where the sheet opens: the scoreboard, or straight at the channel list. */
  section?: "overview" | "channels";
}

export function SportsGameDetailSheet({
  open,
  onOpenChange,
  game,
  section = "overview",
  ...details
}: SportsGameDetailSheetProps) {
  const returnFocus = useReturnFocus();
  const channelsRef = useRef<HTMLDivElement>(null);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        {...returnFocus}
        side="right"
        showCloseButton={false}
        className="sports-board w-full gap-0 p-0 sm:max-w-xl"
        onOpenAutoFocus={(event) => {
          returnFocus.onOpenAutoFocus();
          if (section === "channels" && channelsRef.current) {
            event.preventDefault();
            channelsRef.current.focus({ preventScroll: true });
            channelsRef.current.scrollIntoView({ block: "start" });
          }
        }}
      >
        {game ? (
          <SheetBody
            key={game.id}
            {...details}
            game={game}
            channelsRef={channelsRef}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function SheetBody({
  baseUrl,
  tz,
  game,
  nowMs,
  hideScores,
  isRevealed,
  onRevealedChange,
  channelsRef,
  onClose,
}: Omit<SportsGameDetailSheetProps, "open" | "onOpenChange" | "game" | "section"> & {
  game: ScheduleGameDto;
  channelsRef: RefObject<HTMLDivElement | null>;
  onClose: () => void;
}) {
  const { me } = useLiveTvAccess();
  const hasTeamPages = Boolean(me?.features?.includes("sports.teams"));
  const hasTeamChannels = Boolean(me?.features?.includes("sports.teamChannels"));
  const detailQuery = useSportsGameDetail(baseUrl, game.id, tz);
  const enrichmentQuery = useSportsGameEnrichment(baseUrl, game.id);
  const teamsQuery = useSportsTeams(baseUrl, hasTeamPages);
  const follows = useFollowToggle(baseUrl);

  const catalogue = useMemo(
    () =>
      hasTeamPages
        ? (teamsQuery.data?.leagues.flatMap((league) => league.teams) ?? NO_TEAMS)
        : NO_TEAMS,
    [hasTeamPages, teamsQuery.data],
  );
  const detail = detailQuery.data;
  const effectiveGame = useMemo(
    () => resolveEffectiveGame(game, detail?.game),
    [detail?.game, game],
  );
  const channels = detail?.channels;
  const tuneTargets = useMemo(
    () => tuneOrder(channels ?? [], hasTeamChannels),
    [channels, hasTeamChannels],
  );
  const today = localDayOf(nowMs, tz);
  const venue = [detail?.venue?.name, detail?.venue?.city]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(", ");

  const enrichment = enrichmentQuery.data;
  const line =
    (enrichment?.odds.state === "ok" ? enrichment.odds.line : undefined) ??
    detail?.game.odds ??
    game.odds;
  // Odds from after the start tell who is ahead.
  const scoresHidden = hideScores && !isRevealed;
  const odds = line && shouldHideOdds(effectiveGame, line, scoresHidden, nowMs) ? undefined : line;
  const injuredTeams =
    enrichment?.injuries.state === "ok"
      ? enrichment.injuries.teams.filter((team) => team.entries.length > 0)
      : [];
  const teams = [effectiveGame.away, effectiveGame.home].filter((team) => team !== undefined);

  // The sheet opened at its channel list before there was one to scroll to.
  const isLoadingChannels = detailQuery.isLoading;
  useEffect(() => {
    const list = channelsRef.current;
    if (!isLoadingChannels && list && document.activeElement === list) {
      list.scrollIntoView({ block: "start" });
    }
  }, [channelsRef, isLoadingChannels]);

  return (
    <>
      <BoardDialogHeader>
        <SheetTitle
          style={fitWord(matchupTitle(effectiveGame, true))}
          className="board-fit leading-tight font-bold tracking-wide uppercase"
        >
          {matchupTitle(effectiveGame, true)}
        </SheetTitle>
      </BoardDialogHeader>
      <div className="overlay-scroll min-h-0 flex-1 scroll-pt-14 overflow-y-auto overscroll-contain px-[min(1rem,5vw)] pt-4 pb-8">
        <div className="@container/sheet space-y-6">
          <div className="space-y-2">
            <div className="bg-(--board-panel)">
              <Scoreboard
                game={effectiveGame}
                hideScores={scoresHidden}
                nowMs={nowMs}
                tz={tz}
                today={today}
                teamPath={(team) => gameTeamPath(effectiveGame.league, team, catalogue)}
                onFollowLink={onClose}
              />
              <SheetDescription className="flex flex-wrap gap-x-4 gap-y-1 px-3 py-2.5 text-base leading-snug">
                <span>{formatDateTime(effectiveGame.startUtc, tz)}</span>
                {venue ? (
                  <span className="flex min-w-0 items-start gap-1.5">
                    <MapPin className="mt-1 size-4 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 wrap-anywhere">{venue}</span>
                  </span>
                ) : null}
              </SheetDescription>
            </div>
            <RevealRow
              game={effectiveGame}
              hideScores={hideScores}
              isRevealed={isRevealed}
              onRevealedChange={onRevealedChange}
            />
            {canRemind(effectiveGame, nowMs) ? (
              <RemindButton
                baseUrl={baseUrl}
                game={effectiveGame}
                channelId={channels ? (tuneTargets[0]?.streamId ?? null) : undefined}
              />
            ) : null}
            {teams.length > 0 ? (
              <div className="grid gap-2 @[22rem]/sheet:grid-cols-2">
                {teams.map((team, index) => (
                  <FollowButton
                    key={index}
                    {...follows.buttonProps(effectiveGame.league, team)}
                    variant="named"
                    shownName={teamShortName(team)}
                    className="@max-[10.5rem]/sheet:flex-col"
                  />
                ))}
              </div>
            ) : null}
          </div>

          <div
            ref={channelsRef}
            role="region"
            aria-label="Watch on"
            tabIndex={-1}
            className="space-y-6 outline-none"
          >
            {detailQuery.isLoading ? (
              <div role="status" aria-label="Loading channels" className="space-y-2">
                {[0, 1, 2].map((index) => (
                  <Skeleton key={index} className="h-16 w-full rounded-none" />
                ))}
              </div>
            ) : detailQuery.isError && !detail ? (
              <BoardSection title="Channels">
                <BoardNote>
                  {detailQuery.error instanceof GatewayProblemError &&
                  detailQuery.error.status === 404
                    ? "This game is no longer on the schedule."
                    : "Channels for this game could not be loaded."}
                </BoardNote>
                <BoardButton onClick={() => void detailQuery.refetch()}>
                  <RefreshCw aria-hidden="true" />
                  Retry
                </BoardButton>
              </BoardSection>
            ) : channels && channels.length > 0 ? (
              <GameChannels
                game={effectiveGame}
                channels={channels}
                tuneTargets={tuneTargets}
                teamChannels={hasTeamChannels}
                nowMs={nowMs}
                tz={tz}
                today={today}
              />
            ) : (
              <BoardSection title="Channels">
                <BoardNote>
                  No channel found for this game yet.
                  {effectiveGame.availability === "pending"
                    ? " Channels are matched closer to the start time."
                    : null}
                </BoardNote>
              </BoardSection>
            )}
          </div>

          {odds ? <OddsSection line={odds} game={effectiveGame} tz={tz} /> : null}
          <BroadcastsSection game={effectiveGame} broadcasts={detail?.broadcasts ?? []} />
          {injuredTeams.length > 0 ? (
            <InjuriesSection game={effectiveGame} teams={injuredTeams} />
          ) : null}
          {enrichmentQuery.isLoading && !odds ? (
            <Skeleton aria-hidden="true" className="h-24 w-full rounded-none" />
          ) : null}
        </div>
      </div>
    </>
  );
}

/** The guide's title of a channel, unless it only repeats the channel or the game. */
function programmeOf(channel: SportsGameChannelDto, game: ScheduleGameDto): string | null {
  const title = channel.title.trim();
  const known = [channel.name, game.title, matchupTitle(game), matchupTitle(game, true)];
  return title && !known.some((text) => text.trim().toLowerCase() === title.toLowerCase())
    ? title
    : null;
}

function GameChannels({
  game,
  channels,
  tuneTargets,
  teamChannels,
  nowMs,
  tz,
  today,
}: {
  game: ScheduleGameDto;
  channels: readonly SportsGameChannelDto[];
  tuneTargets: readonly SportsTuneTarget[];
  teamChannels: boolean;
  nowMs: number;
  tz: string;
  today: string;
}) {
  const ordered = useMemo(() => {
    const seen = new Set<string>();
    const unique = channels.filter((channel) => {
      if (seen.has(channel.id)) {
        return false;
      }
      seen.add(channel.id);
      return true;
    });
    return rankChannelsByTuneOrder(unique, tuneTargets);
  }, [channels, tuneTargets]);
  const groups = useMemo(
    () => (teamChannels ? groupChannelsByKind(ordered) : null),
    [ordered, teamChannels],
  );
  const watchList = useMemo(
    () => prepareSportsWatch(game.title, tuneTargets),
    [game.title, tuneTargets],
  );
  const streamIds = useMemo(
    () => new Map(tuneTargets.map((target) => [target.channelId, target.streamId])),
    [tuneTargets],
  );

  const toItem = (channel: SportsGameChannelDto): ChannelItem => {
    const expected = isExpectedChannel(channel, teamChannels);
    const startMs = channel.airStartUtc ? Date.parse(channel.airStartUtc) : NaN;
    const name = channel.name.trim();
    return {
      channelId: channel.id,
      streamId: streamIds.get(channel.id) ?? null,
      watchList,
      kind: channelKind(channel.source),
      showKind: false,
      name: name || channel.title,
      number: channel.num,
      station: channelStationLabel(channel),
      expected,
      airing: channel.onNow
        ? // "On now" would promise what is only expected.
          expected
          ? null
          : "On now"
        : channel.airStartUtc && startMs > nowMs
          ? `Starts ${formatStart(channel.airStartUtc, tz, localDayOf(startMs, tz) !== today)}`
          : null,
      programme: name ? programmeOf(channel, game) : null,
      tag: channelTag(channel, game),
    };
  };

  if (!groups) {
    return <ChannelSection title="Channels" channels={ordered.map(toItem)} pinTitle />;
  }
  return groups.map((group) => (
    <ChannelSection
      key={group.kind}
      title={group.label}
      channels={group.channels.map(toItem)}
      pinTitle
    />
  ));
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap gap-x-4 @[22rem]/sheet:flex-nowrap">
      <dt className="text-muted-foreground w-32 shrink-0 tracking-wide wrap-anywhere uppercase">
        {label}
      </dt>
      <dd className="min-w-0 wrap-anywhere">{children}</dd>
    </div>
  );
}

const FACT_LIST = "bg-card space-y-1.5 px-4 py-3 text-base leading-snug";

function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

function OddsSection({ line, game, tz }: { line: OddsLineDto; game: ScheduleGameDto; tz: string }) {
  const spread = line.details || (line.spread === undefined ? null : signed(line.spread));
  const moneyline = [
    { code: game.away ? teamCode(game.away) : "Away", value: line.awayMoneyline },
    { code: game.home ? teamCode(game.home) : "Home", value: line.homeMoneyline },
  ]
    .flatMap(({ code, value }) => (value === undefined ? [] : [`${code} ${signed(value)}`]))
    .join(" · ");
  if (!spread && line.overUnder === undefined && !moneyline) {
    return null;
  }
  return (
    <BoardSection title="Odds">
      <div className={FACT_LIST}>
        <dl className="space-y-1.5">
          {spread ? <Fact label="Spread">{spread}</Fact> : null}
          {line.overUnder !== undefined ? <Fact label="Over/under">{line.overUnder}</Fact> : null}
          {moneyline ? <Fact label="Moneyline">{moneyline}</Fact> : null}
        </dl>
        <p className="text-muted-foreground text-sm">
          {line.provider}, as of {formatDateTime(line.asOfUtc, tz)}
        </p>
      </div>
    </BoardSection>
  );
}

function marketLabel(market: string, game: ScheduleGameDto): string {
  const key = market.trim().toLowerCase();
  const side = key === "home" ? game.home : key === "away" ? game.away : undefined;
  if (side) {
    return teamShortName(side);
  }
  return key === "national" ? "National TV" : market.trim() || "TV";
}

function BroadcastsSection({
  game,
  broadcasts,
}: {
  game: ScheduleGameDto;
  broadcasts: readonly SportsBroadcastDto[];
}) {
  const network = game.network?.trim();
  const markets = broadcasts.filter(({ names }) => names.length > 0);
  if (markets.length === 0 && !network) {
    return null;
  }
  return (
    <BoardSection title="Broadcasts">
      <dl className={FACT_LIST}>
        {markets.length > 0 ? (
          markets.map(({ market, names }, index) => (
            <Fact key={index} label={marketLabel(market, game)}>
              {[...new Set(names)].join(", ")}
            </Fact>
          ))
        ) : (
          <Fact label="TV">{network}</Fact>
        )}
      </dl>
    </BoardSection>
  );
}

function formatReturnDate(raw: string): string {
  const ms = Date.parse(raw);
  if (!/^\d{4}-\d{2}-\d{2}/.test(raw) || !Number.isFinite(ms)) {
    return raw;
  }
  // A calendar date, so read it in UTC or it can slip to the previous day.
  return new Date(ms).toLocaleDateString(undefined, {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  });
}

function InjuriesSection({ game, teams }: { game: ScheduleGameDto; teams: SportsInjuryTeamDto[] }) {
  return (
    <BoardSection title="Injuries">
      {teams.map((report) => {
        const team = [game.away, game.home].find(
          (side) => side?.espnId && side.espnId === report.espnId,
        );
        const color = team ? teamPaint(game.league, team).slab : BOARD_NEUTRAL;
        return (
          <details
            key={report.espnId || report.name}
            style={{ borderColor: color }}
            className="group bg-card border-t-4"
          >
            <summary
              className={cn(
                "hover:bg-accent flex min-h-11 cursor-pointer list-none items-center gap-3 px-[min(1rem,5cqi)] py-2 text-lg leading-tight font-bold transition-colors [&::-webkit-details-marker]:hidden",
                BOARD_FOCUS_INSET,
              )}
            >
              <span className="min-w-0 flex-1 tracking-wide wrap-anywhere uppercase">
                {team ? teamShortName(team) : report.name}
              </span>
              <span className="text-muted-foreground">
                {report.entries.length}
                <span className="sr-only"> injured</span>
              </span>
              <ChevronDown
                className="size-5 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none"
                aria-hidden="true"
              />
            </summary>
            <ul className="divide-border divide-y px-4 pb-2">
              {report.entries.map((entry, index) => {
                const note = [
                  entry.type,
                  entry.detail,
                  entry.returnDate ? `Est. return ${formatReturnDate(entry.returnDate)}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <li
                    key={`${entry.name}-${index}`}
                    className="flex flex-wrap items-start justify-between gap-x-3 py-2.5"
                  >
                    <div className="min-w-0 flex-[1_1_12rem]">
                      <p className="text-base leading-snug wrap-anywhere">
                        {[entry.name, entry.position].filter(Boolean).join(" · ")}
                      </p>
                      {note ? (
                        <p className="text-muted-foreground text-sm leading-snug wrap-anywhere">
                          {note}
                        </p>
                      ) : null}
                    </div>
                    <span className="text-muted-foreground text-base leading-snug tracking-wide uppercase">
                      {entry.status}
                    </span>
                  </li>
                );
              })}
            </ul>
          </details>
        );
      })}
    </BoardSection>
  );
}

export default SportsGameDetailSheet;
