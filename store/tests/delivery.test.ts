import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { schema } from "@/db/client";
import { addToCart, ensureCart, loadCart } from "@/server/cart/service";
import { getDeliveryChoices } from "@/server/fulfilment/delivery";
import { blockDates, scheduleFor, unblockDates } from "@/server/fulfilment/schedule";
import { saveIntegration } from "@/server/integrations/service";
import { confirmEftPayment, expireOrder, markOrderPaid } from "@/server/orders/lifecycle";
import { declineTrip, quoteTrip } from "@/server/orders/trips";
import { updateSetting } from "@/server/settings/service";
import { COMMERCE_TABLES, firstSlot, makeCake, placeOrder, testAddress } from "./fixtures";
import { actor, resetTables, testDb } from "./helpers";

const db = testDb();
const T = schema;

async function bag(over: Record<string, unknown> = {}) {
  const cake = await makeCake(db, over);
  const id = await ensureCart(db, null);
  await addToCart(db, id, { variantId: cake.variants[0]!.id, quantity: 1 });
  return id;
}
const choices = async (id: string) => getDeliveryChoices(db, (await loadCart(db, id))!, testAddress);

async function maps(metres: number | null) {
  await saveIntegration(db, actor, "google_maps", {
    enabled: true,
    publicConfig: {},
    secrets: { apiKey: "maps_key_123456" },
  });
  const mock = vi.fn(
    async () =>
      new Response(JSON.stringify({ routes: metres === null ? [] : [{ distanceMeters: metres }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
  );
  vi.stubGlobal("fetch", mock);
  return mock;
}

beforeEach(async () => {
  await resetTables(db, COMMERCE_TABLES);
  await updateSetting(db, actor, "store.eft_bank_details", {
    accountHolder: "Test Bakery",
    bank: "Test Bank",
    accountNumber: "62000000000",
    branchCode: "250655",
    accountType: "Cheque",
  });
  await updateSetting(db, actor, "fulfilment.studio", { area: "Studio Park", address: "1 Studio Lane" });
});
afterEach(() => vi.unstubAllGlobals());

describe("delivery options", () => {
  it("prices by road distance, asks Google once, and never tells the customer the distance", async () => {
    const mock = await maps(8_450);
    const id = await bag();
    const { options } = await choices(id);
    expect(options.map((o) => [o.method, o.amountCents])).toEqual([
      ["delivery", 25_500],
      ["pickup", 0],
    ]);
    expect(JSON.stringify(options)).not.toMatch(/8[.,]?45|8[.,]5|tenths|1 Studio Lane/);
    await choices(id);
    expect(mock).toHaveBeenCalledTimes(1);
    const order = await placeOrder(db, id, { quoteId: options[0]!.quoteId });
    expect(order.totalCents).toBe(35_000 + 25_500);
  });

  it("offers a special trip beyond the radius, or when the distance is unknown", async () => {
    await maps(25_060);
    const id = await bag();
    expect((await choices(id)).options[0]).toMatchObject({ method: "special_trip", amountCents: 0 });
    await resetTables(db, ["integration_configs", "distance_cache"]);
    expect((await choices(id)).options[0]).toMatchObject({ method: "special_trip" });
    await maps(null);
    const unknown = await choices(id);
    expect(unknown.options[0]).toMatchObject({ method: "special_trip" });
    expect(unknown.message).toMatch(/could not find that address/);
  });

  it("does not offer collection for delivery-only cakes, and refuses it if asked", async () => {
    const id = await bag();
    const pickup = (await choices(id)).options.find((o) => o.method === "pickup")!;
    await db.update(T.products).set({ deliveryOnly: true });
    expect((await choices(id)).options.map((o) => o.method)).toEqual(["special_trip"]);
    await expect(placeOrder(db, id, { quoteId: pickup.quoteId, address: null })).rejects.toThrow(
      /can only be delivered/,
    );
  });

  it("free delivery over a threshold covers priced delivery only", async () => {
    await maps(5_000);
    await updateSetting(db, actor, "fulfilment.free_delivery", { enabled: true, thresholdCents: 30_000 });
    const id = await bag();
    expect((await choices(id)).options[0]).toMatchObject({ amountCents: 0, listAmountCents: 15_000 });
  });
});

describe("dates", () => {
  it("uses the notice of the slowest item, and refuses blocked days and wrong times", async () => {
    const id = await bag({ title: "Wedding Cake", leadTimeDays: 90 });
    const cart = (await loadCart(db, id))!;
    const s = await scheduleFor(db, "delivery", cart.lines);
    expect(s.leadDays).toBe(90);
    const { fulfilDate, fulfilSlot } = await firstSlot(db, id);
    await expect(placeOrder(db, id, { fulfilSlot: "03:00-04:00" })).rejects.toThrow(/Choose a time/);
    await blockDates(db, actor, fulfilDate, fulfilDate, "Leave");
    await expect(placeOrder(db, id, { fulfilDate, fulfilSlot })).rejects.toThrow(/fully booked/);
    await unblockDates(db, actor, [fulfilDate]);
    expect((await placeOrder(db, id, { fulfilDate, fulfilSlot })).number).toMatch(/-0001$/);
  });

  it("sells the last place of a full day once", async () => {
    const calendar = {
      defaultLeadDays: 5,
      bookAheadDays: 60,
      maxOrdersPerDay: 1,
      closedOnPublicHolidays: true,
    };
    await updateSetting(db, actor, "fulfilment.calendar", calendar);
    const cake = await makeCake(db);
    const ids = await Promise.all([ensureCart(db, null), ensureCart(db, null)]);
    for (const id of ids) await addToCart(db, id, { variantId: cake.variants[0]!.id, quantity: 1 });
    const slot = await firstSlot(db, ids[0]!);
    const results = await Promise.allSettled(ids.map((id) => placeOrder(db, id!, slot)));
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  });
});

describe("special trips", () => {
  async function tripOrder() {
    const id = await bag();
    const trip = (await choices(id)).options.find((o) => o.method === "special_trip")!;
    return placeOrder(db, id, { quoteId: trip.quoteId });
  }
  const row = async (id: string) => (await db.select().from(T.orders).where(eq(T.orders.id, id)))[0]!;
  const quote = (id: string) =>
    db.transaction((tx) => quoteTrip(tx, actor, id, { feeCents: 85_000, message: "" }));

  it("is quoted after the order is paid, then paid on its own without touching the bake", async () => {
    const order = await tripOrder();
    await expect(quote(order.orderId)).rejects.toThrow(/not paid/);
    await db.transaction((tx) =>
      confirmEftPayment(tx, actor, order.orderId, { amountCents: order.totalCents, reference: "" }),
    );
    expect((await row(order.orderId)).tripStatus).toBe("requested");
    const child = await quote(order.orderId);
    await expect(quote(order.orderId)).rejects.toThrow(/already open/);
    expect(await row(child.orderId)).toMatchObject({
      source: "trip",
      totalCents: 85_000,
      parentOrderId: order.orderId,
      status: "pending_payment",
    });
    await db.transaction((tx) => markOrderPaid(tx, child.orderId, { method: "eft", amountCents: 85_000 }));
    expect(await row(order.orderId)).toMatchObject({ tripStatus: "paid", status: "processing" });
    const [customer] = await db.select().from(T.customers);
    expect(customer).toMatchObject({ orderCount: 1 });
  });

  it("can be quoted again when the payment lapses, and declined with a reason", async () => {
    const order = await tripOrder();
    await db.transaction((tx) =>
      markOrderPaid(tx, order.orderId, { method: "eft", amountCents: order.totalCents }),
    );
    const child = await quote(order.orderId);
    const later = new Date(Date.now() + 60 * 86_400_000);
    await db.transaction((tx) => expireOrder(tx, child.orderId, later));
    expect((await row(order.orderId)).tripStatus).toBe("requested");
    await expect(declineTrip(db, actor, order.orderId, "")).rejects.toThrow(/Tell the customer/);
    await declineTrip(db, actor, order.orderId, "Too far for this date. Please collect.");
    expect((await row(order.orderId)).tripStatus).toBe("declined");
  });
});
