/** Road distance to a tenth of a km. */
export const tenthsOfKm = (metres: number) => Math.round(Math.max(0, metres) / 100);

/** One way distance times the rate, to the nearest rand, and never below the minimum. */
export function deliveryFeeCents(
  tenthsKm: number,
  p: { ratePerKmCents: number; minimumCents: number },
): number {
  const rand = Math.round((tenthsKm * p.ratePerKmCents) / 1_000);
  return Math.max(rand * 100, p.minimumCents);
}
