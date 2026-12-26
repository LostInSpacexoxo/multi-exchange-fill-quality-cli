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
import { type Candle, type MarketData, type Quote, validQuote } from "./audit.js";
import { InputError, normalizeSymbol, type Pair } from "./input.js";

export const network = { timeout: 10000, maxRedirects: 0 };
export function instrument(pair: Pair) {
  const s = normalizeSymbol(pair.symbol);
  switch (pair.exchange) {
    case "gateio":
      return s.replace("/", "_");
    case "okx":
    case "kucoin":
    case "coinbase":
      return s.replace("/", "-");
    case "htx":
      return s.replace("/", "").toLowerCase();
    case "kraken":
      return s.replace(/^BTC\//, "XBT/").replace("/", "");
    case "hyperliquid":
      return s;
    default:
      return s.replace("/", "");
  }
}
function book(bid: unknown, ask: unknown) {
  const quote = { bid: Number(bid), ask: Number(ask) };
  if (!validQuote(quote)) throw new Error("Invalid BBO");
  return quote;
}
function bar(time: unknown, open: unknown, close: unknown): Candle {
  return { time: Number(time), open: Number(open), close: Number(close) };
}
function ohlc(row: readonly unknown[]) {
  return bar(row[0], row[1], row[4]);
}
function unit(decimals: unknown) {
  const n = Number(decimals);
  if (decimals == null || !Number.isInteger(n) || n < 0 || n > 18) throw Error("Missing precision");
  return (10 ** -n).toFixed(n);
}
export interface Increments {
  tick: string;
  step: string;
  assetId?: number;
}
export class PublicMarket implements MarketData {
  private readonly gate = new Gate({}, network);
  private readonly kucoin = new Kucoin({}, network);
  private readonly coinbase = new Coinbase({}, network);
  private readonly hyper = new Hyperliquid({}, network);
  private readonly kraken = new Kraken({}, network);
  private readonly htx = new Htx({}, network);
  private readonly binance = new Binance({ disableTimeSync: true }, network);
  private readonly bybit = new Bybit({ throwExceptions: true }, network);
  private readonly okx = new Okx({}, network);
  private readonly bitget = new Bitget({}, network);

  async quote(pair: Pair): Promise<Quote> {
    const symbol = instrument(pair);
    switch (pair.exchange) {
      case "gateio": {
        const [t] = await this.gate.getSpotTicker({ currency_pair: symbol });
        return book(t?.highest_bid, t?.lowest_ask);
      }
      case "kucoin": {
        const { data } = await this.kucoin.getTicker({ symbol });
        return book(data.bestBid, data.bestAsk);
      }
      case "coinbase": {
        const { pricebook } = await this.coinbase.getPublicProductBook({
          product_id: symbol,
          limit: 1,
        });
        return book(pricebook.bids[0]?.price, pricebook.asks[0]?.price);
      }
      case "hyperliquid": {
        const { levels } = await this.hyper.getOrderBook({ coin: symbol });
        return book(levels[0][0]?.px, levels[1][0]?.px);
      }
      case "kraken": {
        const [t] = Object.values((await this.kraken.getTicker({ pair: symbol })).result);
        return book(t?.b[0], t?.a[0]);
      }
      case "htx": {
        const { tick } = await this.htx.getTicker({ symbol });
        return book(tick.bid[0], tick.ask[0]);
      }
      case "binance": {
        const ticker = await this.binance.getSymbolOrderBookTicker({ symbol });
        const t = Array.isArray(ticker) ? ticker.find((r) => r.symbol === symbol) : ticker;
        return book(t?.bidPrice, t?.askPrice);
      }
      case "bybit": {
        const [t] = (await this.bybit.getTickers({ category: "spot", symbol })).result.list;
        return book(t?.bid1Price, t?.ask1Price);
      }
      case "okx": {
        const [t] = await this.okx.getTicker({ instId: symbol });
        return book(t?.bidPx, t?.askPx);
      }
      case "bitget": {
        const [t] = (await this.bitget.getSpotTicker({ symbol })).data;
        return book(t?.bidPr, t?.askPr);
      }
    }
  }

  async candles(pair: Pair, start: number, end: number): Promise<Candle[]> {
    const symbol = instrument(pair);
    const from = Math.floor(start / 1000),
      to = Math.floor(end / 1000);
    switch (pair.exchange) {
      case "gateio":
        return (
          await this.gate.getSpotCandles({ currency_pair: symbol, from, to, interval: "1m" })
        ).map((r) => bar(+r[0] * 1000, r[5], r[2]));
      case "kucoin":
        return (
          await this.kucoin.getKlines({ symbol, startAt: from, endAt: to, type: "1min" })
        ).data.map((r) => bar(+r[0] * 1000, r[1], r[2]));
      case "coinbase":
        return (
          await this.coinbase.getPublicProductCandles({
            product_id: symbol,
            granularity: "ONE_MINUTE",
            start: String(from),
            end: String(to),
          })
        ).candles.map((r) => bar(+r.start * 1000, r.open, r.close));
      case "hyperliquid":
        return (
          await this.hyper.getCandles({
            coin: symbol,
            interval: "1m",
            startTime: start,
            endTime: end,
          })
        ).map((r) => bar(r.t, r.o, r.c));
      case "kraken": {
        const { result } = await this.kraken.getCandles({
          pair: symbol,
          interval: 1,
          since: from - 1,
        });
        const rows = Object.values(result).find((r) => Array.isArray(r));
        return rows?.map((r) => bar(+r[0] * 1000, r[1], r[4])) ?? [];
      }
      case "htx":
        return (await this.htx.getKlines({ symbol, period: "1min", size: 2000 })).data.map((r) =>
          bar(r.id * 1000, r.open, r.close),
        );
      case "binance":
        return (
          await this.binance.getKlines({ symbol, interval: "1m", startTime: start, endTime: end })
        ).map(ohlc);
      case "bybit":
        return (
          await this.bybit.getKline({ category: "spot", symbol, interval: "1", start, end })
        ).result.list.map(ohlc);
      case "okx":
        return (
          await this.okx.getHistoricCandles({
            instId: symbol,
            bar: "1m",
            after: String(end),
            limit: "20",
          })
        ).map(ohlc);
      case "bitget":
        return (
          await this.bitget.getSpotHistoricCandles({
            symbol,
            granularity: "1min",
            endTime: String(end),
            limit: "20",
          })
        ).data.map(ohlc);
    }
  }

  async increments(pair: Pair): Promise<Increments> {
    const symbol = instrument(pair);
    switch (pair.exchange) {
      case "gateio": {
        const s = await this.gate.getSpotCurrencyPair({ currency_pair: symbol });
        return { tick: unit(s.precision), step: unit(s.amount_precision) };
      }
      case "kucoin": {
        const { data } = await this.kucoin.getSymbol({ symbol });
        return { tick: data.priceIncrement, step: data.baseIncrement };
      }
      case "coinbase": {
        const s = await this.coinbase.getPublicProduct({ product_id: symbol });
        return { tick: s.price_increment || s.quote_increment, step: s.base_increment };
      }
      case "hyperliquid": {
        const asset = await this.hyper.resolveAsset(symbol);
        if (asset.kind === "spot" && asset.szDecimals !== undefined)
          return {
            assetId: asset.assetId,
            tick: unit(8 - asset.szDecimals),
            step: unit(asset.szDecimals),
          };
        break;
      }
      case "kraken": {
        const [s] = Object.values((await this.kraken.getAssetPairs({ pair: symbol })).result);
        if (s) return { tick: s.tick_size || unit(s.pair_decimals), step: unit(s.lot_decimals) };
        break;
      }
      case "htx": {
        const s = (await this.htx.getMarketSymbolsSettings()).data.find((s) => s.symbol === symbol);
        if (s) return { tick: unit(s.pp), step: unit(s.ap) };
        break;
      }
      case "binance": {
        const s = (await this.binance.getExchangeInfo({ symbol })).symbols.find(
          (s) => s.symbol === symbol,
        );
        const price = s?.filters.find((f) => f.filterType === "PRICE_FILTER");
        const lot = s?.filters.find((f) => f.filterType === "LOT_SIZE");
        if (price && lot) return { tick: String(price.tickSize), step: String(lot.stepSize) };
        break;
      }
      case "bybit": {
        const [s] = (await this.bybit.getInstrumentsInfo({ category: "spot", symbol })).result.list;
        if (s) return { tick: s.priceFilter.tickSize, step: s.lotSizeFilter.basePrecision };
        break;
      }
      case "okx": {
        const [s] = await this.okx.getInstruments({ instType: "SPOT", instId: symbol });
        if (s) return { tick: s.tickSz, step: s.lotSz };
        break;
      }
      case "bitget": {
        const [s] = (await this.bitget.getSpotSymbolInfo({ symbol })).data;
        if (s) return { tick: unit(s.pricePrecision), step: unit(s.quantityPrecision) };
        break;
      }
    }
    throw new InputError("No matching spot instrument");
  }
}
