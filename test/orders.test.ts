import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import nock from "nock";
import { cancelOwned, type Exchange, exchanges, reentryPlan } from "../src/index.js";
import { checkCaps } from "../src/journal.js";
import { credentials, submit, template } from "../src/orders.js";

assert.ok(nock.isActive(), "HTTP mocking must be enabled");
nock.disableNetConnect();
let home: string;
const original = process.env.HOME;
const random = () => randomBytes(32).toString("base64");
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "fill-test-"));
  process.env.HOME = home;
});
afterEach(async () => {
  nock.cleanAll();
  process.env.HOME = original;
  await rm(home, { recursive: true, force: true });
});
function setup(exchange: Exchange) {
  const prefix = exchange.toUpperCase();
  process.env[`${prefix}_API_KEY`] = randomBytes(16).toString("hex");
  process.env[`${prefix}_API_SECRET`] =
    exchange === "coinbase"
      ? String(
          generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({
            format: "pem",
            type: "sec1",
          }),
        )
      : random();
  process.env[`${prefix}_API_PASSPHRASE`] = random();
  process.env.HTX_ACCOUNT_ID = String(Date.now());
  process.env.HYPERLIQUID_PRIVATE_KEY = `0x${randomBytes(32).toString("hex")}`;
  return credentials(exchange);
}
const config = {
  symbol: "BTC/USDT",
  exchange: "binance",
  side: "buy",
  notionalUsd: 100,
} as const;
const replies: Record<Exchange, object> = {
  gateio: { id: "42", status: "open" },
  kucoin: { code: "200000", data: { orderId: "42" } },
  coinbase: { success: true, success_response: { order_id: "42" } },
  hyperliquid: {
    status: "ok",
    response: { type: "order", data: { statuses: [{ resting: { oid: 42 } }] } },
  },
  kraken: { error: [], result: { txid: ["42"] } },
  htx: { status: "ok", data: "42" },
  binance: { orderId: 42, status: "NEW" },
  bybit: { retCode: 0, result: { orderId: "42" } },
  okx: { code: "0", msg: "", data: [{ sCode: "0", ordId: "42" }] },
  bitget: { code: "00000", msg: "success", data: { orderId: "42" } },
};
const host = /https:\/\/.+/;
for (const exchange of exchanges)
  test(`signed ${exchange} post-only and SDK attribution`, async () => {
    const auth = setup(exchange);
    const pair = { exchange, symbol: exchange === "hyperliquid" ? "UBTC/USDC" : config.symbol };
    const order = template(
      pair,
      "buy",
      "50000",
      "0.001",
      exchange === "hyperliquid" ? 10004 : undefined,
      auth.account,
    );
    const scope = nock(host);
    let referral = false;
    if (exchange === "hyperliquid") {
      scope.post("/info", (b) => b.type === "userRole").reply(200, { role: "user" });
      scope.post("/info", (b) => b.type === "maxBuilderFee").reply(200, 100);
      scope
        .post("/exchange", (b) => b.action.type === "setReferrer")
        .reply(200, async (req: Request) => {
          const b = await req.json();
          referral =
            typeof b === "object" && "action" in b && b.action.code === "SIEBLY" && !!b.signature;
          return { status: "ok", response: { type: "default" } };
        });
    }
    let signed = false,
      attributed = false,
      passive = false;
    scope.post(/.*/).reply(async (req: Request) => {
      const params = new URL(req.url).searchParams;
      const raw = await req.text();
      const b = raw.startsWith("{")
        ? JSON.parse(raw)
        : Object.fromEntries(new URLSearchParams(raw));
      const header = (name: string) => req.headers.get(name);
      switch (exchange) {
        case "gateio":
          signed = !!header("sign");
          attributed = header("x-gate-channel-id") === "gateapinode";
          passive = b.time_in_force === "poc";
          break;
        case "kucoin":
          signed = !!header("kc-api-sign");
          attributed = header("kc-api-partner") === "NODESDK" && !!header("kc-api-partner-sign");
          passive = b.postOnly === true;
          break;
        case "coinbase":
          signed = String(header("authorization")).startsWith("Bearer ");
          attributed =
            String(b.client_order_id).startsWith("cbnode") &&
            String(header("user-agent")).startsWith("cbnode/");
          passive = b.order_configuration.limit_limit_gtc.post_only === true;
          break;
        case "hyperliquid":
          signed = !!b.signature;
          attributed =
            b.action.builder?.b === "0x72f1ad41b790228c4bc4c08eb1e007bf6e4448c2" &&
            b.action.builder.f === 100;
          passive = b.action.orders[0].t.limit.tif === "Alo";
          break;
        case "kraken":
          signed = !!header("api-sign");
          attributed = b.broker === "AA56 N84G TOOP ELJQ";
          passive = b.oflags === "post";
          break;
        case "htx":
          signed = params.has("Signature");
          attributed = b.channel_code === "AA8568bd0c";
          passive = b.type === "buy-limit-maker";
          break;
        case "binance":
          signed = !!(params.get("signature") || b.signature);
          attributed = String(params.get("newClientOrderId") ?? b.newClientOrderId).startsWith(
            "x-C5MUFJUJ",
          );
          passive = (params.get("type") ?? b.type) === "LIMIT_MAKER";
          break;
        case "bybit":
          signed = !!header("x-bapi-sign");
          attributed = header("x-referer") === "bybitapinode";
          passive = b.timeInForce === "PostOnly";
          break;
        case "okx":
          signed = !!header("ok-access-sign");
          attributed = b.tag === "159881cb7207BCDE";
          passive = b.ordType === "post_only";
          break;
        case "bitget":
          signed = !!header("access-sign");
          attributed = header("x-channel-api-code") === "hbnni";
          passive = b.force === "post_only";
          break;
      }
      return [200, replies[exchange]];
    });
    const ack = await submit(order, auth).catch(() => null);
    assert.ok(signed, "signature");
    assert.ok(attributed, "attribution");
    assert.ok(passive, "post-only");
    assert.equal(ack?.id, "42");
    if (exchange === "hyperliquid") assert.ok(referral);
    scope.done();
  });
function quote() {
  nock(host)
    .get(/bookTicker/)
    .reply(200, { bidPrice: "50000", askPrice: "50002" });
  nock(host)
    .get(/exchangeInfo/)
    .reply(200, {
      symbols: [
        {
          symbol: "BTCUSDT",
          filters: [
            { filterType: "PRICE_FILTER", tickSize: "0.01" },
            { filterType: "LOT_SIZE", stepSize: "0.00001" },
          ],
        },
      ],
    });
}
test("dry plans, decimal rounding, explicit opt-in and limits", async () => {
  for (const exchange of exchanges) {
    for (const side of ["buy", "sell"] as const) {
      const p = await reentryPlan({ ...config, exchange, side, fixture: true });
      assert.equal(p.live, false);
      assert.ok(+p.notionalUsd <= 100);
      assert.ok(side === "buy" ? +p.price < 50000 : +p.price > 50002);
    }
  }
  await assert.rejects(reentryPlan({ ...config, fixture: true, live: true }), /Fixture/);
  await assert.rejects(reentryPlan({ ...config, fixture: true, notionalUsd: 101 }), /cap/);
  delete process.env.BINANCE_API_KEY;
  await assert.rejects(reentryPlan({ ...config, live: true }), /Missing/);
  const time = Date.UTC(2025, 0, 1, 12);
  const entry = { ...config, cents: 10000, time, status: "closed" } as const;
  assert.throws(() => checkCaps([entry, entry], 5001, time), /session/);
  assert.throws(() => checkCaps(Array(5).fill({ ...entry, time: time - 7200000 }), 1, time), /day/);
  assert.throws(
    () => checkCaps(Array(3).fill({ ...entry, cents: 1, status: "pending" }), 1, time),
    /open/i,
  );
  checkCaps(Array(5).fill({ ...entry, time: time - 86400000 }), 10000, time);
});
test("receipt-bound cancellation rejects other credentials, tampering and replay", async () => {
  const auth = setup("binance");
  quote();
  nock(host).post(/order/).reply(200, replies.binance);
  await reentryPlan({ ...config, live: true });
  const file = join(home, ".multi-exchange-fill-quality-cli", "orders.json");
  const raw = await readFile(file, "utf8");
  assert.ok(!raw.includes(auth.apiSecret) && !raw.includes(auth.apiKey));
  assert.equal((await cancelOwned("binance", "42")).action, "would-cancel");
  await assert.rejects(cancelOwned("binance", "43", true), /owned/);
  process.env.BINANCE_API_KEY = random();
  await assert.rejects(cancelOwned("binance", "42", true), /Ownership/);
  process.env.BINANCE_API_KEY = auth.apiKey;
  await writeFile(file, raw.replace('"42"', '"43"'));
  await assert.rejects(cancelOwned("binance", "43", true), /Ownership/);
  await writeFile(file, raw);
  nock(host).delete(/order/).reply(200, { orderId: 42, status: "CANCELED" });
  await cancelOwned("binance", "42", true);
  await assert.rejects(cancelOwned("binance", "42", true), /owned/);
});
test("ambiguous submissions reserve capacity and redact failures", async () => {
  const auth = setup("binance");
  quote();
  nock(host).post(/order/).reply(502, { message: auth.apiSecret });
  await assert.rejects(
    reentryPlan({ ...config, live: true }),
    /Order unconfirmed\. Capacity reserved\. Reconcile with venue before retrying\.$/,
  );
  const file = join(home, ".multi-exchange-fill-quality-cli", "orders.json");
  assert.equal(JSON.parse(await readFile(file, "utf8"))[0].status, "pending");
  await writeFile(file, "broken");
  await assert.rejects(cancelOwned("binance", "42", true), /Invalid journal/);
});
test("an in-flight reservation blocks concurrent submissions and a bad cancel acknowledgement keeps ownership", async () => {
  setup("binance");
  quote();
  quote();
  let unblock: () => void = () => {};
  const wait = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  let entered: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    entered = resolve;
  });
  nock(host)
    .post(/order/)
    .reply(200, async () => {
      entered();
      await wait;
      return replies.binance;
    });
  const first = reentryPlan({ ...config, live: true });
  try {
    await Promise.race([ready, first]);
    await assert.rejects(reentryPlan({ ...config, live: true }), /locked/);
  } finally {
    unblock();
  }
  assert.equal((await first).receipt?.id, "42");
  nock(host).delete(/order/).reply(200, { orderId: 43, status: "CANCELED" });
  await assert.rejects(cancelOwned("binance", "42", true), /unconfirmed/);
  assert.equal((await cancelOwned("binance", "42")).action, "would-cancel");
});
