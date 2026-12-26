import assert from "node:assert/strict";
import { test } from "node:test";
import { audit, type Fill, type MarketData, parseFills, render, samples } from "../src/index.js";

const fill: Fill = {
  exchange: "binance",
  symbol: "BTC/USDT",
  side: "buy",
  timestamp: "2025-01-01T00:00:30.000Z",
  fillPrice: 101,
  qty: 2,
  feeUsd: 1,
};
const start = Date.parse(fill.timestamp) - 30000;
const market: MarketData = {
  async candles() {
    return [0, 4, 14, 15].map((i) => ({
      time: start + i * 60000,
      open: 100,
      close: i === 0 ? 102 : 99,
    }));
  },
  async quote() {
    return { bid: 1, ask: 2 };
  },
};
test("signed costs, completed bars, fee rebates and rankings", async () => {
  const result = await audit(
    [fill, { ...fill, side: "sell", exchange: "bybit", arrivalPrice: 100, feeUsd: -1 }],
    market,
  );
  const [buy, sell] = result.fills;
  assert.equal(buy?.slippageBps, 100);
  assert.equal(buy?.shortfallUsd, 3);
  assert.equal(buy?.shortfallBps, 150);
  assert.equal(buy?.markout1mUsd, 2);
  assert.equal(buy?.markout5mUsd, -4);
  assert.equal(buy?.markout15mBps, (-2 / 101) * 10000);
  assert.equal(sell?.shortfallUsd, -3);
  assert.equal(sell?.markout1mUsd, -2);
  assert.equal(sell?.markout15mUsd, 4);
  assert.equal(result.venues[0]?.key, "bybit");
  assert.equal(result.symbols[0]?.medianSlippageBps, 0);
  assert.equal(result.symbols[0]?.notionalUsd, 404);
  assert.equal(result.venues[1]?.toxic, true);
});
test("unavailable candles never use the live quote, partial failures stay local", async () => {
  const { fills } = await audit([fill, { ...fill, exchange: "kraken", arrivalPrice: 100 }], {
    ...market,
    async candles(f, start, end) {
      if (f.exchange === "kraken") throw Error("private detail");
      return market.candles(f, start, end);
    },
    async quote(f) {
      if (f.exchange === "binance") throw Error();
      return { bid: 1, ask: 2 };
    },
  });
  assert.equal(fills[0]?.mid, null);
  assert.equal(fills[0]?.slippageBps, 100);
  assert.equal(fills[1]?.mid, 1.5);
  assert.equal(fills[1]?.shortfallUsd, 3);
  assert.equal(fills[1]?.markout1mUsd, null);
  assert.ok(!JSON.stringify(fills).includes("private detail"));
  const missing = await audit([fill], {
    ...market,
    async candles() {
      return [];
    },
  });
  assert.equal(missing.fills[0]?.slippageBps, null);
  assert.equal(missing.venues[0]?.avgMarkout1mBps, null);
});
test("CSV, JSON validation and escaping", async () => {
  for (const format of ["csv", "json"] as const)
    assert.ok(parseFills(samples(format), format).length);
  for (const patch of [
    { qty: 0 },
    { qty: true },
    { fillPrice: "Infinity" },
    { feeUsd: "bad" },
    { timestamp: "bad" },
    { side: "hold" },
    { exchange: "other" },
    { symbol: "../../path" },
  ]) {
    assert.throws(() => parseFills(JSON.stringify([{ ...fill, ...patch }]), "json"));
  }
  assert.throws(() => parseFills("timestamp,timestamp\n1,2", "csv"));
  const data = await audit([{ ...fill, orderType: '=SUM(1,2)"' }], market);
  assert.match(render(data, "csv"), /"'=SUM\(1,2\)"""/);
});
test("fractional USD costs stay exact, incomplete horizons are missing and duplicate requests coalesce", async () => {
  let books = 0,
    bars = 0;
  const f = { ...fill, fillPrice: 0.3, arrivalPrice: 0.2, feeUsd: 0.01, qty: 0.1 };
  const report = await audit(
    [f, f],
    {
      async quote(pair) {
        books++;
        return market.quote(pair);
      },
      async candles(...args) {
        bars++;
        return market.candles(...args);
      },
    },
    start + 60001,
  );
  assert.equal(books, 1);
  assert.equal(bars, 1);
  assert.equal(report.fills[0]?.shortfallUsd, 0.02);
  assert.equal(report.fills[0]?.shortfallBps, 10000);
  assert.equal(report.fills[0]?.markout1mBps, null);
  assert.equal(report.venues[0]?.shortfallUsd, 0.04);
});
test("CSV formula prefixes are quoted as text while negative numeric columns stay numeric", async () => {
  for (const prefix of ["+", "-", "@", "  ="]) {
    const csv = render(await audit([{ ...fill, orderType: `${prefix}cmd` }], market), "csv");
    assert.ok(csv.includes(`'${prefix}cmd`));
    assert.ok(csv.includes(",-4,"));
  }
});
