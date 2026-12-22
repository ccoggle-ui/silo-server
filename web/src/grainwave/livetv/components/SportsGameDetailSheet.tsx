// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
/* eslint-disable react-refresh/only-export-components -- the sheet and the game status helpers the Sports Hub page shares with it */
import { useRef, type CSSProperties } from "react";
import { useNavigate } from "react-router";
import {
  Bell,
  BellRing,
  Check,
  ChevronDown,
  Loader2,
  MapPin,
  Play,
  Plus,
  RefreshCw,
  Tv,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { GatewayProblemError } from "../api/gatewayClient";
import {
  useLiveTvReminders,
  useSportsGameDetail,
  useSportsGameEnrichment,
  useToggleLiveTvReminder,
} from "../api/queries";
import type {
  OddsLineDto,
  ScheduleGameDto,
  SportsGameChannelDto,
  SportsInjuryTeamDto,
} from "../api/types";
import { parseSportsChannelId } from "../player/recordingPlayback";
import {
  findTeamFollow,
  followKey,
  hasScore,
  leagueLabel,
  showErrorToast,
  SportsTeamBadge,
  teamAccent,
  TeamScore,
  useTeamFollows,
  type SportsTeam,
} from "./SportsTeamBadge";
import { useReturnFocus } from "./useReturnFocus";

const ASSUMED_GAME_LENGTH_MS = 4 * 60 * 60_000;

export type GamePhase = "live" | "upcoming" | "final";

/** Places a game on the board. Events without a scoreboard ("unknown") go by the clock. */
export function gamePhase(game: ScheduleGameDto, nowMs: number): GamePhase {
  switch (game.state) {
    case "in":
      return "live";
    case "post":
    case "postponed":
    case "canceled":
      return "final";
    case "pre":
    case "delayed":
      return "upcoming";
  }
  const startMs = Date.parse(game.startUtc);
  if (startMs > nowMs) {
    return "upcoming";
  }
  const endMs = game.endUtc ? Date.parse(game.endUtc) : startMs + ASSUMED_GAME_LENGTH_MS;
  return game.onNow || endMs > nowMs ? "live" : "final";
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatIn(iso: string, tz: string, style: "time" | "dayTime"): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    return "Time TBD";
  }
  const key = `${tz}|${style}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(undefined, {
      timeZone: tz,
      hour: "numeric",
      minute: "2-digit",
      ...(style === "dayTime" ? { weekday: "short", month: "short", day: "numeric" } : {}),
    });
    formatters.set(key, formatter);
  }
  return formatter.format(ms);
}

export function formatGameTime(iso: string, tz: string): string {
  return formatIn(iso, tz, "time");
}

export function formatGameDayTime(iso: string, tz: string): string {
  return formatIn(iso, tz, "dayTime");
}

/** Clock, start time, or result label. Finals drop "OT"-style detail while scores are hidden. */
export function gameStatusLabel(
  game: ScheduleGameDto,
  phase: GamePhase,
  tz: string,
  hideScores: boolean,
): string {
  if (phase === "live") {
    return game.state === "in" ? game.detail || "In progress" : "On now";
  }
  if (phase === "upcoming") {
    return game.state === "delayed" ? "Delayed" : formatGameTime(game.startUtc, tz);
  }
  switch (game.state) {
    case "postponed":
      return "Postponed";
    case "canceled":
      return "Canceled";
    case "post":
      return hideScores ? "Final" : game.detail || "Final";
    default:
      return "Ended";
  }
}

/** True for the side that is behind, or that lost. */
export function isTrailing(
  team: SportsTeam | undefined,
  opponent: SportsTeam | undefined,
  hideScores: boolean,
): boolean {
  if (hideScores || !team || !opponent) {
    return false;
  }
  if (team.winner || opponent.winner) {
    return Boolean(opponent.winner);
  }
  return hasScore(team) && hasScore(opponent) && Number(team.score) < Number(opponent.score);
}

export function LiveDot({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "bg-destructive size-2 shrink-0 animate-pulse rounded-full motion-reduce:animate-none",
        className,
      )}
    />
  );
}

export function LivePill({ label = "Live" }: { label?: string }) {
  return (
    <span className="bg-destructive-fill text-destructive-foreground inline-flex shrink-0 items-center gap-1.5 rounded-sm px-2 py-0.5 text-xs font-bold tracking-widest uppercase">
      <LiveDot className="bg-destructive-foreground size-1.5" />
      {label}
    </span>
  );
}

export function LeaguePill({ game, className }: { game: ScheduleGameDto; className?: string }) {
  return (
    <span
      className={cn(
        "bg-foreground/12 text-foreground inline-flex shrink-0 items-center rounded-sm px-2 py-0.5 text-xs font-bold tracking-wider whitespace-nowrap uppercase",
        className,
      )}
    >
      {leagueLabel(game.league, game.leagueName)}
    </span>
  );
}

function formatMoneyline(value: number | undefined): string | null {
  return value === undefined ? null : value > 0 ? `+${value}` : String(value);
}

function channelSourceLabel(source: string): string {
  switch (source.toLowerCase()) {
    case "teamarr":
      return "Teamarr";
    case "linear":
    case "guide":
      return "Guide";
    default:
      return source;
  }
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

const SECTION_HEADING =
  "text-muted-foreground text-xs font-bold tracking-widest uppercase outline-none";

interface TeamRowProps {
  game: ScheduleGameDto;
  team: SportsTeam;
  opponent: SportsTeam | undefined;
  showScore: boolean;
  showRecord: boolean;
  hideScores: boolean;
  isFollowed: boolean;
  isPending: boolean;
  onToggleFollow: () => void;
}

function TeamRow({
  game,
  team,
  opponent,
  showScore,
  showRecord,
  hideScores,
  isFollowed,
  isPending,
  onToggleFollow,
}: TeamRowProps) {
  return (
    <div
      className="bg-card relative flex items-center gap-3 overflow-hidden rounded-lg py-3 ps-5 pe-4"
      style={{ "--team": teamAccent(game.league, team) } as CSSProperties}
    >
      <span aria-hidden="true" className="absolute inset-y-0 start-0 w-1.5 bg-(--team)" />
      <SportsTeamBadge name={team.name} abbr={team.abbr} logo={team.logo} size="lg" />
      <div className="min-w-0 flex-1">
        <p className="text-foreground leading-tight font-bold wrap-anywhere">{team.name}</p>
        {showRecord && team.record ? (
          <p className="text-muted-foreground mt-0.5 text-xs tabular-nums">{team.record}</p>
        ) : null}
        <Button
          type="button"
          size="sm"
          variant={isFollowed ? "secondary" : "outline"}
          aria-pressed={isFollowed}
          aria-label={`${isFollowed ? "Following" : "Follow"} ${team.name}`}
          onClick={onToggleFollow}
          className="mt-2"
        >
          {isPending ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : isFollowed ? (
            <Check aria-hidden="true" />
          ) : (
            <Plus aria-hidden="true" />
          )}
          {isFollowed ? "Following" : "Follow"}
        </Button>
      </div>
      {showScore ? (
        <TeamScore
          team={team}
          hidden={hideScores}
          className={cn(
            "text-4xl",
            isTrailing(team, opponent, hideScores) && "text-muted-foreground",
          )}
        />
      ) : null}
    </div>
  );
}

function ChannelRow({
  channel,
  onWatch,
}: {
  channel: SportsGameChannelDto;
  onWatch: (channelId: number) => void;
}) {
  const channelId = parseSportsChannelId(channel.id);
  const number = String(channel.num ?? "").trim();
  const watchLabel = `Watch ${channel.name}`;

  return (
    <li className="bg-card flex items-center gap-3 rounded-lg px-3 py-3">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="flex min-w-0 items-baseline gap-2">
          {number ? (
            <span className="text-muted-foreground shrink-0 text-sm font-semibold tabular-nums">
              {number}
            </span>
          ) : null}
          <span className="text-foreground truncate text-sm font-bold">{channel.name}</span>
        </p>
        {channel.title ? (
          <p className="text-muted-foreground truncate text-xs">{channel.title}</p>
        ) : null}
        <p className="flex flex-wrap items-center gap-1.5">
          {channel.onNow ? <LivePill label="On now" /> : null}
          {channel.source ? (
            <span className="bg-foreground/8 text-muted-foreground rounded-sm px-2 py-0.5 text-xs font-medium">
              {channelSourceLabel(channel.source)}
            </span>
          ) : null}
        </p>
      </div>
      {channelId === null ? (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="secondary"
                aria-disabled="true"
                aria-label={watchLabel}
                className="cursor-not-allowed opacity-50"
              >
                <Play className="fill-current" aria-hidden="true" />
                Watch
              </Button>
            </TooltipTrigger>
            <TooltipContent>This channel can&rsquo;t be opened in the web player.</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      ) : (
        <Button type="button" aria-label={watchLabel} onClick={() => onWatch(channelId)}>
          <Play className="fill-current" aria-hidden="true" />
          Watch
        </Button>
      )}
    </li>
  );
}

function OddsSection({ line, game, tz }: { line: OddsLineDto; game: ScheduleGameDto; tz: string }) {
  const spread =
    line.details ||
    (line.spread === undefined ? null : line.spread > 0 ? `+${line.spread}` : `${line.spread}`);
  const stats = [
    { label: "Spread", value: spread },
    { label: "Over/under", value: line.overUnder === undefined ? null : String(line.overUnder) },
    { label: `${game.away?.abbr ?? "Away"} to win`, value: formatMoneyline(line.awayMoneyline) },
    { label: `${game.home?.abbr ?? "Home"} to win`, value: formatMoneyline(line.homeMoneyline) },
  ].filter((stat) => stat.value !== null);
  if (stats.length === 0) {
    return null;
  }

  return (
    <section aria-labelledby="sports-odds-heading" className="space-y-2.5">
      <h3 id="sports-odds-heading" className={SECTION_HEADING}>
        Odds
      </h3>
      <dl className="bg-card grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg px-4 py-3">
        {stats.map((stat) => (
          <div key={stat.label} className="min-w-0">
            <dt className="text-muted-foreground text-xs">{stat.label}</dt>
            <dd className="text-foreground font-bold wrap-anywhere tabular-nums">{stat.value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-muted-foreground text-xs">
        {line.provider}, as of {formatGameDayTime(line.asOfUtc, tz)}
      </p>
    </section>
  );
}

function injuryTone(status: string): string {
  const value = status.toLowerCase();
  if (/^(out|injured|ir|suspen)/.test(value)) {
    return "bg-destructive/15 text-destructive-label";
  }
  if (/doubtful|questionable|day-to-day|day to day|probable/.test(value)) {
    return "bg-warning/15 text-warning-label";
  }
  return "bg-foreground/8 text-muted-foreground";
}

function InjuriesSection({ teams }: { teams: SportsInjuryTeamDto[] }) {
  return (
    <section aria-labelledby="sports-injuries-heading" className="space-y-2.5">
      <h3 id="sports-injuries-heading" className={SECTION_HEADING}>
        Injuries
      </h3>
      {teams.map((team) => (
        <details key={team.espnId || team.name} className="group bg-card rounded-lg">
          <summary className="focus-visible:ring-ring/50 flex cursor-pointer list-none items-center gap-2 rounded-lg px-4 py-3 text-sm font-bold outline-none focus-visible:ring-[3px] [&::-webkit-details-marker]:hidden">
            <span className="min-w-0 flex-1 truncate">{team.name}</span>
            <span className="text-muted-foreground font-medium tabular-nums">
              {team.entries.length}
              <span className="sr-only"> injured</span>
            </span>
            <ChevronDown
              className="text-muted-foreground size-4 shrink-0 transition-transform group-open:rotate-180"
              aria-hidden="true"
            />
          </summary>
          <ul className="divide-border/60 divide-y px-4 pb-2">
            {team.entries.map((entry, index) => {
              const note = [
                entry.type,
                entry.detail,
                entry.returnDate ? `Est. return ${formatReturnDate(entry.returnDate)}` : null,
              ].filter(Boolean);
              return (
                <li
                  key={`${entry.name}-${index}`}
                  className="flex items-start justify-between gap-3 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="text-foreground text-sm font-medium">
                      {entry.name}
                      {entry.position ? (
                        <span className="text-muted-foreground font-normal"> {entry.position}</span>
                      ) : null}
                    </p>
                    {note.length > 0 ? (
                      <p className="text-muted-foreground mt-0.5 text-xs">{note.join(", ")}</p>
                    ) : null}
                  </div>
                  <span
                    className={cn(
                      "shrink-0 rounded-sm px-2 py-0.5 text-xs font-bold",
                      injuryTone(entry.status),
                    )}
                  >
                    {entry.status}
                  </span>
                </li>
              );
            })}
          </ul>
        </details>
      ))}
    </section>
  );
}

export interface SportsGameDetailSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  baseUrl: string | null;
  tz: string;
  /** The board's live-merged copy, shown at once while channels and enrichment load. */
  game: ScheduleGameDto | null;
  nowMs: number;
  hideScores: boolean;
  /** Where the sheet opens: the scoreboard, or straight at the channel list. */
  section?: "overview" | "channels";
}

export function SportsGameDetailSheet({
  open,
  onOpenChange,
  baseUrl,
  tz,
  game,
  nowMs,
  hideScores,
  section = "overview",
}: SportsGameDetailSheetProps) {
  const returnFocus = useReturnFocus();
  const channelsHeadingRef = useRef<HTMLHeadingElement>(null);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        {...returnFocus}
        side="right"
        className="w-full gap-0 p-0 sm:max-w-lg"
        onOpenAutoFocus={(event) => {
          returnFocus.onOpenAutoFocus();
          if (section === "channels" && channelsHeadingRef.current) {
            event.preventDefault();
            channelsHeadingRef.current.focus({ preventScroll: true });
            channelsHeadingRef.current.scrollIntoView({ block: "start" });
          }
        }}
      >
        {game ? (
          <SheetBody
            key={game.id}
            baseUrl={baseUrl}
            tz={tz}
            game={game}
            nowMs={nowMs}
            hideScores={hideScores}
            enabled={open}
            channelsHeadingRef={channelsHeadingRef}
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
  enabled,
  channelsHeadingRef,
  onClose,
}: {
  baseUrl: string | null;
  tz: string;
  game: ScheduleGameDto;
  nowMs: number;
  hideScores: boolean;
  enabled: boolean;
  channelsHeadingRef: React.RefObject<HTMLHeadingElement | null>;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const detailQuery = useSportsGameDetail(baseUrl, game.id, tz, enabled);
  const enrichmentQuery = useSportsGameEnrichment(baseUrl, game.id, enabled);
  const remindersQuery = useLiveTvReminders(baseUrl, enabled);
  const toggleReminder = useToggleLiveTvReminder(baseUrl);
  const { follows, isLoading, isError, pendingKey, followFor, toggleFollow } =
    useTeamFollows(baseUrl);

  const detail = detailQuery.data;
  const phase = gamePhase(game, nowMs);
  const statusLabel = gameStatusLabel(game, phase, tz, hideScores);
  const showScore =
    phase !== "upcoming" && Boolean(game.away && game.home) && hasScore(game.away ?? game.home);

  const channels = [...(detail?.channels ?? [])].sort(
    (a, b) => Number(b.onNow) - Number(a.onNow) || a.idx - b.idx,
  );
  const broadcasts = detail?.broadcasts ?? [];
  const networks = [...new Set(broadcasts.flatMap((broadcast) => broadcast.names))];
  if (networks.length === 0 && game.network) {
    networks.push(game.network);
  }

  const reminderChannelId =
    channels.map((channel) => parseSportsChannelId(channel.id)).find((id) => id !== null) ?? null;
  const hasReminder = (remindersQuery.data?.reminders ?? []).some(
    (reminder) => reminder.kind === "game" && reminder.refId === game.id,
  );
  // The gateway rejects a reminder without a channel, but an existing one can always be removed.
  const reminderNeedsChannel = !hasReminder && reminderChannelId === null;

  const enrichment = enrichmentQuery.data;
  const odds =
    (enrichment?.odds.state === "ok" ? enrichment.odds.line : undefined) ??
    detail?.game.odds ??
    game.odds;
  const injuredTeams =
    enrichment?.injuries.state === "ok"
      ? enrichment.injuries.teams.filter((team) => team.entries.length > 0)
      : [];

  const venue = [detail?.venue?.name, detail?.venue?.city].filter(Boolean).join(", ");

  const handleWatch = (channelId: number) => {
    onClose();
    void navigate(`/tv/watch/${channelId}`);
  };

  const handleToggleReminder = () => {
    toggleReminder.mutate(
      {
        kind: "game",
        refId: game.id,
        channelId: reminderChannelId === null ? "" : String(reminderChannelId),
        startUtc: game.startUtc,
        title: game.title,
      },
      {
        onError: (error) =>
          showErrorToast(
            error instanceof GatewayProblemError && error.status === 412
              ? "Your reminders were just changed somewhere else. Try again."
              : `Unable to update the reminder. ${error.message}`,
          ),
      },
    );
  };

  const teams = [
    { team: game.away, opponent: game.home },
    { team: game.home, opponent: game.away },
  ];

  return (
    <div className="flex-1 space-y-6 overflow-y-auto overscroll-contain px-5 pt-5 pb-8">
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 pe-8">
          <LeaguePill game={game} />
          {phase === "live" ? <LivePill label={game.state === "in" ? "Live" : "On now"} /> : null}
          {phase !== "live" || game.state === "in" ? (
            <span className="text-foreground text-sm font-bold tabular-nums">{statusLabel}</span>
          ) : null}
        </div>

        <SheetTitle className={cn("text-lg leading-snug", game.away && game.home && "sr-only")}>
          {game.title}
        </SheetTitle>

        {game.away || game.home ? (
          <div className="space-y-2">
            {teams.map(({ team, opponent }, index) => {
              if (!team) {
                return null;
              }
              const follow = followFor(game.league, team);
              return (
                <TeamRow
                  key={index}
                  game={game}
                  team={team}
                  opponent={opponent}
                  showScore={showScore}
                  // A finished game's record already counts its result.
                  showRecord={!(phase === "final" && hideScores)}
                  hideScores={hideScores}
                  isFollowed={Boolean(findTeamFollow(follows, game.league, team))}
                  isPending={pendingKey === followKey(follow)}
                  onToggleFollow={() => {
                    // Until follows load, a toggle could remove a team the button shows as new.
                    if (!isLoading && !isError) {
                      toggleFollow(follow);
                    } else if (isError) {
                      showErrorToast("Your teams could not be loaded. Try again in a moment.");
                    }
                  }}
                />
              );
            })}
          </div>
        ) : null}

        <SheetDescription className="flex flex-col gap-1">
          <span className="tabular-nums">{formatGameDayTime(game.startUtc, tz)}</span>
          {venue ? (
            <span className="flex items-start gap-1.5">
              <MapPin className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              {venue}
            </span>
          ) : null}
        </SheetDescription>

        {game.state === "pre" ? (
          <div className="space-y-1.5">
            <Button
              type="button"
              variant={hasReminder ? "secondary" : "outline"}
              className="w-full"
              aria-pressed={hasReminder}
              disabled={!remindersQuery.data || detailQuery.isLoading || reminderNeedsChannel}
              onClick={() => {
                if (!toggleReminder.isPending) {
                  handleToggleReminder();
                }
              }}
            >
              {toggleReminder.isPending ? (
                <Loader2 className="animate-spin" aria-hidden="true" />
              ) : hasReminder ? (
                <BellRing aria-hidden="true" />
              ) : (
                <Bell aria-hidden="true" />
              )}
              {hasReminder ? "Reminder set" : "Remind me"}
            </Button>
            {detail && reminderNeedsChannel ? (
              <p className="text-muted-foreground text-xs">
                Reminders open once a Live TV channel is matched to this game.
              </p>
            ) : null}
          </div>
        ) : null}
      </header>

      <section aria-labelledby="sports-channels-heading" className="space-y-2.5">
        <h3
          id="sports-channels-heading"
          ref={channelsHeadingRef}
          tabIndex={-1}
          className={cn(SECTION_HEADING, "scroll-mt-5")}
        >
          Watch on
        </h3>
        {detailQuery.isLoading ? (
          <div aria-busy="true" aria-label="Loading channels" className="space-y-2">
            <Skeleton className="h-20 w-full rounded-lg" />
            <Skeleton className="h-20 w-full rounded-lg" />
          </div>
        ) : detailQuery.isError && !detail ? (
          <div className="bg-card space-y-3 rounded-lg p-4">
            <p className="text-foreground text-sm">
              {detailQuery.error instanceof GatewayProblemError && detailQuery.error.status === 404
                ? "This game is no longer on the schedule."
                : "Channels for this game could not be loaded."}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void detailQuery.refetch()}
            >
              <RefreshCw aria-hidden="true" />
              Retry
            </Button>
          </div>
        ) : channels.length > 0 ? (
          <ul className="space-y-2">
            {channels.map((channel) => (
              <ChannelRow
                key={`${channel.idx}-${channel.id}`}
                channel={channel}
                onWatch={handleWatch}
              />
            ))}
          </ul>
        ) : (
          <div className="bg-card space-y-3 rounded-lg p-4">
            <div className="flex items-start gap-3">
              <Tv className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <div className="space-y-1 text-sm">
                <p className="text-foreground">No mapped Live TV channel found yet for this game</p>
                {game.availability === "pending" ? (
                  <p className="text-muted-foreground">
                    Channels are matched closer to the start time.
                  </p>
                ) : null}
              </div>
            </div>
            {networks.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-muted-foreground text-xs">Airing on</span>
                {networks.map((network) => (
                  <span
                    key={network}
                    className="bg-foreground/12 text-foreground rounded-sm px-2 py-0.5 text-xs font-bold"
                  >
                    {network}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        )}
      </section>

      {odds ? <OddsSection line={odds} game={game} tz={tz} /> : null}
      {injuredTeams.length > 0 ? <InjuriesSection teams={injuredTeams} /> : null}
      {enrichmentQuery.isLoading && !odds ? (
        <Skeleton aria-hidden="true" className="h-24 w-full rounded-lg" />
      ) : null}
    </div>
  );
}

export default SportsGameDetailSheet;
