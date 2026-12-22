import { describe, expect, it } from "vitest";
import { formToSettingValue, randsToCents, settingFields } from "@/server/settings/fields";
import { SETTING_KEYS, settingDefinitions } from "@/server/settings/registry";

describe("setting forms", () => {
  it("has a form for every setting, covering every field in its default", () => {
    for (const key of SETTING_KEYS) {
      const fields = settingFields[key];
      expect(fields.length, key).toBeGreaterThan(0);
      const def = settingDefinitions[key].default as Record<string, unknown>;
      for (const top of Object.keys(def)) {
        expect(
          fields.some((f) => f.path.split(".")[0] === top),
          `${key}.${top}`,
        ).toBe(true);
      }
    }
  });

  it("parses rands typed in several ways", () => {
    expect(randsToCents("1250")).toBe(125_000);
    expect(randsToCents("R 1250,5")).toBe(125_050);
    expect(randsToCents("99.99")).toBe(9_999);
    expect(randsToCents("12.345")).toBeNaN();
    expect(randsToCents("abc")).toBeNaN();
  });

  it("round-trips a submitted form through the setting schema", () => {
    const form = new FormData();
    form.set("enabled", "on");
    form.set("thresholdCents", "750");
    const value = formToSettingValue(settingFields["fulfilment.free_delivery"], form);
    expect(settingDefinitions["fulfilment.free_delivery"].schema.parse(value)).toEqual({
      enabled: true,
      thresholdCents: 75_000,
    });
  });

  it("checks delivery times as the owner types them", () => {
    const { schema, default: slots } = settingDefinitions["fulfilment.delivery_slots"];
    expect(schema.parse({ ...slots, tue: "12:00-16:00, 17:00-18:00" }).tue).toBe("12:00-16:00, 17:00-18:00");
    expect(schema.safeParse({ ...slots, tue: "noon to four" }).success).toBe(false);
    expect(schema.safeParse({ ...slots, mon: "" }).success).toBe(true);
  });

  it("turns an unchecked box into false and comma lists into numbers", () => {
    const form = new FormData();
    form.set("emailDelaysMinutes", "60, 1440");
    form.set("whatsappDelayMinutes", "90");
    const value = formToSettingValue(settingFields["recovery.abandoned_cart"], form);
    expect(value).toEqual({
      enabled: false,
      emailDelaysMinutes: [60, 1440],
      whatsappEnabled: false,
      whatsappDelayMinutes: 90,
    });
  });
});
