import { type Fill, type Pair, validateFill } from "./input.js";
export interface Candle {
  time: number;
  open: number;
  close: number;
}
export interface Quote {
  bid: number;
  ask: number;
}
export interface MarketData {
  candles(pair: Pair, start: number, end: number): Promise<Candle[]>;
  quote(pair: Pair): Promise<Quote>;
}
export const minute = 60000;
export function positive(n: number) {
  return Number.isFinite(n) && n > 0;
}
export function validQuote({ bid, ask }: Quote) {
  return positive(bid) && positive(ask) && ask >= bid;
}
export const fixtureMarket: MarketData = {
  async candles(_, start) {
    return Array.from({ length: 15 }, (_, i) => ({
      time: start + i * minute,
      open: 50000,
      close: 50000 + (i + 1) * 5,
    }));
  },
  async quote() {
    return { bid: 50000, ask: 50002 };
  },
};
function measure(
  fill: Fill,
  start: number,
  bars: Candle[] | null,
  quote: Quote | null,
  now: number,
) {
  const { fillPrice, qty, feeUsd = 0 } = fill;
  const direction = fill.side === "buy" ? 1 : -1;
  const bar = (i: number) => bars?.find((c) => c.time === start + i * minute);
  const open = bar(0)?.open;
  const arrival = fill.arrivalPrice ?? (open && positive(open) ? open : null);
  const cost = arrival === null ? null : direction * (fillPrice - arrival);
  const shortfallUsd = cost === null ? null : cost * qty + feeUsd;
  const warnings: string[] = [];
  if (!quote) warnings.push("quote unavailable");
  if (!bars) warnings.push("candles unavailable");
  if (!arrival) warnings.push("arrival unavailable");
  function markout(h: number) {
    const close = bar(h - 1)?.close;
    if (!close || !positive(close) || start + h * minute > now) {
      warnings.push(`${h}m unavailable`);
      return { bps: null, usd: null };
    }
    const move = direction * (close - fillPrice);
    return { bps: (move / fillPrice) * 10000, usd: move * qty };
  }
  const one = markout(1),
    five = markout(5),
    fifteen = markout(15);
  return {
    ...fill,
    notionalUsd: fillPrice * qty,
    arrivalPrice: arrival,
    arrivalSource: fill.arrivalPrice ? "provided" : arrival ? "open" : null,
    bid: quote?.bid ?? null,
    ask: quote?.ask ?? null,
    mid: quote ? (quote.bid + quote.ask) / 2 : null,
    slippageBps: cost !== null && arrival ? (cost / arrival) * 10000 : null,
    shortfallUsd,
    shortfallBps:
      shortfallUsd !== null && arrival ? (shortfallUsd / (arrival * qty)) * 10000 : null,
    markout1mBps: one.bps,
    markout1mUsd: one.usd,
    markout5mBps: five.bps,
    markout5mUsd: five.usd,
    markout15mBps: fifteen.bps,
    markout15mUsd: fifteen.usd,
    toxic: fifteen.bps === null ? null : fifteen.bps < 0,
    warnings,
  };
}
export type Measurement = ReturnType<typeof measure>;
function sum(values: number[]) {
  return values.reduce((a, b) => a + b, 0);
}
function avg(values: number[]) {
  return values.length ? sum(values) / values.length : null;
}
function median(values: number[]) {
  const mid = Math.floor(values.length / 2);
  return avg(values.sort((a, b) => a - b).slice(values.length % 2 ? mid : mid - 1, mid + 1));
}
function summary(key: string, rows: Measurement[]) {
  const values = (field: keyof Measurement) =>
    rows.map((r) => r[field]).filter((n): n is number => typeof n === "number");
  const last = avg(values("markout15mBps"));
  const dollars = values("shortfallUsd");
  return {
    key,
    fillCount: rows.length,
    notionalUsd: sum(values("notionalUsd")),
    avgSlippageBps: avg(values("slippageBps")),
    medianSlippageBps: median(values("slippageBps")),
    avgShortfallBps: avg(values("shortfallBps")),
    shortfallUsd: dollars.length ? sum(dollars) : null,
    avgMarkout1mBps: avg(values("markout1mBps")),
    avgMarkout5mBps: avg(values("markout5mBps")),
    avgMarkout15mBps: last,
    toxic: last === null ? null : last < 0,
  };
}
export type Summary = ReturnType<typeof summary>;
function rank(rows: Measurement[], field: "exchange" | "symbol") {
  const groups = new Map<string, Measurement[]>();
  for (const row of rows) {
    const key = row[field];
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  return Array.from(groups, ([key, rows]) => summary(key, rows)).sort(
    (a, b) =>
      (a.avgSlippageBps ?? Infinity) - (b.avgSlippageBps ?? Infinity) || a.key.localeCompare(b.key),
  );
}
export interface Report {
  fills: Measurement[];
  venues: Summary[];
  symbols: Summary[];
}
function memo<T>(fetch: (pair: Pair, start: number) => Promise<T>) {
  const cache = new Map<string, Promise<T | null>>();
  return (pair: Pair, start = 0) => {
    const key = [pair.exchange, pair.symbol, start].join(":");
    let result = cache.get(key);
    if (!result) {
      result = Promise.resolve()
        .then(() => fetch(pair, start))
        .catch(() => null);
      cache.set(key, result);
    }
    return result;
  };
}
export async function audit(
  input: readonly Fill[],
  market: MarketData,
  now = Date.now(),
): Promise<Report> {
  const quotes = memo(async (pair) => {
    const q = await market.quote(pair);
    return validQuote(q) ? q : null;
  });
  const candles = memo((pair, start) => market.candles(pair, start, start + 15 * minute));
  const rows = input.map(validateFill);
  const fills: Measurement[] = [];
  // Serialize historical requests on each venue while allowing independent venues to proceed.
  await Promise.all(
    [...new Set(rows.map((r) => r.exchange))].map(async (exchange) => {
      for (const [index, fill] of rows.entries()) {
        if (fill.exchange !== exchange) continue;
        const start = Math.floor(Date.parse(fill.timestamp) / minute) * minute;
        const [bars, quote] = await Promise.all([candles(fill, start), quotes(fill)]);
        fills[index] = measure(fill, start, bars, quote, now);
      }
    }),
  );
  return { fills, venues: rank(fills, "exchange"), symbols: rank(fills, "symbol") };
}
