import type { TripStatus } from "@/db/schema/commerce";
import type { ChoicePricing, OptionSetType } from "@/db/schema/catalog";

export const STOCK_MODE_LABELS: Record<string, string> = {
  made_to_order: "Baked to order",
  tracked: "Tracked",
  untracked: "Always available",
};

export const OPTION_SET_TYPE_LABELS: Record<OptionSetType, string> = {
  single: "Choose one",
  multiple: "Choose several",
  text: "Short text",
  textarea: "Long text",
  upload: "Photo upload",
};

export const CHOICE_PRICING_LABELS: Record<ChoicePricing, string> = {
  once: "R, once per order line",
  each: "R, for each item",
  percent: "% of the price",
};

export const TRIP_LABELS: Record<TripStatus, string> = {
  none: "",
  requested: "Trip needs a quote",
  quoted: "Trip quote sent",
  paid: "Trip paid",
  declined: "Trip declined",
};
