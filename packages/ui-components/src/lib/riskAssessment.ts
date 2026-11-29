/**
 * Pure risk-assessment logic for the UI. This module is the single source of
 * truth: `RiskIndicator` renders what `assessPositionRisk` returns and nothing
 * in the components re-derives a level or score.
 *
 * `assessPositionRisk` derives a {@link RiskAssessment} (level, score and a
 * list of contributing factors) from a set of common position/pool metrics.
 * `riskLevelForScore` maps a (already-clamped) 0–100 score to a categorical
 * level. Both are pure functions with no I/O.
 */

import type { RiskAssessment, RiskFactor, RiskLevel } from "../types.js";

/** Score threshold below which a risk level drops down a category. */
export const RISK_THRESHOLDS = {
  low: 80,
  medium: 55,
  high: 30,
} as const;

/**
 * Maps a clamped 0–100 risk score to a categorical level.
 * Boundaries are inclusive on their lower edge:
 *   score >= 80 → "low"
 *   score >= 55 → "medium"
 *   score >= 30 → "high"
 *   otherwise     → "critical"
 */
export function riskLevelForScore(score: number): RiskLevel {
  const clamped = Math.max(0, Math.min(100, score));
  if (clamped >= RISK_THRESHOLDS.low) return "low";
  if (clamped >= RISK_THRESHOLDS.medium) return "medium";
  if (clamped >= RISK_THRESHOLDS.high) return "high";
  return "critical";
}

export interface RiskParams {
  /**
   * Deviation from TWAP in basis points (non-negative). Omitted or `undefined`
   * means the metric was not measured and yields the `"unknown"` level.
   */
  priceDeviationBps?: number | undefined;
  /**
   * Range width around the current price, in percent (non-negative). Omitted
   * or `undefined` yields the `"unknown"` level.
   */
  rangePct?: number | undefined;
  /** Pool TVL in USD (non-negative). Omitted or `undefined` yields the `"unknown"` level. */
  tvl?: number | undefined;
  /**
   * Whether the current price sits inside the selected range. Omitted or
   * `undefined` yields the `"unknown"` level rather than being read as `false`.
   */
  isInRange?: boolean | undefined;
}

/** Name of the factor emitted when the inputs cannot be assessed. */
export const INVALID_DATA_FACTOR = "Missing or invalid data";

/**
 * A metric can be scored only when it is a finite, non-negative number.
 * `undefined` (not measured), `NaN`, `Infinity` and negative magnitudes are
 * all rejected.
 */
function isValidMetric(m: number | undefined): m is number {
  return typeof m === "number" && Number.isFinite(m) && m >= 0;
}

/** Derives a RiskAssessment from common position metrics. */
export function assessPositionRisk(params: RiskParams): RiskAssessment {
  const factors: RiskFactor[] = [];
  const { priceDeviationBps, rangePct, tvl, isInRange } = params;

  // Missing or nonsensical inputs (undefined, NaN/Infinity, negative
  // magnitudes) must not be scored as if the position were healthy: every
  // comparison against a threshold is false for NaN, which previously produced
  // a perfect score and a green indicator for absent data, and an omitted
  // metric must not be read as zero/false. Report an explicit outcome instead.
  if (
    !isValidMetric(priceDeviationBps) ||
    !isValidMetric(rangePct) ||
    !isValidMetric(tvl) ||
    typeof isInRange !== "boolean"
  ) {
    return {
      level: "unknown",
      score: 0,
      factors: [
        {
          name: INVALID_DATA_FACTOR,
          description:
            "One or more position metrics are missing or invalid, so the risk of this position cannot be assessed.",
          severity: "critical",
        },
      ],
    };
  }

  let score = 100;

  if (!isInRange) {
    factors.push({
      name: "Out of range",
      description: "Current price is outside your selected range. The position is inactive and earning no fees.",
      severity: "critical",
    });
    score -= 40;
  }

  if (priceDeviationBps > 200) {
    const sev: RiskLevel = priceDeviationBps > 500 ? "high" : "medium";
    factors.push({
      name: "High price deviation",
      description: `Price has deviated ${(priceDeviationBps / 100).toFixed(1)}% from TWAP, indicating unusual volatility.`,
      severity: sev,
      value: priceDeviationBps,
      threshold: 500,
    });
    score -= priceDeviationBps > 500 ? 25 : 10;
  }

  if (rangePct < 5) {
    factors.push({
      name: "Very narrow range",
      description: `Range spans only ${rangePct.toFixed(1)}% around current price. High efficiency but high rebalancing risk.`,
      severity: "medium",
      value: rangePct,
      threshold: 5,
    });
    score -= 15;
  }

  if (tvl < 10_000) {
    factors.push({
      name: "Low TVL",
      description: "Pool TVL below $10,000. Thin liquidity may cause higher slippage.",
      severity: tvl < 1_000 ? "high" : "low",
      value: tvl,
      threshold: 10_000,
    });
    score -= tvl < 1_000 ? 20 : 5;
  }

  score = Math.max(0, Math.min(100, score));
  const level = riskLevelForScore(score);

  return { level, score, factors };
}
