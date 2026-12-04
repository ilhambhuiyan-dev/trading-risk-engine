// Run: npm run demo
import { evaluateAccount, EXAMPLE_POLICY, type Trade } from "../src/rules.ts";
import { addSample, emptyAudit, favourableBps, summarize } from "../src/fill-audit.ts";

const trades: Trade[] = [
  { id: "t1", closedAt: "2026-01-05T15:00:00Z", pnl: 640, riskAtEntry: 400 },
  { id: "t2", closedAt: "2026-01-06T15:30:00Z", pnl: -380, riskAtEntry: 400 },
  { id: "t3", closedAt: "2026-01-07T14:10:00Z", pnl: 910, riskAtEntry: 500 },
  { id: "t4", closedAt: "2026-01-08T16:45:00Z", pnl: 720, riskAtEntry: 450 },
  { id: "t5", closedAt: "2026-01-09T15:05:00Z", pnl: 880, riskAtEntry: 500 },
  { id: "t6", closedAt: "2026-01-12T15:20:00Z", pnl: 540, riskAtEntry: 400 },
];

const report = evaluateAccount(trades, EXAMPLE_POLICY);
console.log(`Account status: ${report.status}  net P&L: ${report.netPnl}  days: ${report.tradingDays}`);
for (const r of report.rules) {
  console.log(`  [${r.passed ? "ok" : "--"}] ${r.id.padEnd(18)} ${String(r.value).padStart(8)} / ${r.limit}  (${r.kind})`);
}

// Fill audit: a trader whose fills keep landing just before the market moves their way.
let audit = emptyAudit();
// Later prices drift 1 to 5 bps in the trader's favour, with an occasional loser.
const drifts = [0.03, 0.01, 0.05, -0.02, 0.04, 0.02, 0.03, -0.01, 0.05, 0.02];
for (let i = 0; i < 30; i++) {
  const d = drifts[i % drifts.length];
  const side = i % 2 === 0 ? ("buy" as const) : ("sell" as const);
  const px = 100;
  const later = side === "buy" ? px + d : px - d;
  audit = addSample(audit, favourableBps(side, px, later));
}
console.log("Fill audit:", summarize(audit));
