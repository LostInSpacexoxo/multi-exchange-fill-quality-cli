import { exchanges, minute, PublicMarket, positive } from "../src/index.js";

if (process.env.RUN_LIVE_TESTS !== "1") {
  console.error("Refusing public network probes without RUN_LIVE_TESTS=1");
  process.exit(1);
}
const market = new PublicMarket();
const end = Math.floor(Date.now() / minute) * minute;
for (const exchange of exchanges) {
  const symbol =
    exchange === "hyperliquid"
      ? "UBTC/USDC"
      : exchange === "coinbase" || exchange === "kraken"
        ? "BTC/USD"
        : "BTC/USDT";
  const pair = { symbol, exchange };
  const [book, bars] = await Promise.allSettled([
    market.quote(pair),
    market.candles(pair, end - 15 * minute, end),
  ]);
  const recent =
    bars.status === "fulfilled" &&
    bars.value.some(
      (c) => c.time >= end - 15 * minute && c.time < end && positive(c.open) && positive(c.close),
    );
  const ok = book.status === "fulfilled" && recent;
  if (!ok) process.exitCode = 1;
  console.log(
    `${ok ? "PASS" : "FAIL"} ${exchange} ${symbol} BBO=${book.status === "fulfilled" ? "ok" : "failed"} candles=${recent ? "ok" : "failed"}`,
  );
}
