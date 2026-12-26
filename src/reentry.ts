import { Decimal } from "decimal.js";
import { fixtureMarket, type Quote } from "./audit.js";
import {
  exchangeName,
  InputError,
  normalizeSymbol,
  numeric,
  type Pair,
  type Side,
  sideName,
} from "./input.js";
import { caps, place } from "./journal.js";
import { type Increments, PublicMarket } from "./market.js";
import { credentials, type OrderTemplate, template } from "./orders.js";

export interface ReentryOptions extends Pair {
  side: Side;
  notionalUsd: number;
  offsetBps?: number;
  fixture?: boolean;
  live?: boolean;
}
const D = Decimal.clone({ precision: 48 });
function round(value: Decimal, unit: string, up = false) {
  const step = new D(unit);
  if (!step.isFinite() || step.lte(0)) throw Error("Missing increment");
  const count = value.div(step);
  return (up ? count.ceil() : count.floor()).mul(step);
}
export interface ReentryPlan {
  live: boolean;
  fixture: boolean;
  symbol: string;
  side: Side;
  price: string;
  size: string;
  notionalUsd: string;
  offsetBps: number;
  quote: Quote;
  order: OrderTemplate;
  receipt?: { id: string; status: "open" | "closed" };
}
export async function reentryPlan(options: ReentryOptions): Promise<ReentryPlan> {
  const pair = {
    exchange: exchangeName(options.exchange),
    symbol: normalizeSymbol(options.symbol),
  };
  const side = sideName(options.side);
  const usd = numeric(options.notionalUsd, "notional");
  const offset = numeric(options.offsetBps ?? 5, "offset", false);
  if (usd > caps.orderUsd) throw new InputError(`Order cap is USD ${caps.orderUsd}`);
  if (offset < 0 || offset > 1000) throw new InputError("Offset must be 0 to 1000 bps");
  const live = options.live === true;
  if (live && options.fixture) throw new InputError("Fixture cannot be live");
  const auth = live ? credentials(pair.exchange) : undefined;
  const market = options.fixture ? fixtureMarket : new PublicMarket();
  const quote = await market.quote(pair);
  const { tick, step, assetId }: Increments =
    market instanceof PublicMarket
      ? await market.increments(pair)
      : { tick: "0.01", step: "0.000001" };
  const buy = side === "buy";
  const raw = new D(buy ? quote.bid : quote.ask)
    .times(new D(10000).plus(buy ? -offset : offset))
    .div(10000);
  let limit = round(raw, tick, !buy);
  if (pair.exchange === "hyperliquid") {
    // Spot prices may always be integers, otherwise at most five significant digits.
    const sigStep = new D(10).pow(Math.min(0, raw.e - 4));
    limit = round(limit, sigStep.toFixed(), !buy);
  }
  if (!limit.isFinite() || limit.lte(0) || (buy ? limit.gte(quote.ask) : limit.lte(quote.bid)))
    throw new InputError("No passive price");
  const qty = round(new D(usd).div(limit), step);
  if (qty.lte(0) || qty.mul(limit).gt(usd)) throw new InputError("Notional cannot be sized safely");
  const price = limit.toFixed(),
    size = qty.toFixed();
  const order = template(pair, side, price, size, assetId);
  const plan = {
    live,
    fixture: !!options.fixture,
    symbol: pair.symbol,
    side,
    price,
    size,
    notionalUsd: limit.times(qty).toFixed(),
    offsetBps: offset,
    quote,
    order,
  };
  if (!auth) return plan;
  // Never return account identifiers or SDK mutations to the caller.
  const request = structuredClone(order);
  if (request.exchange === "htx" && auth.account)
    Object.assign(request.payload, { "account-id": auth.account });
  const receipt = await place(pair, usd, assetId, request, auth);
  return { ...plan, receipt };
}
