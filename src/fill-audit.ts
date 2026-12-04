// Fill auditor: detects accounts that profit from latency or stale quotes.
//
// When a platform fills orders instantly at its displayed price, a trader with a
// faster data feed can buy just before the price moves up and sell just before it
// moves down. Each fill looks fine on its own; the pattern only shows up in
// aggregate. So after every fill we look at the price a short moment later,
// record how many basis points it moved in the trader's favour, and run a
// one-sample t-test on those samples. Honest traders average roughly zero over
// one second; a feed advantage shows up as a mean that is both large and
// statistically far from zero.
//
// State is a few running numbers (Welford's algorithm), so it can be stored per
// account and updated in O(1) with no history kept.

export type Side = "buy" | "sell";

export interface AuditPolicy {
  /** Do not judge an account before this many samples. */
  minSamples: number;
  /** Flag only if the mean favourable move is at least this many basis points. */
  minMeanBps: number;
  /** ...and the t-statistic of the mean is at least this. */
  minTStat: number;
  /** ...and at least this share of fills moved in the trader's favour. */
  minWinRate: number;
}

export const EXAMPLE_AUDIT_POLICY: AuditPolicy = {
  minSamples: 20,
  minMeanBps: 1.5,
  minTStat: 3.5,
  minWinRate: 0.62,
};

export interface AuditState {
  n: number;
  mean: number;
  /** Sum of squared deviations from the mean (Welford's M2). */
  m2: number;
  wins: number;
  flagged: boolean;
}

export const emptyAudit = (): AuditState => ({ n: 0, mean: 0, m2: 0, wins: 0, flagged: false });

/** Basis points the price moved in the trader's favour between the fill and a later mid price. */
export function favourableBps(side: Side, fillPrice: number, laterMid: number): number {
  if (!(fillPrice > 0) || !(laterMid > 0)) throw new Error("prices must be positive");
  const moveBps = ((laterMid - fillPrice) / fillPrice) * 10_000;
  return side === "buy" ? moveBps : -moveBps;
}

export function tStat(s: AuditState): number {
  if (s.n < 2) return 0;
  const variance = s.m2 / (s.n - 1);
  const stdErr = Math.sqrt(Math.max(variance, 1e-12) / s.n);
  return s.mean / stdErr;
}

/** Add one sample and return the new state. Once flagged, an account stays flagged for review. */
export function addSample(s: AuditState, bps: number, policy: AuditPolicy = EXAMPLE_AUDIT_POLICY): AuditState {
  if (!Number.isFinite(bps)) return s;
  const n = s.n + 1;
  const delta = bps - s.mean;
  const mean = s.mean + delta / n;
  const m2 = s.m2 + delta * (bps - mean);
  const wins = s.wins + (bps > 0 ? 1 : 0);
  const next: AuditState = { n, mean, m2, wins, flagged: s.flagged };
  if (!next.flagged && n >= policy.minSamples) {
    next.flagged =
      mean >= policy.minMeanBps && tStat(next) >= policy.minTStat && wins / n >= policy.minWinRate;
  }
  return next;
}

export function summarize(s: AuditState) {
  return {
    samples: s.n,
    meanBps: Math.round(s.mean * 100) / 100,
    tStat: Math.round(tStat(s) * 100) / 100,
    winRate: s.n ? Math.round((s.wins / s.n) * 1000) / 1000 : 0,
    flagged: s.flagged,
  };
}
