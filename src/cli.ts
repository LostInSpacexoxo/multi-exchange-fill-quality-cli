#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { Command } from "commander";
import {
  audit,
  cancelOwned,
  exchangeName,
  exchanges,
  fixtureMarket,
  InputError,
  notice,
  numeric,
  PublicMarket,
  parseFills,
  reentryPlan,
  render,
  samples,
  sideName,
} from "./index.js";

const program = new Command()
  .name("multi-exchange-fill-quality-cli")
  .version("0.1.0")
  .description("Audit spot fills and prepare passive orders. Dry-run by default.")
  .addHelpText("after", `\nExchanges: ${exchanges.join(", ")}\n${notice}`);
interface Format {
  csv?: boolean;
  json?: boolean;
  table?: boolean;
}
function output({ csv, json, table }: Format) {
  if ([csv, json, table].filter(Boolean).length > 1)
    throw new InputError("Select one output format");
  return json ? "json" : csv ? "csv" : "table";
}
program
  .command("sample-fills")
  .description("Print sample fills (CSV by default)")
  .option("--json", "JSON array")
  .option("--csv", "CSV rows")
  .action((opts: Format) => console.log(samples(output(opts) === "json" ? "json" : "csv")));

program
  .command("audit")
  .description("Calculate arrival costs and 1m, 5m and 15m markouts")
  .requiredOption("--input <path>", "CSV or JSON trade log")
  .option("--exchanges <names...>", "filter by exchange, comma or space separated")
  .option("--fixture", "synthetic reference data, offline")
  .option("--json", "JSON report")
  .option("--csv", "CSV with section column")
  .option("--table", "text tables (default)")
  .action(async (opts: Format & { input: string; exchanges?: string[]; fixture?: boolean }) => {
    const format = output(opts);
    const ext = extname(opts.input).toLowerCase();
    if (ext !== ".csv" && ext !== ".json") throw new InputError("Input must be .csv or .json");
    const selected = opts.exchanges?.flatMap((list) => list.split(",").map(exchangeName));
    const text = await readFile(opts.input, "utf8").catch(() => {
      throw new InputError("Cannot read input file");
    });
    const fills = parseFills(text, ext === ".csv" ? "csv" : "json").filter(
      (f) => !selected || selected.includes(f.exchange),
    );
    if (!fills.length) throw new InputError("No matching fills");
    if (opts.fixture) console.error("Fixture mode: synthetic market data");
    const report = await audit(fills, opts.fixture ? fixtureMarket : new PublicMarket());
    console.log(render(report, format));
  });
function print(value: unknown) {
  console.log(JSON.stringify(value, null, 2));
}
program
  .command("reentry-plan")
  .description("Prepare one passive post-only spot limit")
  .requiredOption("--symbol <pair>", "e.g. BTC/USDT")
  .requiredOption("--side <side>", "buy or sell")
  .requiredOption("--notional-usd <amount>", "maximum USD notional")
  .option("--exchange <name>", "spot venue", "binance")
  .option("--offset-bps <bps>", "distance outside best bid or ask", "5")
  .option("--fixture", "use synthetic prices and increments")
  .option("--live", "submit with environment credentials")
  .action(async (opts) => {
    if (opts.live) console.error(notice);
    print(
      await reentryPlan({
        exchange: exchangeName(opts.exchange),
        symbol: opts.symbol,
        side: sideName(opts.side),
        notionalUsd: numeric(opts.notionalUsd, "notional"),
        offsetBps: numeric(opts.offsetBps, "offset", false),
        fixture: opts.fixture,
        live: opts.live,
      }),
    );
  });
program
  .command("cancel-owned")
  .description("Preview cancellation of one journaled order")
  .requiredOption("--exchange <name>", "spot venue")
  .requiredOption("--order-id <id>", "exchange order ID from receipt")
  .option("--live", "cancel with original credentials")
  .action(async (opts) => {
    if (opts.live) console.error(notice);
    print(await cancelOwned(exchangeName(opts.exchange), opts.orderId, opts.live));
  });
try {
  await program.parseAsync();
} catch (e) {
  console.error(
    e instanceof InputError
      ? e.message
      : "Request failed. Check market availability, symbol and journal access.",
  );
  process.exitCode = 1;
}
