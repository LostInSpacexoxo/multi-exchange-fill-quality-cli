# multi-exchange-fill-quality-cli

```sh
npm install multi-exchange-fill-quality-cli
npx multi-exchange-fill-quality-cli --help
```

Audit spot fills against one-minute candles and current quotes, or preview a passive re-entry. Requires Node.js 22.18+ and npm. Audits use public data without credentials. Orders and cancellations default to dry-run.

> **Hyperliquid referral and 0.1% builder fee**
> On the first order or cancellation from a client, the SDK attempts to set the `SIEBLY` referral. It includes the fixed **0.1% builder fee** after confirming approval. With a main-wallet key it may request approval automatically in the background. API wallets cannot approve it. A failed approval check can leave the order without a builder fee. Review the [SDK’s referral and builder details](https://github.com/sieblyio/hyperliquid-api#referral--builder-codes-4-fee-discount) before using live mode.

To install from GitHub with npm’s Git build step enabled, run

```sh
npm install github:LostInSpacexoxo/multi-exchange-fill-quality-cli
npx multi-exchange-fill-quality-cli --help
```

## Try an offline audit

```sh
npx multi-exchange-fill-quality-cli sample-fills > fills.csv
npx multi-exchange-fill-quality-cli audit --input fills.csv --fixture --table
npx multi-exchange-fill-quality-cli sample-fills --json > fills.json
npx multi-exchange-fill-quality-cli audit --input fills.json --fixture --json > report.json
npx multi-exchange-fill-quality-cli audit --input fills.csv --exchanges binance,coinbase --fixture --csv > report.csv
```

**Fixture output** from the table command, excerpted below. Both fills cost 7 bps including fees. After 15 minutes the buy had gained $0.13 and the sell had lost $0.08 relative to their execution prices.

```text
costs and markouts (bps unless USD, fee in USD)
#  USD     fee   slip  IS  IS.USD  1m           5m          15m        toxic  warnings
1  100.02  0.05  2     7   0.07    -0.99980004  2.9994001   12.997401  false
2  49.995  0.03  1     7   0.035   -2.0002      -6.0006001  -16.0016   true

markout dollars and current quotes
#  1m.USD  5m.USD  15m.USD  bid    ask    type
1  -0.01   0.03    0.13     50000  50002  limit
2  -0.01   -0.03   -0.08    50000  50002  market

venues
key       fills  USD     slip.avg  slip.med  IS.avg  IS.USD  1m.avg       5m.avg      15m.avg    toxic
coinbase  1      49.995  1         1         7       0.035   -2.0002      -6.0006001  -16.0016   true
binance   1      100.02  2         2         7       0.07    -0.99980004  2.9994001   12.997401  false

```

Fixtures use a synthetic $50,000 open, closes rising $5 per minute from that open and a $50,000 / $50,002 book for every symbol. Omit `--fixture` for public data. For example, with your own recent log, run

```sh
npx multi-exchange-fill-quality-cli audit --input recent.csv --exchanges binance kraken --json
```

### Input and interpretation

Use a CSV header or a JSON array with one object per fill. Run `sample-fills` for the precise field names.

| Field | Meaning |
| --- | --- |
| `timestamp` | ISO 8601 with timezone, Unix seconds (10 digits) or milliseconds (13 digits) |
| `exchange` | Venue ID from the SDK table below |
| `symbol` | Spot pair, e.g. `BTC/USDT`, `BTC/USD` or Hyperliquid `UBTC/USDC`. Dashes, underscores and compact symbols also work. |
| `side` | `buy` or `sell` |
| `fillPrice`, `qty` | Positive execution price and base quantity |
| `arrivalPrice` | Optional positive benchmark, preferably observed at order arrival |
| `feeUsd` | Optional signed fee in dollars, default zero. Use a negative value for a rebate. |
| `orderType` | Optional text for display |

USD, USDC and USDT are treated at parity. There is no FX or depeg adjustment. Each fill uses its own venue and pair. The current best bid, ask and midpoint give context only.

- Let `d` be +1 for buys and −1 for sells, `P` the fill price, `Q` the quantity and `A` the arrival price. Notional is `P × Q`. If arrival is absent, the open of the fill’s UTC minute is a proxy. The report identifies the source.
- **Slippage** is `10,000 × d × (P − A) / A`. **Implementation shortfall** (IS) is `d × (P − A) × Q + feeUsd` in dollars, converted to bps against `A × Q`. Positive values are costs. This measures filled quantity only.
- **Markout** at 1, 5 and 15 minutes is `d × (close − P) × Q` in dollars or `10,000 × d × (close − P) / P` in bps. Positive is favorable. After the horizon elapses, use the bar closing at the minute boundary at or immediately before it. For a 12:00:15 fill, the 5m observation is the close at 12:05:00. No later prices or fee deductions enter markout.
- Venue and symbol rankings sort by ascending mean slippage, missing last. Averages and medians weight each observed fill equally. Dollar totals sum available values. A negative 15m markout flags a toxic fill. Group flags use the mean 15m markout. JSON and CSV include toxic fill counts.
- Missing bars, limited history, unavailable pairs, throttling and failed quotes can produce partial results. HTX supplies a recent window of up to 2,000 candles. Check per-fill warnings and missing values (`null` in JSON, blank in CSV, `-` in tables). CSV combines fills, venues and symbols using a `section` column and escapes formula-like text. Fixture notices go to stderr.

## Passive re-entry and owned cancellation

```sh
npx multi-exchange-fill-quality-cli reentry-plan --symbol BTC/USDT --side buy --notional-usd 100 --exchange binance --offset-bps 5 --fixture
```

**Fixture output** for this dry-run command

```json
{
  "live": false,
  "fixture": true,
  "symbol": "BTC/USDT",
  "side": "buy",
  "price": "49975",
  "size": "0.002001",
  "notionalUsd": "99.999975",
  "offsetBps": 5,
  "quote": {
    "bid": 50000,
    "ask": 50002
  },
  "order": {
    "exchange": "binance",
    "method": "submitNewOrder",
    "payload": {
      "symbol": "BTCUSDT",
      "side": "BUY",
      "type": "LIMIT_MAKER",
      "newOrderRespType": "RESULT",
      "quantity": "0.002001",
      "price": "49975"
    }
  }
}
```

The default venue is Binance. The default 5 bps offset moves buys below the bid and sells above the ask. Allowed offsets are 0–1,000 bps. The planner rounds the price outward and size down. Fixtures use a 0.01 tick and 0.000001 size step. Omit `--fixture` to preview using current public quotes and instrument increments. Venues may still reject an order for minimum size, balance, market status or a changed book.

The template gives the SDK method and input payload. The SDK supplies signing and broker attribution at request time. Some client IDs are generated afresh. HTX’s account ID stays a placeholder in output. Hyperliquid uses the resolved spot asset ID for real instruments.

**Live mode can move funds.** Only append `--live` after reviewing the preview. It fetches fresh quotes and prepares a new order. It requires environment credentials and rejects `--fixture`. Use a restricted trading key without withdrawal permissions. Keep SDK tracing and Node debug logging off.

| Venue | Environment variables |
| --- | --- |
| Binance, Bybit, Gate.io, Kraken | Uppercase ID plus `_API_KEY` and `_API_SECRET`, e.g. `BINANCE_API_KEY` and `BINANCE_API_SECRET` |
| KuCoin, OKX, Bitget | Same two suffixes plus `_API_PASSPHRASE` |
| HTX | `HTX_API_KEY`, `HTX_API_SECRET`, `HTX_ACCOUNT_ID` |
| Coinbase | `COINBASE_API_KEY` (CDP name), `COINBASE_API_SECRET` (CDP private key with actual or escaped newlines) |
| Hyperliquid | `HYPERLIQUID_PRIVATE_KEY` (prefer an API wallet, see fee notice above) |

Use the returned `receipt.id` as `ORDER_ID` to preview cancellation. Append `--live` to this command to request cancellation with the original credentials.

```sh
npx multi-exchange-fill-quality-cli cancel-owned --exchange binance --order-id "$ORDER_ID"
```

Hard limits across venues sharing one local journal are **$100 per order, $250 per rolling 60-minute session, $500 per UTC day and three simultaneous open or pending orders**. Requested notional is reserved to the next cent before submission. Cancels never refund turnover. Limits cover this tool’s journal only. Other machines, accounts using separate home directories and external trades are outside its view.

The journal lives at `~/.multi-exchange-fill-quality-cli/orders.json`. Updates use an exclusive lock and atomic replacement. A credential-bound receipt is required for live cancellation. The tool never sends a cancel-all request. An acknowledged cancel may be asynchronous. Verify final status with the venue.

No background process tracks later fills. A crash, rejection or ambiguous response can leave a pending reservation, an open entry or a stale lock. Stop other instances, verify orders directly at the venue and back up the journal before manual reconciliation. Only after confirming closure, retire stale entries while preserving their time and cents for turnover accounting. Do not retry an uncertain order blindly.

## Typed ESM library

```ts
import {
  audit, fixtureMarket, parseFills, PublicMarket, reentryPlan, samples, type Report,
} from "multi-exchange-fill-quality-cli"

const fills = parseFills(samples("csv"), "csv")
const report: Report = await audit(fills, fixtureMarket)
console.log(report.venues)
const plan = await reentryPlan({
  exchange: "binance", symbol: "BTC/USDT", side: "buy", notionalUsd: 100, fixture: true,
})
console.log(plan.order)
// Use new PublicMarket() as audit's second argument for keyless network data.
```

You can supply your own `MarketData` with `quote(pair)` and `candles(pair, start, end)`. Times are UTC milliseconds at candle open. The library also exports `render`, `caps` and `cancelOwned(exchange, orderId, live = false)`.

## SDKs

The Siebly SDKs are easy to use because they provide typed requests and responses and handle exchange-specific signing. Their WebSocket clients also provide reconnect support. This CLI uses REST snapshots and leaves the SDKs’ broker, referral and builder behavior intact.

| Venue ID | npm | GitHub |
| --- | --- | --- |
| `htx` | [@siebly/htx-api](https://www.npmjs.com/package/@siebly/htx-api) | [source](https://github.com/sieblyio/htx-api) |
| `hyperliquid` | [@siebly/hyperliquid-api](https://www.npmjs.com/package/@siebly/hyperliquid-api) | [source](https://github.com/sieblyio/hyperliquid-api) |
| `kraken` | [@siebly/kraken-api](https://www.npmjs.com/package/@siebly/kraken-api) | [source](https://github.com/sieblyio/kraken-api) |
| `binance` | [binance](https://www.npmjs.com/package/binance) | [source](https://github.com/sieblyio/binance) |
| `bitget` | [bitget-api](https://www.npmjs.com/package/bitget-api) | [source](https://github.com/sieblyio/bitget-api) |
| `bybit` | [bybit-api](https://www.npmjs.com/package/bybit-api) | [source](https://github.com/sieblyio/bybit-api) |
| `coinbase` | [coinbase-api](https://www.npmjs.com/package/coinbase-api) | [source](https://github.com/sieblyio/coinbase-api) |
| `gateio` | [gateio-api](https://www.npmjs.com/package/gateio-api) | [source](https://github.com/sieblyio/gateio-api) |
| `kucoin` | [kucoin-api](https://www.npmjs.com/package/kucoin-api) | [source](https://github.com/sieblyio/kucoin-api) |
| `okx` | [okx-api](https://www.npmjs.com/package/okx-api) | [source](https://github.com/sieblyio/okx-api) |

## Development and verification

```sh
npm ci
npm run typecheck
npm run build
npm run lint
npm test
npm run verify:package
```

Offline tests mock SDK HTTP traffic, including signed requests with ephemeral keys. The package check uses npm and tar, scans the packed files and installs into an isolated temporary directory with a fresh npm cache. There is no telemetry or postinstall hook.

The optional network check requires explicit opt-in. It requests a public quote and recent candles from every venue, prints per-venue results and exits nonzero on any failure or when the gate is unset. It uses no credentials and submits no orders.

```sh
RUN_LIVE_TESTS=1 npm run test:live
```

[MIT license](LICENSE)
