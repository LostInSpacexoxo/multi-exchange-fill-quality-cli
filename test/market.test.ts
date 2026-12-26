import assert from "node:assert/strict";
import { after, test } from "node:test";
import nock from "nock";
import { type Exchange, exchanges, PublicMarket } from "../src/index.js";

assert.ok(nock.isActive(), "HTTP mocking must be enabled");
nock.disableNetConnect();
after(() => {
  nock.cleanAll();
  nock.enableNetConnect();
});
const time = 1735776000000;
const sec = time / 1000;
const candle = [String(time), "98", "102", "97", "99", "1", "1", "1", "1"];
const quote = { bid: 100, ask: 101 };
const ticker = { bidPrice: "100", askPrice: "101" };
const okx = (data: unknown) => ({ code: "0", msg: "", data: [data] });
const ku = (data: unknown) => ({ code: "200000", data });
const bg = (data: unknown) => ({ code: "00000", msg: "success", data: [data] });
const by = (data: unknown) => ({ retCode: 0, result: { list: [data] } });
const responses: Record<Exclude<Exchange, "hyperliquid">, [RegExp, object, RegExp, object]> = {
  gateio: [
    /tickers/,
    [{ highest_bid: "100", lowest_ask: "101" }],
    /candlesticks/,
    [[sec, 1, 99, 102, 97, 98]],
  ],
  kucoin: [/level1/, ku({ bestBid: 100, bestAsk: 101 }), /candles/, ku([[sec, 98, 99]])],
  coinbase: [
    /market\/product_book/,
    { pricebook: { bids: [{ price: 100 }], asks: [{ price: 101 }] } },
    /market\/products\/BTC-USD\/candles/,
    { candles: [{ start: sec, open: 98, close: 99 }] },
  ],
  kraken: [
    /Ticker/,
    { error: [], result: { XXBTZUSD: { b: [100], a: [101] } } },
    /OHLC/,
    { error: [], result: { last: sec, XXBTZUSD: [[sec, 98, 102, 97, 99]] } },
  ],
  htx: [
    /merged/,
    { status: "ok", tick: { bid: [100], ask: [101] } },
    /kline/,
    { status: "ok", data: [{ id: sec, open: 98, close: 99 }] },
  ],
  binance: [/bookTicker/, ticker, /klines/, [candle]],
  bybit: [/tickers/, by({ bid1Price: 100, ask1Price: 101 }), /kline/, by(candle)],
  okx: [/ticker/, okx({ bidPx: 100, askPx: 101 }), /history-candles/, okx(candle)],
  bitget: [/tickers/, bg({ bidPr: 100, askPr: 101 }), /history-candles/, bg(candle)],
};
for (const exchange of exchanges)
  test(`keyless ${exchange} quote and candles`, async () => {
    const market = new PublicMarket();
    const symbol =
      exchange === "hyperliquid" ? "UBTC/USDC" : exchange === "coinbase" ? "BTC/USD" : "BTC/USDT";
    const scope = nock(/https:\/\/.+/, {
      badheaders: [
        "authorization",
        "x-mbx-apikey",
        "api-key",
        "kc-api-key",
        "ok-access-key",
        "access-key",
        "x-bapi-api-key",
        "key",
      ],
    });
    if (exchange === "hyperliquid") {
      for (const [type, body] of Object.entries({
        allPerpMetas: [{ universe: [] }],
        perpDexs: [],
        spotMeta: {
          tokens: [
            { name: "UBTC", index: 1, szDecimals: 5 },
            { name: "USDC", index: 0 },
          ],
          universe: [{ index: 4, name: "@4", tokens: [1, 0] }],
        },
        l2Book: { levels: [[{ px: 100 }], [{ px: 101 }]] },
        candleSnapshot: [{ t: time, o: 98, c: 99 }],
      }))
        scope.post("/info", (b) => b.type === type).reply(200, body);
    } else {
      const [book, b, candles, c] = responses[exchange];
      scope.get(book).reply(200, b).get(candles).reply(200, c);
    }
    const pair = { exchange, symbol };
    assert.deepEqual(await market.quote(pair), quote);
    assert.deepEqual(await market.candles(pair, time, time + 900000), [
      { time, open: 98, close: 99 },
    ]);
    scope.done();
  });
test("HTX settings omit symbols", async () => {
  nock(/https:\/\/.+/)
    .get("/v1/settings/common/market-symbols")
    .reply(200, { status: "ok", data: [{ symbol: "btcusdt", pp: 2, ap: 5 }] });
  assert.deepEqual(await new PublicMarket().increments({ exchange: "htx", symbol: "BTC/USDT" }), {
    tick: "0.01",
    step: "0.00001",
  });
});
