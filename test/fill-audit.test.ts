import { test } from "node:test";
import assert from "node:assert/strict";
import { addSample, emptyAudit, favourableBps, summarize, tStat, EXAMPLE_AUDIT_POLICY } from "../src/fill-audit.ts";

// Small deterministic PRNG so the tests never flake.
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 2 ** 32;
    return seed / 2 ** 32;
  };
}
const normal = (r: () => number) => Math.sqrt(-2 * Math.log(r() || 1e-12)) * Math.cos(2 * Math.PI * r());

test("favourable move is positive for a buy that rises and a sell that falls", () => {
  assert.ok(favourableBps("buy", 100, 100.05) > 0);
  assert.ok(favourableBps("sell", 100, 99.95) > 0);
  assert.equal(Math.round(favourableBps("buy", 100, 100.01) * 100) / 100, 1);
});

test("rejects non-positive prices", () => {
  assert.throws(() => favourableBps("buy", 0, 100));
});

test("running mean and variance match a direct calculation", () => {
  const xs = [1.2, -0.4, 3.1, 0.0, 2.2, -1.5, 0.8];
  let s = emptyAudit();
  for (const x of xs) s = addSample(s, x);
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const variance = xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1);
  assert.ok(Math.abs(s.mean - mean) < 1e-12);
  assert.ok(Math.abs(s.m2 / (s.n - 1) - variance) < 1e-12);
  assert.ok(Math.abs(tStat(s) - mean / Math.sqrt(variance / xs.length)) < 1e-9);
});

test("an honest trader (noise around zero) is not flagged", () => {
  const r = rng(7);
  let s = emptyAudit();
  for (let i = 0; i < 500; i++) s = addSample(s, normal(r) * 3);
  assert.equal(s.flagged, false);
});

test("a trader with a consistent latency edge is flagged", () => {
  const r = rng(11);
  let s = emptyAudit();
  for (let i = 0; i < 60; i++) s = addSample(s, 2.5 + normal(r) * 2);
  assert.equal(s.flagged, true);
});

test("no judgment before the minimum sample size", () => {
  let s = emptyAudit();
  for (let i = 0; i < EXAMPLE_AUDIT_POLICY.minSamples - 1; i++) s = addSample(s, 10);
  assert.equal(s.flagged, false);
});

test("a flag is sticky so the account stays in review", () => {
  let s = emptyAudit();
  for (let i = 0; i < 40; i++) s = addSample(s, 4 + (i % 3));
  assert.equal(s.flagged, true);
  for (let i = 0; i < 200; i++) s = addSample(s, -5);
  assert.equal(summarize(s).flagged, true);
});
