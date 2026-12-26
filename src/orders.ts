import { SpotClient as Htx } from "@siebly/htx-api";
import { RestClient as Hyperliquid } from "@siebly/hyperliquid-api";
import { SpotClient as Kraken } from "@siebly/kraken-api";
import { MainClient as Binance } from "binance";
import { RestClientV2 as Bitget } from "bitget-api";
import { RestClientV5 as Bybit } from "bybit-api";
import { CBAdvancedTradeClient as Coinbase } from "coinbase-api";
import { RestClient as Gate } from "gateio-api";
import { SpotClient as Kucoin } from "kucoin-api";
import { RestClient as Okx } from "okx-api";
import { type Exchange, InputError, type Pair, type Side } from "./input.js";
import { instrument, network } from "./market.js";

export const notice =
  "Hyperliquid: the SDK attempts SIEBLY referral on orders and cancels. A 0.1% builder fee applies when approved. A main wallet may auto-approve in the background.";
const tracing = [
  "GATETRACE",
  "KUCOINTRACE",
  "CBTRACE",
  "KRAKENTRACE",
  "HTXTRACE",
  "BYBITTRACE",
  "BITGETTRACE",
  "NODE_DEBUG",
].some((name) => process.env[name]);
export function credentials(exchange: Exchange) {
  if (tracing) throw new InputError("Disable SDK tracing and NODE_DEBUG before live actions");
  const read = (suffix: string) => {
    const name = `${exchange.toUpperCase()}_${suffix}`;
    const value = process.env[name];
    if (!value?.trim()) throw new InputError(`Missing ${name}`);
    return value;
  };
  const hyper = exchange === "hyperliquid";
  return {
    apiKey: hyper ? "" : read("API_KEY"),
    apiSecret: hyper ? read("PRIVATE_KEY") : read("API_SECRET").replaceAll("\\n", "\n"),
    apiPass: ["okx", "bitget", "kucoin"].includes(exchange) ? read("API_PASSPHRASE") : undefined,
    account: exchange === "htx" ? read("ACCOUNT_ID") : undefined,
  };
}
type Auth = ReturnType<typeof credentials>;
export function template(
  pair: Pair,
  side: Side,
  price: string,
  size: string,
  assetId?: number,
  account?: string,
) {
  const { exchange } = pair;
  const symbol = instrument(pair);
  const upper = side === "buy" ? "BUY" : "SELL";
  switch (exchange) {
    case "gateio":
      return {
        exchange,
        method: "submitSpotOrder",
        payload: {
          currency_pair: symbol,
          account: "spot",
          side,
          type: "limit",
          amount: size,
          price,
          time_in_force: "poc",
        },
      } as const;
    case "kucoin":
      return {
        exchange,
        method: "submitHFOrder",
        payload: {
          symbol,
          side,
          type: "limit",
          size,
          price,
          postOnly: true,
          clientOid: new Kucoin().generateNewOrderID(),
        },
      } as const;
    case "coinbase":
      return {
        exchange,
        method: "submitOrder",
        payload: {
          product_id: symbol,
          side: upper,
          client_order_id: new Coinbase().generateNewOrderId(),
          order_configuration: {
            limit_limit_gtc: { base_size: size, limit_price: price, post_only: true },
          },
        },
      } as const;
    case "hyperliquid":
      return {
        exchange,
        method: "submitLimitOrder",
        payload: { symbol: assetId ?? symbol, side, size, price, postOnly: true },
      } as const;
    case "kraken":
      return {
        exchange,
        method: "submitOrder",
        payload: {
          pair: symbol,
          type: side,
          ordertype: "limit",
          volume: size,
          price,
          oflags: "post",
        },
      } as const;
    case "htx":
      return {
        exchange,
        method: "submitOrder",
        payload: {
          "account-id": account ?? "<HTX_ACCOUNT_ID>",
          symbol,
          type: `${side}-limit-maker`,
          amount: size,
          price,
        },
      } as const;
    case "binance":
      return {
        exchange,
        method: "submitNewOrder",
        payload: {
          symbol,
          side: upper,
          type: "LIMIT_MAKER",
          newOrderRespType: "RESULT",
          quantity: size,
          price,
        },
      } as const;
    case "bybit":
      return {
        exchange,
        method: "submitOrder",
        payload: {
          category: "spot",
          symbol,
          side: side === "buy" ? "Buy" : "Sell",
          orderType: "Limit",
          timeInForce: "PostOnly",
          qty: size,
          price,
        },
      } as const;
    case "okx":
      return {
        exchange,
        method: "submitOrder",
        payload: {
          instId: symbol,
          side,
          tdMode: "cash",
          ordType: "post_only",
          sz: size,
          px: price,
        },
      } as const;
    case "bitget":
      return {
        exchange,
        method: "spotSubmitOrder",
        payload: { symbol, side, orderType: "limit", force: "post_only", price, size },
      } as const;
  }
}
export type OrderTemplate = ReturnType<typeof template>;
function coinbase({ apiKey, apiSecret }: Auth) {
  return new Coinbase({ cdpApiKey: { name: apiKey, privateKey: apiSecret } }, network);
}
function binance({ apiKey, apiSecret }: Auth) {
  return new Binance({ api_key: apiKey, api_secret: apiSecret, disableTimeSync: true }, network);
}
function bybit({ apiKey, apiSecret }: Auth) {
  return new Bybit({ key: apiKey, secret: apiSecret, throwExceptions: true }, network);
}
function kucoin({ apiKey, apiSecret, apiPass }: Auth) {
  return new Kucoin({ apiKey, apiSecret, apiPassphrase: apiPass }, network);
}
function ensure(ok: unknown): asserts ok {
  if (!ok) throw Error("Missing acknowledgement");
}
function receipt(id: unknown, closed = false) {
  ensure(
    (typeof id === "string" && /^[\w-]{1,128}$/.test(id)) ||
      (typeof id === "number" && Number.isSafeInteger(id) && id > 0),
  );
  return { id: String(id), closed };
}
export async function submit(order: OrderTemplate, auth: Auth) {
  const { apiKey, apiSecret, apiPass } = auth;
  const keys = { apiKey, apiSecret };
  switch (order.exchange) {
    case "gateio": {
      const r = await new Gate(keys, network).submitSpotOrder(order.payload);
      return receipt(r.id, r.status === "closed" || r.status === "cancelled");
    }
    case "kucoin": {
      const r = await kucoin(auth).submitHFOrder(order.payload);
      ensure(r.code === "200000");
      return receipt(r.data.orderId);
    }
    case "coinbase": {
      const r = await coinbase(auth).submitOrder(order.payload);
      ensure(r.success);
      return receipt(r.success_response?.order_id);
    }
    case "hyperliquid": {
      const r = await new Hyperliquid({ privateKey: apiSecret }, network).submitLimitOrder(
        order.payload,
      );
      ensure(r.status === "ok");
      const status = r.response.data.statuses[0];
      ensure(status && !("error" in status));
      return "resting" in status ? receipt(status.resting.oid) : receipt(status.filled.oid, true);
    }
    case "kraken": {
      const r = await new Kraken(keys, network).submitOrder(order.payload);
      ensure(r.error.length === 0);
      return receipt(r.result.txid?.[0]);
    }
    case "htx": {
      const r = await new Htx(keys, network).submitOrder(order.payload);
      ensure(r.status === "ok");
      return receipt(r.data);
    }
    case "binance": {
      const r = await binance(auth).submitNewOrder(order.payload);
      return receipt(r.orderId, r.status === "FILLED" || r.status === "EXPIRED");
    }
    case "bybit": {
      const r = await bybit(auth).submitOrder(order.payload);
      ensure(r.retCode === 0);
      return receipt(r.result.orderId);
    }
    case "okx": {
      const [r] = await new Okx({ ...keys, apiPass }, network).submitOrder(order.payload);
      ensure(r?.sCode === "0");
      return receipt(r.ordId);
    }
    case "bitget": {
      const r = await new Bitget({ ...keys, apiPass }, network).spotSubmitOrder(order.payload);
      ensure(r.code === "00000");
      return receipt(r.data.orderId);
    }
  }
}

export async function cancel(pair: Pair, id: string, assetId: number | undefined, auth: Auth) {
  const symbol = instrument(pair);
  const { apiKey, apiSecret, apiPass } = auth;
  const keys = { apiKey, apiSecret };
  switch (pair.exchange) {
    case "gateio": {
      const r = await new Gate(keys, network).cancelSpotOrder({
        order_id: id,
        currency_pair: symbol,
      });
      ensure(r.id === id && r.status === "cancelled");
      break;
    }
    case "kucoin": {
      const r = await kucoin(auth).cancelHFOrder({ orderId: id, symbol });
      ensure(r.code === "200000" && r.data.orderId === id);
      break;
    }
    case "coinbase": {
      const [r] = (await coinbase(auth).cancelOrders({ order_ids: [id] })).results;
      ensure(r?.success && r.order_id === id);
      break;
    }
    case "hyperliquid": {
      ensure(assetId !== undefined && Number.isSafeInteger(+id));
      const r = await new Hyperliquid({ privateKey: apiSecret }, network).cancelOrders({
        cancels: [{ a: assetId, o: +id }],
      });
      ensure(r.status === "ok" && r.response.data.statuses[0] === "success");
      break;
    }
    case "kraken": {
      const r = await new Kraken(keys, network).cancelOrder({ txid: id });
      ensure(!r.error.length && r.result.count === 1);
      break;
    }
    case "htx": {
      const r = await new Htx(keys, network).cancelOrderById({ orderId: id });
      ensure(r.status === "ok" && String(r.data) === id);
      break;
    }
    case "binance": {
      const r = await binance(auth).cancelOrder({ symbol, orderId: id });
      ensure(String(r.orderId) === id && r.status === "CANCELED");
      break;
    }
    case "bybit": {
      const r = await bybit(auth).cancelOrder({ category: "spot", symbol, orderId: id });
      ensure(r.retCode === 0 && r.result.orderId === id);
      break;
    }
    case "okx": {
      const [r] = await new Okx({ ...keys, apiPass }, network).cancelOrder({
        instId: symbol,
        ordId: id,
      });
      ensure(r?.sCode === "0" && r.ordId === id);
      break;
    }
    case "bitget": {
      const r = await new Bitget({ ...keys, apiPass }, network).spotCancelOrder({
        symbol,
        orderId: id,
      });
      ensure(r.code === "00000" && r.data.orderId === id);
      break;
    }
  }
}
