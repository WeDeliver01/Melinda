import { z } from "zod";
import { parseSlots, SLOT } from "@/server/fulfilment/calendar";
import { contrastRatio, HEX } from "@/ui/contrast";

/**
 * Every business rule and store setting, in one place. Each entry has a Zod schema, a default and
 * an explanation shown in the admin. Adding a rule means adding it here; the admin form, the
 * validation and the default all follow from this definition.
 */

const cents = z.number().int().min(0);
const hex = z
  .string()
  .regex(HEX, "Use a hex colour such as #B8975A")
  .transform((v) => v.toLowerCase());
const province = z.enum([
  "Eastern Cape",
  "Free State",
  "Gauteng",
  "KwaZulu-Natal",
  "Limpopo",
  "Mpumalanga",
  "North West",
  "Northern Cape",
  "Western Cape",
]);
export const PROVINCES = province.options;

const daySlots = z
  .string()
  .max(200)
  .refine((v) => parseSlots(v).every((s) => SLOT.test(s) && s.slice(0, 5) < s.slice(6)), {
    message: "Write times like 09:00-11:00, with a comma between them",
  });
const weekSlots = z.object({
  mon: daySlots,
  tue: daySlots,
  wed: daySlots,
  thu: daySlots,
  fri: daySlots,
  sat: daySlots,
  sun: daySlots,
});

export const settingDefinitions = {
  "store.profile": {
    group: "Store",
    label: "Store profile",
    description: "Name and contact details shown on the site and in emails.",
    schema: z.object({
      name: z.string().min(1).max(80),
      tagline: z.string().max(140),
      supportEmail: z.union([z.email(), z.literal("")]),
      supportPhone: z.string().max(30),
      whatsappNumber: z.string().max(30),
      instagram: z.union([z.url(), z.literal("")]),
      facebook: z.union([z.url(), z.literal("")]),
    }),
    default: {
      name: "Melinda's Kitchen",
      tagline: "",
      supportEmail: "",
      supportPhone: "",
      whatsappNumber: "",
      instagram: "",
      facebook: "",
    },
  },
  "store.eft_bank_details": {
    group: "Payments",
    label: "EFT bank details",
    description: "Shown to customers who choose manual EFT, with their order number as the reference.",
    /** Changing where customers send money asks for the password again. */
    sensitive: true,
    schema: z.object({
      accountHolder: z.string().max(120),
      bank: z.string().max(80),
      accountNumber: z.string().max(30),
      branchCode: z.string().max(12),
      accountType: z.string().max(40),
    }),
    default: { accountHolder: "", bank: "", accountNumber: "", branchCode: "", accountType: "" },
  },
  "orders.payment_window": {
    group: "Orders",
    label: "Unpaid order windows",
    description:
      "How long an unpaid order is kept before it is cancelled. Card payments are usually confirmed within minutes; EFT takes longer to clear.",
    schema: z.object({
      cardMinutes: z
        .number()
        .int()
        .min(5)
        .max(24 * 60),
      eftHours: z
        .number()
        .int()
        .min(1)
        .max(14 * 24),
    }),
    default: { cardMinutes: 30, eftHours: 48 },
  },
  "orders.numbering": {
    group: "Orders",
    label: "Order numbers",
    description: "Prefix for order numbers, for example ORD-261203-0001.",
    schema: z.object({ prefix: z.string().regex(/^[A-Z]{2,6}$/, "2 to 6 capital letters") }),
    default: { prefix: "ORD" },
  },
  "orders.limits": {
    group: "Orders",
    label: "Order limits",
    description: "Minimum order value (0 for none) and the most of one item a single order may contain.",
    schema: z.object({ minimumOrderCents: cents, maxQuantityPerLine: z.number().int().min(1).max(10_000) }),
    default: { minimumOrderCents: 0, maxQuantityPerLine: 500 },
  },
  "inventory.defaults": {
    group: "Inventory",
    label: "Stock alerts",
    description: "Default low-stock threshold for new variants. Each variant can override it.",
    schema: z.object({ lowStockThreshold: z.number().int().min(0).max(10_000) }),
    default: { lowStockThreshold: 5 },
  },
  "fulfilment.studio": {
    group: "Delivery",
    label: "Studio address",
    description:
      "The area is shown on the website. The full address is never shown there: it is used to work out delivery distances, and sent to customers in the confirmation email of a collection order.",
    schema: z.object({ area: z.string().max(120), address: z.string().max(240) }),
    default: { area: "", address: "" },
  },
  "fulfilment.calendar": {
    group: "Delivery",
    label: "Dates",
    description:
      "How much notice you need and how far ahead customers can book. A product can ask for more or less notice than this. Block days off on the Calendar page.",
    schema: z.object({
      defaultLeadDays: z.number().int().min(0).max(365),
      bookAheadDays: z.number().int().min(1).max(730),
      closedOnPublicHolidays: z.boolean(),
      maxOrdersPerDay: z.number().int().min(0).max(1_000),
    }),
    default: { defaultLeadDays: 5, bookAheadDays: 270, closedOnPublicHolidays: true, maxOrdersPerDay: 0 },
  },
  "fulfilment.delivery_slots": {
    group: "Delivery",
    label: "Delivery times",
    description:
      "Times a customer can choose for delivery on each day, for example 09:00-11:00, 14:00-16:00. Leave a day blank when you do not deliver.",
    schema: weekSlots,
    default: {
      mon: "",
      tue: "12:00-16:00",
      wed: "09:00-11:00, 14:00-16:00",
      thu: "09:00-11:00, 14:00-16:00",
      fri: "09:00-11:00, 14:00-16:00",
      sat: "09:00-10:00, 10:00-12:00",
      sun: "",
    },
  },
  "fulfilment.collection": {
    group: "Delivery",
    label: "Collection",
    description: "Offer free collection from your studio.",
    schema: z.object({ enabled: z.boolean(), instructions: z.string().max(500) }),
    default: { enabled: true, instructions: "" },
  },
  "fulfilment.collection_slots": {
    group: "Delivery",
    label: "Collection times",
    description:
      "Times a customer can choose for collection on each day. Leave a day blank when customers cannot collect.",
    schema: weekSlots,
    default: {
      mon: "",
      tue: "12:00-16:00",
      wed: "09:00-11:00, 14:00-16:00",
      thu: "09:00-11:00, 14:00-16:00",
      fri: "09:00-11:00, 14:00-16:00",
      sat: "09:00-10:00",
      sun: "",
    },
  },
  "fulfilment.delivery": {
    group: "Delivery",
    label: "Delivery prices",
    description:
      "Delivery is charged per kilometre by road, one way from your studio, to the nearest rand. Customers see the fee and the delivery area, never the rate. With special trips on, an address outside the area can still order: they pay for the order and you quote the trip from the order page. Needs Google Maps in Integrations and your studio address; without them every delivery is a special trip.",
    schema: z.object({
      enabled: z.boolean(),
      ratePerKmCents: cents.max(100_000),
      maxKm: z.number().min(1).max(1_000),
      minimumCents: cents.max(1_000_000),
      specialTrips: z.boolean(),
      tripPaymentDays: z.number().int().min(1).max(30),
    }),
    default: {
      enabled: true,
      ratePerKmCents: 3_000,
      maxKm: 25,
      minimumCents: 0,
      specialTrips: true,
      tripPaymentDays: 3,
    },
  },
  "fulfilment.free_delivery": {
    group: "Delivery",
    label: "Free delivery",
    description:
      "Free delivery inside your delivery area when the order, after discounts, reaches this amount. Special trips are always charged.",
    schema: z.object({ enabled: z.boolean(), thresholdCents: cents }),
    default: { enabled: false, thresholdCents: 500_000 },
  },
  "recovery.abandoned_cart": {
    group: "Marketing",
    label: "Abandoned cart reminders",
    description:
      "Reminders sent to customers who entered contact details but did not pay. WhatsApp is only sent to customers who opted in.",
    schema: z.object({
      enabled: z.boolean(),
      emailDelaysMinutes: z
        .array(
          z
            .number()
            .int()
            .min(15)
            .max(7 * 24 * 60),
        )
        .max(3),
      whatsappEnabled: z.boolean(),
      whatsappDelayMinutes: z
        .number()
        .int()
        .min(15)
        .max(7 * 24 * 60),
    }),
    default: {
      enabled: true,
      emailDelaysMinutes: [60, 1_440],
      whatsappEnabled: true,
      whatsappDelayMinutes: 60,
    },
  },
  "quotes.terms": {
    group: "Orders",
    label: "Enquiries and quotes",
    description:
      "Wedding cakes and bespoke orders start as an enquiry. When you send a quote, the customer gets a link to pay it.",
    schema: z.object({
      validityDays: z.number().int().min(1).max(60),
      responseDays: z.number().int().min(1).max(30),
    }),
    default: { validityDays: 14, responseDays: 2 },
  },
  "reviews.moderation": {
    group: "Marketing",
    label: "Review moderation",
    description:
      "Reviews come only from customers who bought the item. Approve them in Reviews before they show, or publish verified reviews straight away.",
    schema: z.object({ autoApprove: z.boolean(), minRatingToAutoApprove: z.number().int().min(1).max(5) }),
    default: { autoApprove: false, minRatingToAutoApprove: 4 },
  },
  "reviews.request": {
    group: "Marketing",
    label: "Review requests",
    description: "Days after delivery to email the customer asking for a review.",
    schema: z.object({ enabled: z.boolean(), delayDays: z.number().int().min(1).max(60) }),
    default: { enabled: true, delayDays: 7 },
  },
  "tax.vat": {
    group: "Tax",
    label: "VAT",
    description:
      "Switch on once VAT registered. Prices are VAT-inclusive; invoices then show the VAT amount.",
    schema: z.object({
      enabled: z.boolean(),
      ratePercent: z.number().min(0).max(100),
      vatNumber: z.string().max(20),
    }),
    default: { enabled: false, ratePercent: 15, vatNumber: "" },
  },
  "logs.retention": {
    group: "System",
    label: "Log retention",
    description: "How long logs are kept before the nightly clean-up removes them.",
    schema: z.object({
      auditDays: z.number().int().min(365).max(3_650),
      apiCallDays: z.number().int().min(7).max(730),
      webhookDays: z.number().int().min(30).max(730),
      notificationDays: z.number().int().min(30).max(730),
      completedJobDays: z.number().int().min(1).max(365),
    }),
    default: {
      auditDays: 730,
      apiCallDays: 90,
      webhookDays: 180,
      notificationDays: 180,
      completedJobDays: 14,
    },
  },
  "design.theme": {
    group: "Design",
    label: "Brand colours and shape",
    description:
      "The storefront's accent colours, text colour, corner style and button shape. Colours are checked for readability before they are saved.",
    schema: z
      .object({
        gold: hex,
        goldDeep: hex,
        ink: hex,
        corners: z.enum(["sharp", "soft", "round"]),
        buttons: z.enum(["pill", "rounded", "square"]),
        headingFont: z.enum(["serif", "sans"]),
      })
      .superRefine((v, ctx) => {
        const check = (path: string, ratio: number, min: number, what: string) => {
          if (ratio < min)
            ctx.addIssue({
              code: "custom",
              path: [path],
              message: `${what} is ${ratio}:1. It needs at least ${min}:1 to be readable.`,
            });
        };
        check("ink", contrastRatio(v.ink, "#ffffff"), 7, "Text on white");
        check("goldDeep", contrastRatio(v.goldDeep, "#ffffff"), 4.5, "Accent text on white");
        check("gold", contrastRatio(v.gold, v.ink), 4.5, "Accent on the text colour");
      }),
    default: {
      gold: "#b8975a",
      goldDeep: "#8c6d32",
      ink: "#111111",
      corners: "soft",
      buttons: "pill",
      headingFont: "serif",
    },
  },
  "design.brand": {
    group: "Design",
    label: "Logo and icon",
    description:
      "Your logo in the header and the icon shown in browser tabs. Without a logo the store name is shown.",
    schema: z.object({
      logoMediaId: z.union([z.uuid(), z.literal("")]),
      logoHeight: z.number().int().min(16).max(64),
      faviconMediaId: z.union([z.uuid(), z.literal("")]),
    }),
    default: { logoMediaId: "", logoHeight: 28, faviconMediaId: "" },
  },
} as const;

export type SettingKey = keyof typeof settingDefinitions;
export type SettingValue<K extends SettingKey> = z.infer<(typeof settingDefinitions)[K]["schema"]>;

export const SETTING_KEYS = Object.keys(settingDefinitions) as SettingKey[];

export function isSensitiveSetting(key: SettingKey): boolean {
  return "sensitive" in settingDefinitions[key] && settingDefinitions[key].sensitive === true;
}

export function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(settingDefinitions, key);
}
