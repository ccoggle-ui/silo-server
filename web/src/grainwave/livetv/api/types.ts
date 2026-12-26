// SPDX-License-Identifier: AGPL-3.0-or-later

export interface HealthResponse {
  status: string;
  guideParseErrors?: number;
}

export interface MeResponse {
  enabled: boolean;
  backendId: string;
  streamLimit: number;
  features: string[];
  groupStreamLimit?: number | null;
}

export interface ChannelGroupDto {
  id: number;
  name: string;
  order: number;
  channelCount?: number;
  sportsOnly?: boolean;
}

export interface ChannelDto {
  id: number;
  number: number | null;
  name: string;
  tvgId?: string | null;
  groupId: number;
  logoUrl?: string | null;
}

export interface ChannelsResponse {
  etag: string;
  groups: ChannelGroupDto[];
  channels: ChannelDto[];
  stale?: boolean;
}

export interface GuideProgrammeDto {
  id: string;
  start: string;
  end: string;
  title: string;
  subTitle?: string | null;
  desc?: string | null;
  category?: string[] | null;
  isLive?: boolean;
  isNew?: boolean;
  isPremiere?: boolean;
}

export interface GuideResponse {
  programmes: Record<string, GuideProgrammeDto[]>;
  stale?: boolean;
}

export interface NowEntryDto {
  current: GuideProgrammeDto | null;
  next: GuideProgrammeDto | null;
}

export interface NowResponse {
  asOf: string;
  channels: Record<string, NowEntryDto>;
  stale?: boolean;
}

export interface SearchProgrammeHitDto {
  channelId: number;
  programme: GuideProgrammeDto;
}

export interface SearchResponse {
  channels: ChannelDto[];
  programmes: SearchProgrammeHitDto[];
  stale?: boolean;
}

export interface FavoritesResponse {
  etag: string;
  channelIds: string[];
}

/** The caller's custom channel order. It can be partial and can name channels that no longer exist. */
export interface ChannelOrderResponse {
  etag: string;
  channelIds: string[];
}

export interface UserReminderDto {
  kind: "programme" | "game" | string;
  refId: string;
  channelId: string;
  startUtc: string;
  title: string;
}

export interface RemindersResponse {
  etag: string;
  reminders: UserReminderDto[];
}

export type RecordingStatus = "scheduled" | "in_progress" | "completed" | "stopped" | "failed";

export interface RecordingDto {
  id: string;
  channelId: number;
  channelName?: string | null;
  /** The programme's own times. */
  start: string;
  end: string;
  /** What is really captured, including any padding. Older gateways leave these out. */
  recordStart?: string | null;
  recordEnd?: string | null;
  status: RecordingStatus | string;
  title?: string | null;
  subTitle?: string | null;
  description?: string | null;
  playable: boolean;
  /** Only on the answer to a create call. */
  notice?: "starts_late" | "padding_shortened" | (string & {}) | null;
}

export interface RecordingsResponse {
  recordings: RecordingDto[];
}

export type RecordingVariant = "source" | "aac";

export interface RecordingPlayResponse {
  url: string;
  token: string;
  kind: "file" | "hls" | "fmp4";
  expiresAt: string;
  variant?: RecordingVariant | string;
}

export interface FollowedTeamDto {
  teamKey: string;
  league: string;
}

export interface FollowsResponse {
  etag: string;
  follows: FollowedTeamDto[];
}

export interface SportsLeagueDto {
  id: string;
  name: string;
}

export interface SportsSportDto {
  id: string;
  name: string;
  leagues: SportsLeagueDto[];
}

export interface ScheduleTeamDto {
  espnId?: string;
  name: string;
  shortName?: string;
  abbr: string;
  logo?: string;
  logoLarge?: string;
  logoDark?: string;
  color?: string;
  altColor?: string;
  record?: string;
  score?: number | string;
  winner?: boolean;
}

export interface OddsLineDto {
  provider: string;
  details?: string;
  overUnder?: number;
  spread?: number;
  awayMoneyline?: number;
  homeMoneyline?: number;
  asOfUtc: string;
}

export type SportsGameState =
  | "pre"
  | "in"
  | "post"
  | "postponed"
  | "canceled"
  | "delayed"
  | "unknown";

export interface ScheduleGameDto {
  id: string;
  aliases: string[];
  sport: string;
  league: string;
  leagueName: string;
  kind: "matchup" | "event" | string;
  title: string;
  away?: ScheduleTeamDto;
  home?: ScheduleTeamDto;
  day: string;
  startUtc: string;
  endUtc?: string;
  state: SportsGameState | string;
  detail?: string;
  network?: string;
  odds?: OddsLineDto;
  followed: boolean;
  channelCount: number;
  confirmedChannelCount?: number;
  onNow: boolean;
  availability: "available" | "pending" | "none" | string;
}

export interface SportsScheduleResponse {
  v: number;
  token: string;
  now: string;
  tz: string;
  enrichment: "on" | "off" | "degraded" | string;
  espnAsOfUtc?: string;
  sports: SportsSportDto[];
  games: ScheduleGameDto[];
}

export interface SportsLiveGameDto {
  id: string;
  state: SportsGameState | string;
  detail?: string;
  awayScore?: number | string;
  homeScore?: number | string;
  awayWinner?: boolean;
  homeWinner?: boolean;
}

export interface SportsLiveResponse {
  token: string;
  now: string;
  games: SportsLiveGameDto[];
}

export interface SportsCalendarDayDto {
  date: string;
  games: number;
  liveGames: number;
}

export interface SportsCalendarResponse {
  from: string;
  to: string;
  tz: string;
  days: SportsCalendarDayDto[];
}

export type SportsChannelSource = "teamarr" | "linear" | "event" | "broadcast" | "team";

export interface SportsGameChannelDto {
  idx: number;
  /** `"{backendId}:{dispatcharrChannelId}"`; use `parseSportsChannelId` to get the channel id. */
  id: string;
  num: string | number;
  name: string;
  source: SportsChannelSource | string;
  title: string;
  airStartUtc?: string;
  airEndUtc?: string;
  onNow: boolean;
  confirmed?: boolean;
  label?: string;
  teamId?: string;
}

export interface SportsTeamDto {
  id: string;
  league: string;
  name: string;
  shortName: string;
  abbr: string;
  location: string;
  logo?: string;
  logoLarge?: string;
  logoDark?: string;
  color?: string;
  altColor?: string;
  followed: boolean;
  channelCount: number;
}

export interface SportsTeamsLeagueDto {
  id: string;
  name: string;
  teams: SportsTeamDto[];
}

export interface SportsTeamsResponse {
  leagues: SportsTeamsLeagueDto[];
}

export interface SportsTeamChannelDto {
  /** `"{backendId}:{dispatcharrChannelId}"`; use `parseSportsChannelId` to get the channel id. */
  id: string;
  num: string | number;
  name: string;
  label?: string;
  logo?: string;
}

export interface SportsTeamPageResponse {
  team: SportsTeamDto;
  channels: SportsTeamChannelDto[];
  games: ScheduleGameDto[];
}

export interface SportsBroadcastDto {
  market: string;
  names: string[];
}

export interface SportsVenueDto {
  name: string;
  city?: string;
}

export interface SportsGameDetailResponse {
  game: ScheduleGameDto;
  channels: SportsGameChannelDto[];
  broadcasts: SportsBroadcastDto[];
  venue?: SportsVenueDto;
}

export interface SportsInjuryEntryDto {
  name: string;
  position?: string;
  status: string;
  type?: string;
  detail?: string;
  returnDate?: string;
}

export interface SportsInjuryTeamDto {
  espnId: string;
  name: string;
  entries: SportsInjuryEntryDto[];
}

export interface SportsGameEnrichmentResponse {
  injuries: {
    state: string;
    asOfUtc?: string;
    teams: SportsInjuryTeamDto[];
  };
  odds: {
    state: string;
    line?: OddsLineDto;
  };
}

export type StreamVariant = "source" | "aac" | "p720_60" | "p1080_30" | "p720_30";

export interface StreamIssuanceResponse {
  url: string;
  expiresAt: string;
  variant: StreamVariant | string;
}

export type StreamLimitReason =
  | "user_limit_reached"
  | "group_limit_reached"
  | "global_limit_reached"
  | "transcode_limit_reached"
  | "audio_transcode_limit_reached"
  | "backend_unavailable";

export interface GatewayProblemBody {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  code?: string;
  reason?: string;
}

export interface GuideChunkParams {
  start: string;
  end: string;
  channelIds: number[];
}

export interface ScheduleRecordingInput {
  channelId: number;
  programmeId?: string | null;
  start?: string | null;
  end?: string | null;
  title?: string | null;
  /** 0 to 60. Send these only to a gateway that advertises `dvr.padding`. */
  padStartMinutes?: number;
  padEndMinutes?: number;
}

/** The gateway accepts either `date` or `from` (with optional `days`), never both. */
export interface SportsScheduleParams {
  date?: string;
  from?: string;
  /** Window length starting at `from`, 1 to 8. */
  days?: number;
  tz?: string;
  league?: string;
}

export interface SportsCalendarParams {
  from: string;
  to: string;
  tz?: string;
}
