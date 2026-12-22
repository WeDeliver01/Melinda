/** "R 1,195.00", the way Melinda's prices have always been written. */
const zar = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dateTime = new Intl.DateTimeFormat("en-ZA", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Johannesburg",
});

export function formatMoney(cents: number): string {
  return `${cents < 0 ? "-" : ""}R\u00a0${zar.format(Math.abs(cents) / 100)}`;
}

export function formatDateTime(d: Date | string | null | undefined): string {
  if (!d) return "Never";
  return dateTime.format(typeof d === "string" ? new Date(d) : d);
}
