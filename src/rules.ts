// Account rules engine for an evaluated trading account.
//
// Given a list of closed trades and a policy, it replays the account's equity
// curve and reports, rule by rule, whether the account is inside its limits and
// how far along it is toward its profit target. Pure functions, no I/O, so the
// same code can run in an API, a worker, or a test.

export interface Trade {
  id: string;
  /** ISO timestamp when the trade closed. */
  closedAt: string;
  /** Realized P&L in account currency, net of fees. */
  pnl: number;
  /** Largest loss the trade could have taken at its stop, in account currency (>= 0). */
  riskAtEntry: number;
}

export interface RiskPolicy {
  startingBalance: number;
  /** Profit needed to pass, in account currency. */
  profitTarget: number;
  /** Max loss allowed within one calendar day (UTC), in account currency. */
  dailyLossLimit: number;
  /** Max distance from the highest equity reached, in account currency. */
  trailingDrawdown: number;
  /** Max share of total profit that may come from a single day, 0..1. */
  maxBestDayShare: number;
  /** Minimum number of distinct trading days before a pass counts. */
  minTradingDays: number;
  /** Max risk on any one trade as a share of starting balance, 0..1. */
  maxRiskPerTrade: number;
}

export type RuleId =
  | "profit_target"
  | "daily_loss"
  | "trailing_drawdown"
  | "consistency"
  | "trading_days"
  | "risk_per_trade";

export interface RuleResult {
  id: RuleId;
  /** "hard" rules end the account when broken; "soft" rules only block a pass. */
  kind: "hard" | "soft";
  passed: boolean;
  value: number;
  limit: number;
  detail: string;
}

export interface AccountReport {
  status: "ACTIVE" | "PASSED" | "FAILED";
  balance: number;
  netPnl: number;
  highWaterMark: number;
  worstDay: { date: string; pnl: number } | null;
  bestDay: { date: string; pnl: number } | null;
  tradingDays: number;
  rules: RuleResult[];
  /** First hard-rule breach, if any: which rule and which trade caused it. */
  breach: { rule: RuleId; tradeId: string } | null;
}

export const EXAMPLE_POLICY: RiskPolicy = {
  startingBalance: 50_000,
  profitTarget: 3_000,
  dailyLossLimit: 1_000,
  trailingDrawdown: 2_000,
  maxBestDayShare: 0.4,
  minTradingDays: 5,
  maxRiskPerTrade: 0.02,
};

const dayOf = (iso: string): string => new Date(iso).toISOString().slice(0, 10);
const round2 = (x: number): number => Math.round(x * 100) / 100;

export function evaluateAccount(trades: readonly Trade[], policy: RiskPolicy): AccountReport {
  const ordered = [...trades].sort((a, b) => a.closedAt.localeCompare(b.closedAt));

  let balance = policy.startingBalance;
  let highWaterMark = balance;
  let maxDrawdownSeen = 0;
  let maxRiskShare = 0;
  let breach: AccountReport["breach"] = null;
  const dailyPnl = new Map<string, number>();

  for (const t of ordered) {
    const day = dayOf(t.closedAt);
    balance += t.pnl;
    dailyPnl.set(day, (dailyPnl.get(day) ?? 0) + t.pnl);
    highWaterMark = Math.max(highWaterMark, balance);
    maxDrawdownSeen = Math.max(maxDrawdownSeen, highWaterMark - balance);
    maxRiskShare = Math.max(maxRiskShare, t.riskAtEntry / policy.startingBalance);

    // Hard rules are checked after every trade so we can name the trade that broke them.
    if (!breach) {
      if ((dailyPnl.get(day) ?? 0) <= -policy.dailyLossLimit) breach = { rule: "daily_loss", tradeId: t.id };
      else if (highWaterMark - balance >= policy.trailingDrawdown) breach = { rule: "trailing_drawdown", tradeId: t.id };
    }
  }

  const days = [...dailyPnl.entries()].map(([date, pnl]) => ({ date, pnl: round2(pnl) }));
  const worstDay = days.length ? days.reduce((a, b) => (b.pnl < a.pnl ? b : a)) : null;
  const bestDay = days.length ? days.reduce((a, b) => (b.pnl > a.pnl ? b : a)) : null;
  const netPnl = round2(balance - policy.startingBalance);
  const bestDayShare = netPnl > 0 && bestDay ? Math.max(0, bestDay.pnl) / netPnl : 0;

  const rules: RuleResult[] = [
    {
      id: "daily_loss",
      kind: "hard",
      passed: !worstDay || worstDay.pnl > -policy.dailyLossLimit,
      value: worstDay ? round2(-Math.min(0, worstDay.pnl)) : 0,
      limit: policy.dailyLossLimit,
      detail: "Largest loss in a single UTC day",
    },
    {
      id: "trailing_drawdown",
      kind: "hard",
      passed: maxDrawdownSeen < policy.trailingDrawdown,
      value: round2(maxDrawdownSeen),
      limit: policy.trailingDrawdown,
      detail: "Largest drop from the equity high-water mark",
    },
    {
      id: "risk_per_trade",
      kind: "soft",
      passed: maxRiskShare <= policy.maxRiskPerTrade,
      value: round2(maxRiskShare * 100),
      limit: round2(policy.maxRiskPerTrade * 100),
      detail: "Largest planned risk on one trade, % of starting balance",
    },
    {
      id: "profit_target",
      kind: "soft",
      passed: netPnl >= policy.profitTarget,
      value: netPnl,
      limit: policy.profitTarget,
      detail: "Net profit since start",
    },
    {
      id: "trading_days",
      kind: "soft",
      passed: days.length >= policy.minTradingDays,
      value: days.length,
      limit: policy.minTradingDays,
      detail: "Distinct days with at least one closed trade",
    },
    {
      id: "consistency",
      kind: "soft",
      passed: netPnl <= 0 || bestDayShare <= policy.maxBestDayShare,
      value: round2(bestDayShare * 100),
      limit: round2(policy.maxBestDayShare * 100),
      detail: "Share of total profit made on the best day, %",
    },
  ];

  const status: AccountReport["status"] = breach
    ? "FAILED"
    : rules.every((r) => r.passed)
      ? "PASSED"
      : "ACTIVE";

  return {
    status,
    balance: round2(balance),
    netPnl,
    highWaterMark: round2(highWaterMark),
    worstDay,
    bestDay,
    tradingDays: days.length,
    rules,
    breach,
  };
}
