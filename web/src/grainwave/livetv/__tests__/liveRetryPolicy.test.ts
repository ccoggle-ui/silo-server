// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import {
  createInitialRetryHistory,
  decideLiveRetry,
  describeStreamLimitReason,
  nextVariant,
  WEB_VARIANT_LADDER,
} from "../player/liveRetryPolicy";

describe("liveRetryPolicy", () => {
  it("walks the web variant ladder source -> aac -> p720_60 -> p720_30", () => {
    expect(WEB_VARIANT_LADDER).toEqual(["source", "aac", "p720_60", "p720_30"]);
    expect(nextVariant("source")).toBe("aac");
    expect(nextVariant("aac")).toBe("p720_60");
    expect(nextVariant("p720_60")).toBe("p720_30");
    expect(nextVariant("p720_30")).toBeNull();
  });

  it("steps down immediately from source to aac on AUDIO_CODEC_UNSUPPORTED without burning IO budget", () => {
    const history = createInitialRetryHistory();
    const decision = decideLiveRetry(
      { kind: "AUDIO_CODEC_UNSUPPORTED", currentVariant: "source", reason: "bufferAddCodecError" },
      history,
      1_000,
    );

    expect(decision.action).toBe("retry");
    if (decision.action === "retry") {
      expect(decision.delayMs).toBe(0);
      expect(decision.refreshUrl).toBe(true);
      expect(decision.nextVariant).toBe("aac");
      expect(decision.history.urlRefreshCount).toBe(0);
      expect(decision.history.variantStepCount).toBe(1);
    }
  });

  it("steps down variants with 750ms delay on VIDEO_STALL_OR_DECODE up to 3 times", () => {
    let history = createInitialRetryHistory();
    const expectedSteps = ["aac", "p720_60", "p720_30"] as const;
    let current: "source" | "aac" | "p720_60" | "p720_30" = "source";

    for (const [index, expected] of expectedSteps.entries()) {
      const decision = decideLiveRetry(
        { kind: "VIDEO_STALL_OR_DECODE", currentVariant: current },
        history,
        1_000 + index * 1_000,
      );
      expect(decision.action).toBe("retry");
      if (decision.action === "retry") {
        expect(decision.delayMs).toBe(750);
        expect(decision.nextVariant).toBe(expected);
        expect(decision.attempt).toBe(index + 1);
        expect(decision.maxAttempts).toBe(3);
        history = decision.history;
      }
      current = expected;
    }

    // Fourth failure falls back to IO refresh budget.
    const fallback = decideLiveRetry(
      { kind: "VIDEO_STALL_OR_DECODE", currentVariant: current },
      history,
      5_000,
    );
    expect(fallback.action).toBe("retry");
    if (fallback.action === "retry") {
      expect(fallback.nextVariant).toBeNull();
      expect(fallback.delayMs).toBe(0);
      expect(fallback.history.urlRefreshCount).toBe(1);
    }
  });

  it("applies 5-in-60s backoff [0, 1000, 2000, 4000, 8000] for IO failures", () => {
    let history = createInitialRetryHistory();
    const delays: number[] = [];

    for (let i = 0; i < 5; i += 1) {
      const decision = decideLiveRetry({ kind: "IO" }, history, 10_000 + i * 1_000);
      expect(decision.action).toBe("retry");
      if (decision.action === "retry") {
        delays.push(decision.delayMs);
        expect(decision.refreshUrl).toBe(true);
        history = decision.history;
      }
    }

    expect(delays).toEqual([0, 1_000, 2_000, 4_000, 8_000]);

    const exhausted = decideLiveRetry({ kind: "IO" }, history, 20_000);
    expect(exhausted).toEqual({
      action: "give_up",
      errorKind: "upstream_unavailable",
      reason: "upstream_unavailable",
    });
  });

  it("gives up when the 60s IO refresh window expires", () => {
    const first = decideLiveRetry({ kind: "EOF" }, createInitialRetryHistory(), 1_000);
    expect(first.action).toBe("retry");
    if (first.action === "retry") {
      const expired = decideLiveRetry({ kind: "BEHIND_LIVE_WINDOW" }, first.history, 61_000);
      expect(expired).toEqual({
        action: "give_up",
        errorKind: "upstream_unavailable",
        reason: "upstream_unavailable",
      });
    }
  });

  it("retries UNAUTHORIZED/FORBIDDEN once immediately then gives up", () => {
    const first = decideLiveRetry({ kind: "UNAUTHORIZED" }, createInitialRetryHistory(), 0);
    expect(first.action).toBe("retry");
    if (first.action === "retry") {
      expect(first.delayMs).toBe(0);
      expect(first.refreshUrl).toBe(true);
      const second = decideLiveRetry({ kind: "FORBIDDEN" }, first.history, 100);
      expect(second.action).toBe("give_up");
      if (second.action === "give_up") {
        expect(second.errorKind).toBe("unauthorized");
      }
    }
  });

  it("retries 503 UNAVAILABLE on the same URL using Retry-After or 3000ms default", () => {
    let history = createInitialRetryHistory();
    const first = decideLiveRetry(
      { kind: "UNAVAILABLE", status: 503, retryAfterMs: 5_000, reason: "backend_unavailable" },
      history,
      0,
    );
    expect(first.action).toBe("retry");
    if (first.action === "retry") {
      expect(first.delayMs).toBe(5_000);
      expect(first.refreshUrl).toBe(false);
      history = first.history;
    }

    const second = decideLiveRetry({ kind: "UNAVAILABLE", status: 503 }, history, 5_000);
    expect(second.action).toBe("retry");
    if (second.action === "retry") {
      expect(second.delayMs).toBe(3_000);
      history = second.history;
    }

    const third = decideLiveRetry({ kind: "UNAVAILABLE", status: 503 }, history, 8_000);
    expect(third.action).toBe("retry");
    if (third.action === "retry") {
      history = third.history;
    }

    const fourth = decideLiveRetry({ kind: "UNAVAILABLE", status: 503 }, history, 11_000);
    expect(fourth.action).toBe("give_up");
  });

  it("gives up immediately on every 429 STREAM_LIMIT reason with clear messages", () => {
    const reasons = [
      "user_limit_reached",
      "group_limit_reached",
      "global_limit_reached",
      "transcode_limit_reached",
      "audio_transcode_limit_reached",
      "backend_unavailable",
    ] as const;

    const seenDetails = new Set<string>();
    for (const reason of reasons) {
      if (reason !== "backend_unavailable") {
        const decision = decideLiveRetry(
          { kind: "STREAM_LIMIT", status: 429, reason },
          createInitialRetryHistory(),
          0,
        );
        expect(decision).toEqual({
          action: "give_up",
          errorKind: "stream_limit",
          reason,
        });
      }

      const description = describeStreamLimitReason(reason);
      expect(description.title.length).toBeGreaterThan(0);
      expect(description.detail.length).toBeGreaterThan(0);
      seenDetails.add(description.detail);
    }

    expect(seenDetails.size).toBe(reasons.length);
  });
});
