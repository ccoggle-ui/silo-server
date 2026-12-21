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

export interface RecordingDto {
  id: string;
  channelId: number;
  channelName?: string | null;
  start: string;
  end: string;
  status: string;
  title?: string | null;
  subTitle?: string | null;
  description?: string | null;
  playable: boolean;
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
}
