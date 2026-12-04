import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateAccount, EXAMPLE_POLICY, type Trade } from "../src/rules.ts";

const t = (id: string, day: number, pnl: number, risk = 500): Trade => ({
  id,
  closedAt: `2026-01-${String(day).padStart(2, "0")}T15:00:00Z`,
  pnl,
  riskAtEntry: risk,
});

test("passes when target, days, consistency and limits are all met", () => {
  const trades = [t("a", 5, 700), t("b", 6, 600), t("c", 7, 650), t("d", 8, 550), t("e", 9, 700)];
  const r = evaluateAccount(trades, EXAMPLE_POLICY);
  assert.equal(r.status, "PASSED");
  assert.equal(r.netPnl, 3200);
  assert.equal(r.breach, null);
});

test("fails on the trade that breaks the daily loss limit", () => {
  const trades = [t("a", 5, 300), t("b", 6, -600), t("c", 6, -450)];
  const r = evaluateAccount(trades, EXAMPLE_POLICY);
  assert.equal(r.status, "FAILED");
  assert.deepEqual(r.breach, { rule: "daily_loss", tradeId: "c" });
});

test("trailing drawdown is measured from the high-water mark, not the start", () => {
  // Up 1,500, then down 2,000 over several days: below the high by 2,000 although only -500 overall.
  const trades = [t("a", 5, 1500), t("b", 6, -700), t("c", 7, -700), t("d", 8, -600)];
  const r = evaluateAccount(trades, EXAMPLE_POLICY);
  assert.equal(r.status, "FAILED");
  assert.equal(r.breach?.rule, "trailing_drawdown");
  assert.equal(r.highWaterMark, 51500);
});

test("one huge day blocks a pass through the consistency rule", () => {
  const trades = [t("a", 5, 2600), t("b", 6, 100), t("c", 7, 100), t("d", 8, 100), t("e", 9, 200)];
  const r = evaluateAccount(trades, EXAMPLE_POLICY);
  assert.equal(r.status, "ACTIVE");
  assert.equal(r.rules.find((x) => x.id === "consistency")?.passed, false);
});

test("oversized risk on one trade blocks a pass", () => {
  const trades = [t("a", 5, 700, 2000), t("b", 6, 600), t("c", 7, 650), t("d", 8, 550), t("e", 9, 700)];
  const r = evaluateAccount(trades, EXAMPLE_POLICY);
  assert.equal(r.rules.find((x) => x.id === "risk_per_trade")?.passed, false);
  assert.equal(r.status, "ACTIVE");
});

test("trade order does not matter: input is sorted by close time", () => {
  const trades = [t("c", 7, -450), t("a", 5, 300), t("b", 6, -600)];
  const r = evaluateAccount(trades, EXAMPLE_POLICY);
  assert.equal(r.balance, 49250);
});

test("an empty account is active with no breach", () => {
  const r = evaluateAccount([], EXAMPLE_POLICY);
  assert.equal(r.status, "ACTIVE");
  assert.equal(r.tradingDays, 0);
});
