// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Loader2,
  RotateCcw,
  Save,
  Server,
  ShieldAlert,
  Sliders,
  Sparkles,
  Wifi,
  WifiOff,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  getSavedGatewayUrl,
  isAllowedGatewayUrlForOrigin,
  normalizeGatewayBaseUrl,
  probeGatewayHealth,
  setSavedGatewayUrl,
  type GatewayDiscoverySource,
} from "../api/discovery";
import { GatewayProblemError } from "../api/gatewayClient";
import { liveTvKeys, useLiveTvAccess } from "../api/queries";
import { GuidePreferencesSection } from "../components/GuidePreferencesSection";
import { RecordingPreferencesSection } from "../components/RecordingPreferencesSection";
import {
  getPreferredVariant,
  setPreferredVariant,
  type PreferredVariantOption,
} from "../player/preferredVariant";

interface VariantOption {
  value: PreferredVariantOption;
  label: string;
  description: string;
}

const VARIANT_OPTIONS: readonly VariantOption[] = [
  {
    value: "auto",
    label: "Automatic",
    description: "Original first, steps down to AAC / 720p only on decode/stall errors.",
  },
  {
    value: "aac",
    label: "AAC Audio Compatibility",
    description: "Copies video, transcodes audio to stereo AAC.",
  },
  {
    value: "p720_60",
    label: "720p 60fps",
    description: "Transcodes video to 720p at 60fps for smoother sports and fast motion.",
  },
  {
    value: "p720_30",
    label: "720p 30fps",
    description: "Lower-bandwidth 720p stream at 30fps.",
  },
];

function formatDiscoverySource(source: GatewayDiscoverySource | null): string {
  switch (source) {
    case "same-origin":
      return "Same-origin (/livetv)";
    case "lan-port":
      return "LAN port (:8996)";
    case "saved":
      return "Saved custom URL";
    default:
      return "Not discovered";
  }
}

const FEATURE_LABELS: Record<string, string> = {
  channels: "Channels",
  "channels.groupLayout": "Channel groups",
  guide: "TV guide",
  search: "Search",
  sync: "Synced favorites and reminders",
  streams: "Live streams",
  stream_hls: "Browser playback",
  stream_variants: "Quality options",
  sports: "Sports",
  "sports.teamChannels": "Team channels",
  "sports.teams": "Followed teams",
  dvr: "Recordings",
  "dvr.padding": "Extra recording time",
  "dvr.stop": "Stop and keep recordings",
  dvr_aac: "Recording audio conversion",
};

function formatFeatureLabel(feature: string): string {
  const label = FEATURE_LABELS[feature];
  if (label) return label;
  return feature
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => `${part.slice(0, 1).toUpperCase()}${part.slice(1)}`)
    .join(" ");
}

function showSuccessToast(message: string): void {
  toast.success(message);
}

function showErrorToast(message: string): void {
  toast.error(message);
}

type ProbeFeedback =
  | { status: "ok"; url: string; guideParseErrors?: number }
  | { status: "error"; url: string; message: string };

export function LiveTvSettingsPage() {
  const queryClient = useQueryClient();
  const { allowed, baseUrl, source, me, error } = useLiveTvAccess();

  const [customUrl, setCustomUrl] = useState<string>(() => getSavedGatewayUrl() ?? "");
  const [savedUrl, setSavedUrl] = useState<string | null>(() => getSavedGatewayUrl());
  const [isTesting, setIsTesting] = useState(false);
  const [probeFeedback, setProbeFeedback] = useState<ProbeFeedback | null>(null);
  const [preferredVariant, setPreferredVariantState] =
    useState<PreferredVariantOption>(getPreferredVariant);

  const pageProtocol = typeof window !== "undefined" ? window.location.protocol : "https:";
  const trimmedInput = customUrl.trim();
  const normalizedInput = trimmedInput ? normalizeGatewayBaseUrl(trimmedInput) : null;
  const isFormatInvalid = trimmedInput.length > 0 && normalizedInput === null;
  const isOriginBlocked =
    normalizedInput !== null && !isAllowedGatewayUrlForOrigin(normalizedInput, pageProtocol);

  const isNotEnabled =
    Boolean(baseUrl) &&
    ((error instanceof GatewayProblemError &&
      (error.code === "livetv_not_enabled" || error.status === 403)) ||
      (me !== null && !me.enabled));

  const connectionStatus: "connected" | "not_enabled" | "unreachable" =
    baseUrl && allowed ? "connected" : isNotEnabled ? "not_enabled" : "unreachable";

  const testTargetUrl = normalizedInput ?? (trimmedInput.length === 0 ? baseUrl : null);

  const handleTestConnection = async () => {
    if (!testTargetUrl || isFormatInvalid || isOriginBlocked) {
      return;
    }
    setIsTesting(true);
    setProbeFeedback(null);
    try {
      const health = await probeGatewayHealth(testTargetUrl);
      if (health) {
        setProbeFeedback({
          status: "ok",
          url: testTargetUrl,
          guideParseErrors: health.guideParseErrors,
        });
      } else {
        setProbeFeedback({
          status: "error",
          url: testTargetUrl,
          message: "Gateway did not return a healthy /healthz JSON response.",
        });
      }
    } catch (err: unknown) {
      setProbeFeedback({
        status: "error",
        url: testTargetUrl,
        message: err instanceof Error ? err.message : "Failed to reach gateway.",
      });
    } finally {
      setIsTesting(false);
    }
  };

  const handleSaveUrl = () => {
    if (!normalizedInput || isOriginBlocked) {
      return;
    }
    setSavedGatewayUrl(normalizedInput);
    setSavedUrl(normalizedInput);
    setCustomUrl(normalizedInput);
    setProbeFeedback(null);
    void queryClient.invalidateQueries({ queryKey: liveTvKeys.all });
    showSuccessToast(
      "Fallback gateway URL saved (used when same-origin /livetv and LAN :8996 aren't reachable)",
    );
  };

  const handleResetToAutoDiscovery = () => {
    setSavedGatewayUrl(null);
    setSavedUrl(null);
    setCustomUrl("");
    setProbeFeedback(null);
    void queryClient.invalidateQueries({ queryKey: liveTvKeys.all });
    showSuccessToast("Reset to automatic gateway discovery");
  };

  const handleSelectVariant = (variant: PreferredVariantOption) => {
    setPreferredVariantState(variant);
    setPreferredVariant(variant);
    const chosen = VARIANT_OPTIONS.find((item) => item.value === variant);
    if (chosen) {
      showSuccessToast(`Playback preference set to ${chosen.label}`);
    } else {
      showErrorToast("Unable to update playback preference");
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 pb-8">
      {/* Section 1: Gateway Connection */}
      <section
        aria-labelledby="livetv-gateway-heading"
        className="border-border bg-card space-y-5 rounded-2xl border p-5 sm:p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="bg-muted text-foreground flex size-10 shrink-0 items-center justify-center rounded-xl">
              <Server className="size-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h2
                id="livetv-gateway-heading"
                className="text-foreground text-base font-semibold tracking-tight"
              >
                Gateway Connection
              </h2>
              <p className="text-muted-foreground text-sm">
                Configure how this browser connects to your Live TV gateway.
              </p>
            </div>
          </div>

          {connectionStatus === "connected" ? (
            <Badge className="border-success/35 bg-success/15 text-success-label gap-1.5 border px-2.5 py-1 text-xs">
              <Wifi className="size-3.5" aria-hidden="true" />
              Connected
            </Badge>
          ) : connectionStatus === "not_enabled" ? (
            <Badge className="border-warning/35 bg-warning/15 text-warning-label gap-1.5 border px-2.5 py-1 text-xs">
              <ShieldAlert className="size-3.5" aria-hidden="true" />
              Not Enabled
            </Badge>
          ) : (
            <Badge className="border-destructive/35 bg-destructive/15 text-destructive-label gap-1.5 border px-2.5 py-1 text-xs">
              <WifiOff className="size-3.5" aria-hidden="true" />
              Unreachable
            </Badge>
          )}
        </div>

        <dl className="border-border/70 bg-background/60 grid gap-3 rounded-xl border p-4 sm:grid-cols-2">
          <div className="min-w-0 space-y-1">
            <dt className="text-muted-foreground text-xs font-medium">Active Base URL</dt>
            <dd className="text-foreground truncate font-mono text-xs sm:text-sm">
              {baseUrl ?? "Not connected"}
            </dd>
          </div>
          <div className="min-w-0 space-y-1">
            <dt className="text-muted-foreground text-xs font-medium">Discovery Source</dt>
            <dd className="text-foreground text-xs font-medium sm:text-sm">
              {formatDiscoverySource(source)}
            </dd>
          </div>
        </dl>

        <div className="space-y-2.5">
          <div className="space-y-1">
            <label
              htmlFor="livetv-custom-gateway-url"
              className="text-foreground block text-sm font-medium"
            >
              Custom Gateway URL
            </label>
            <p id="livetv-custom-gateway-url-help" className="text-muted-foreground text-xs">
              Used as a fallback when same-origin <code className="font-mono">/livetv</code> or LAN{" "}
              <code className="font-mono">:8996</code> auto-discovery isn&apos;t reachable.
            </p>
          </div>
          <Input
            id="livetv-custom-gateway-url"
            type="url"
            value={customUrl}
            onChange={(event) => {
              setCustomUrl(event.target.value);
              setProbeFeedback(null);
            }}
            placeholder={
              pageProtocol === "https:"
                ? "https://tv.example.com/livetv"
                : "http://192.168.1.50:8996/livetv"
            }
            aria-describedby="livetv-custom-gateway-url-help"
            aria-invalid={isFormatInvalid || isOriginBlocked}
            className="placeholder:font-ui font-mono"
          />

          {isFormatInvalid ? (
            <p className="text-destructive-label flex items-start gap-2 text-xs">
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span>
                Enter a valid http:// or https:// base URL without credentials, query parameters, or
                fragments.
              </span>
            </p>
          ) : null}

          {isOriginBlocked ? (
            <div
              role="alert"
              className="border-warning/40 bg-warning/10 text-warning-label flex items-start gap-2.5 rounded-xl border p-3 text-xs leading-relaxed"
            >
              <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>
                This page is loaded over HTTPS, so plain HTTP gateway URLs are blocked by browser
                mixed-content security rules. Use an HTTPS gateway URL or reverse-proxy it under
                same-origin <code className="font-mono">/livetv</code>.
              </span>
            </div>
          ) : null}

          {probeFeedback ? (
            <div
              role="status"
              className={cn(
                "flex items-start gap-2.5 rounded-xl border p-3 text-xs leading-relaxed",
                probeFeedback.status === "ok"
                  ? "border-success/40 bg-success/10 text-success-label"
                  : "border-destructive/40 bg-destructive/10 text-destructive-label",
              )}
            >
              {probeFeedback.status === "ok" ? (
                <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              ) : (
                <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              )}
              <div className="min-w-0 space-y-0.5">
                {probeFeedback.status === "ok" ? (
                  <>
                    <p className="font-medium">
                      Connection succeeded (<span className="font-mono">{probeFeedback.url}</span>)
                    </p>
                    {probeFeedback.guideParseErrors && probeFeedback.guideParseErrors > 0 ? (
                      <p className="opacity-90">
                        Gateway reported {probeFeedback.guideParseErrors} guide parse warnings.
                      </p>
                    ) : null}
                  </>
                ) : (
                  <p>
                    {probeFeedback.message} (<span className="font-mono">{probeFeedback.url}</span>)
                  </p>
                )}
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <Button
              type="button"
              variant="outline"
              disabled={isTesting || !testTargetUrl || isFormatInvalid || isOriginBlocked}
              onClick={() => void handleTestConnection()}
            >
              {isTesting ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                <Wifi className="size-4" aria-hidden="true" />
              )}
              Test Connection
            </Button>

            <Button
              type="button"
              disabled={!normalizedInput || isOriginBlocked}
              onClick={handleSaveUrl}
              className="disabled:border-border disabled:bg-muted/60 disabled:text-foreground disabled:border disabled:opacity-45 disabled:shadow-none"
            >
              <Save className="size-4" aria-hidden="true" />
              Save URL
            </Button>

            <Button
              type="button"
              variant="ghost"
              disabled={!savedUrl && customUrl.length === 0}
              onClick={handleResetToAutoDiscovery}
            >
              <RotateCcw className="size-4" aria-hidden="true" />
              Reset to Auto-Discovery
            </Button>
          </div>
        </div>
      </section>

      {/* Section 2: Playback Quality Preference */}
      <section
        aria-labelledby="livetv-quality-heading"
        className="border-border bg-card space-y-4 rounded-2xl border p-5 sm:p-6"
      >
        <div className="flex items-start gap-3">
          <div className="bg-muted text-foreground flex size-10 shrink-0 items-center justify-center rounded-xl">
            <Sliders className="size-5" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h2
              id="livetv-quality-heading"
              className="text-foreground text-base font-semibold tracking-tight"
            >
              Playback Quality Preference
            </h2>
            <p className="text-muted-foreground text-sm">
              Stored locally on this device and applied when tuning live channels.
            </p>
          </div>
        </div>

        <div
          role="radiogroup"
          aria-labelledby="livetv-quality-heading"
          className="grid gap-2.5 sm:grid-cols-2"
        >
          {VARIANT_OPTIONS.map((option) => {
            const isSelected = preferredVariant === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={isSelected}
                onClick={() => handleSelectVariant(option.value)}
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
      </section>

      {/* Section 3: Channels & Guide */}
      <GuidePreferencesSection baseUrl={allowed ? baseUrl : null} />

      {/* Section 4: Recordings */}
      {me?.features?.includes("dvr.padding") ? <RecordingPreferencesSection /> : null}

      {/* Section 5: Account & Capabilities */}
      {me ? (
        <section
          aria-labelledby="livetv-account-heading"
          className="border-border bg-card space-y-4 rounded-2xl border p-5 sm:p-6"
        >
          <div className="flex items-start gap-3">
            <div className="bg-muted text-foreground flex size-10 shrink-0 items-center justify-center rounded-xl">
              <Sparkles className="size-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h2
                id="livetv-account-heading"
                className="text-foreground text-base font-semibold tracking-tight"
              >
                Account &amp; Capabilities
              </h2>
              <p className="text-muted-foreground text-sm">
                Limits and features advertised by the Live TV gateway for your account.
              </p>
            </div>
          </div>

          <dl className="border-border/70 bg-background/60 grid gap-4 rounded-xl border p-4 sm:grid-cols-3">
            <div className="min-w-0 space-y-1">
              <dt className="text-muted-foreground text-xs font-medium">Backend ID</dt>
              <dd className="text-foreground truncate font-mono text-xs sm:text-sm">
                {me.backendId}
              </dd>
            </div>

            <div className="space-y-1">
              <dt className="text-muted-foreground text-xs font-medium">Effective Stream Limit</dt>
              <dd className="text-foreground text-sm font-semibold tabular-nums">
                {me.streamLimit} {me.streamLimit === 1 ? "stream" : "streams"}
              </dd>
            </div>

            {me.groupStreamLimit != null ? (
              <div className="space-y-1">
                <dt className="text-muted-foreground text-xs font-medium">
                  Household / Group Limit
                </dt>
                <dd className="text-foreground text-sm font-semibold tabular-nums">
                  {me.groupStreamLimit} {me.groupStreamLimit === 1 ? "stream" : "streams"}
                </dd>
              </div>
            ) : null}
          </dl>

          <div className="space-y-2">
            <h3 className="text-muted-foreground text-xs font-semibold tracking-wider uppercase">
              Enabled Features
            </h3>
            {me.features.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {me.features.map((feature) => (
                  <Badge
                    key={feature}
                    variant="secondary"
                    className="border-border/70 bg-secondary/80 border px-2.5 py-1 text-xs font-medium"
                  >
                    {formatFeatureLabel(feature)}
                  </Badge>
                ))}
              </div>
            ) : (
              <p className="text-muted-foreground text-sm">No extra features advertised.</p>
            )}
          </div>
        </section>
      ) : null}
    </div>
  );
}

export default LiveTvSettingsPage;
