import { parse } from "csv-parse/sync";
export const exchanges = [
  "gateio",
  "kucoin",
  "coinbase",
  "hyperliquid",
  "kraken",
  "htx",
  "binance",
  "bybit",
  "okx",
  "bitget",
] as const;
export type Exchange = (typeof exchanges)[number];
export type Side = "buy" | "sell";
export interface Pair {
  exchange: Exchange;
  symbol: string;
}
export interface Fill extends Pair {
  timestamp: string;
  side: Side;
  fillPrice: number;
  qty: number;
  arrivalPrice?: number;
  feeUsd?: number;
  orderType?: string;
}
export class InputError extends Error {}
export function exchangeName(value: unknown): Exchange {
  const match = exchanges.find((e) => e === String(value).trim().toLowerCase());
  if (!match) throw new InputError(`Expected exchange from ${exchanges.join(", ")}`);
  return match;
}
export function normalizeSymbol(value: unknown) {
  const symbol = String(value)
    .trim()
    .toUpperCase()
    .replace(/[-_]/, "/")
    .replace(/^([A-Z0-9]+?)(USDT|USDC|USD)$/, "$1/$2");
  if (!/^[A-Z0-9]{1,20}\/(USD|USDC|USDT)$/.test(symbol))
    throw new InputError("Expected BASE/USD, BASE/USDT or BASE/USDC");
  return symbol;
}
export function sideName(value: unknown): Side {
  const side = String(value).trim().toLowerCase();
  if (side !== "buy" && side !== "sell") throw new InputError("Expected buy or sell");
  return side;
}
export function numeric(value: unknown, field: string, positive = true) {
  if (
    !(
      typeof value === "number" ||
      (typeof value === "string" && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()))
    ) ||
    !Number.isFinite(Number(value)) ||
    (positive && Number(value) <= 0)
  )
    throw new InputError(`Invalid ${field}`);
  return Number(value);
}
function timestamp(value: unknown) {
  const s = String(value).trim();
  const epoch = /^\d{10}(?:\d{3})?$/.test(s);
  if (!epoch && !/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/i.test(s))
    throw new InputError("Expected ISO timestamp with timezone or Unix seconds/milliseconds");
  const date = new Date(epoch ? Number(s) * (s.length === 10 ? 1000 : 1) : Date.parse(s));
  if (
    !Number.isFinite(date.getTime()) ||
    (!epoch && new Date(s.slice(0, 10)).toISOString().slice(0, 10) !== s.slice(0, 10))
  )
    throw new InputError("Invalid timestamp");
  return date.toISOString();
}
function blank(v: unknown) {
  return v == null || v === "";
}
export function validateFill(value: unknown, index: number): Fill {
  try {
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new InputError("Expected object");
    const row = value as Record<string, unknown>;
    if (
      !blank(row.orderType) &&
      (typeof row.orderType !== "string" || /[\p{Cc}]/u.test(row.orderType))
    )
      throw new InputError("Invalid orderType");
    return {
      timestamp: timestamp(row.timestamp),
      exchange: exchangeName(row.exchange),
      symbol: normalizeSymbol(row.symbol),
      side: sideName(row.side),
      fillPrice: numeric(row.fillPrice, "fillPrice"),
      qty: numeric(row.qty, "qty"),
      arrivalPrice: blank(row.arrivalPrice) ? undefined : numeric(row.arrivalPrice, "arrivalPrice"),
      feeUsd: blank(row.feeUsd) ? 0 : numeric(row.feeUsd, "feeUsd", false),
      orderType: blank(row.orderType) ? undefined : String(row.orderType),
    };
  } catch (e) {
    throw new InputError(
      `Fill ${index + 1}: ${e instanceof InputError ? e.message : "invalid value"}`,
    );
  }
}
export function parseFills(text: string, format: "csv" | "json"): Fill[] {
  let rows: unknown;
  try {
    rows =
      format === "json"
        ? JSON.parse(text.replace(/^\uFEFF/, ""))
        : parse(text, {
            bom: true,
            skip_empty_lines: true,
            trim: true,
            columns: (headers: string[]) => {
              if (new Set(headers).size !== headers.length) throw Error();
              return headers;
            },
          });
  } catch {
    throw new InputError("Malformed trade log");
  }
  if (!Array.isArray(rows) || !rows.length)
    throw new InputError("Expected a non-empty list of fills");
  return rows.map(validateFill);
}
export function samples(format: "csv" | "json") {
  const csv =
    "timestamp,exchange,symbol,side,fillPrice,qty,arrivalPrice,feeUsd,orderType\n2025-01-02T12:00:15Z,binance,BTC/USDT,buy,50010,0.002,50000,0.05,limit\n2025-01-02T12:30:00Z,coinbase,BTC/USD,sell,49995,0.001,,0.03,market";
  return format === "csv" ? csv : JSON.stringify(parseFills(csv, "csv"), null, 2);
}
