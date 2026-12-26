import { createHmac, randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rmdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { Decimal } from "decimal.js";
import { exchangeName, InputError, normalizeSymbol, type Pair } from "./input.js";
import { cancel, credentials, type OrderTemplate, submit } from "./orders.js";

export const caps = Object.freeze({ orderUsd: 100, sessionUsd: 250, dayUsd: 500, openOrders: 3 });
interface Entry extends Pair {
  time: number;
  cents: number;
  assetId?: number;
  status: "pending" | "open" | "closed";
  id?: string;
  proof?: string;
}
function validate(entry: Entry) {
  if (
    entry.exchange !== exchangeName(entry.exchange) ||
    entry.symbol !== normalizeSymbol(entry.symbol) ||
    !Number.isSafeInteger(entry.time) ||
    entry.time < 0 ||
    entry.time > Date.now() ||
    !Number.isSafeInteger(entry.cents) ||
    entry.cents <= 0 ||
    entry.cents > caps.orderUsd * 100 ||
    (entry.exchange === "hyperliquid" &&
      (!Number.isSafeInteger(entry.assetId) || Number(entry.assetId) < 10000)) ||
    !(
      entry.status === "pending" ||
      ((entry.status === "open" || entry.status === "closed") && entry.id && entry.proof)
    )
  )
    throw new InputError("Invalid journal entry");
}
// Bind a receipt to both the instrument and the credentials used for submission.
type Auth = ReturnType<typeof credentials>;
function proof(e: Entry, auth: Auth) {
  return createHmac("sha256", auth.apiSecret)
    .update(
      JSON.stringify([
        "fill-quality-v1",
        auth.apiKey,
        auth.account,
        e.exchange,
        e.symbol,
        e.assetId,
        e.time,
        e.cents,
        e.id,
        e.status,
      ]),
    )
    .digest("hex");
}
function paths() {
  const dir = join(homedir(), ".multi-exchange-fill-quality-cli");
  return { dir, file: join(dir, "orders.json"), lock: join(dir, "lock") };
}
async function load(file: string): Promise<Entry[]> {
  let data: string;
  try {
    data = await readFile(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new InputError("Cannot read journal");
  }
  try {
    const rows = JSON.parse(data);
    if (!Array.isArray(rows)) throw Error();
    rows.forEach(validate);
    return rows;
  } catch {
    throw new InputError("Invalid journal or clock rollback. Reconcile before trading.");
  }
}
type Save = () => Promise<void>;
async function locked<T>(fn: (entries: Entry[], save: Save) => Promise<T>) {
  const { dir, file, lock } = paths();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  try {
    await mkdir(lock);
  } catch {
    throw new InputError("Journal locked. Check for another running action.");
  }
  try {
    const entries = await load(file);
    async function save() {
      const tmp = join(dir, randomUUID());
      const handle = await open(tmp, "wx", 0o600);
      try {
        await handle.writeFile(JSON.stringify(entries));
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(tmp, file);
      const directory = await open(dir, "r");
      try {
        await directory.sync();
      } finally {
        await directory.close();
      }
    }
    return await fn(entries, save);
  } finally {
    await rmdir(lock);
  }
}
export function checkCaps(entries: Entry[], cents: number, time: number) {
  const since = (start: number) =>
    entries.reduce((total, e) => total + (e.time >= start ? e.cents : 0), cents);
  if (cents > caps.orderUsd * 100 || !Number.isSafeInteger(cents) || cents <= 0)
    throw new InputError("Order cap exceeded");
  if (since(time - 3600000) > caps.sessionUsd * 100)
    throw new InputError("Rolling session cap exceeded");
  if (since(time - (time % 86400000)) > caps.dayUsd * 100)
    throw new InputError("UTC day cap exceeded");
  if (entries.filter((e) => e.status !== "closed").length >= caps.openOrders)
    throw new InputError("Open order cap exceeded");
}
export async function place(
  pair: Pair,
  usd: number,
  assetId: number | undefined,
  order: OrderTemplate,
  auth: Auth,
) {
  return locked(async (entries, save) => {
    const time = Date.now();
    const cents = new Decimal(usd).times(100).ceil().toNumber();
    checkCaps(entries, cents, time);
    const entry: Entry = { ...pair, time, cents, assetId, status: "pending" };
    entries.push(entry);
    await save();
    try {
      const { id, closed } = await submit(order, auth);
      entry.id = id;
      entry.status = closed ? "closed" : "open";
      entry.proof = proof(entry, auth);
      await save();
      return { id, status: entry.status };
    } catch {
      throw new InputError(
        "Order unconfirmed. Capacity reserved. Reconcile with venue before retrying.",
      );
    }
  });
}
export async function cancelOwned(exchange: Pair["exchange"], orderId: string, live = false) {
  const venue = exchangeName(exchange);
  async function run(entries: Entry[], save?: Save) {
    const matches = entries.filter(
      (e) => e.status === "open" && e.exchange === venue && e.id === orderId,
    );
    const e = matches[0];
    if (!e || matches.length !== 1) throw new InputError("No unique owned open order");
    if (save) {
      const auth = credentials(venue);
      if (proof(e, auth) !== e.proof) throw new InputError("Ownership check failed");
      try {
        await cancel(e, orderId, e.assetId, auth);
      } catch {
        throw new InputError("Cancellation unconfirmed. Order remains open in journal.");
      }
      e.status = "closed";
      e.proof = proof(e, auth);
      await save();
    }
    return {
      exchange: venue,
      symbol: e.symbol,
      orderId,
      action: save ? "cancel-acknowledged" : "would-cancel",
    };
  }
  return live === true ? locked(run) : run(await load(paths().file));
}
