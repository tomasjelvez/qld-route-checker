import { describe, expect, it } from "vitest";
import { weightStatus } from "@/domain/weight.ts";

// Plan section 5.4.
describe("weight rule", () => {
  it("gives review, not conflict, when the vehicle is heavier than the OSM limit", () => {
    const r = weightStatus({ parse: "value", limitKg: 42_500, vehicleKg: 60_000 });
    expect(r.status).toBe("review");
    expect(r.reason).toMatch(/does not always say which vehicle/);
    expect(r.marginKg).toBe(-17_500);
  });

  it("gives no_known_conflict at or under the limit", () => {
    expect(weightStatus({ parse: "value", limitKg: 60_000, vehicleKg: 60_000 }).status).toBe(
      "no_known_conflict",
    );
    expect(weightStatus({ parse: "value", limitKg: 66_000, vehicleKg: 60_000 }).status).toBe(
      "no_known_conflict",
    );
  });

  it.each(["unknown", "invalid"] as const)("gives no_data for a value it cannot read (%s)", (parse) => {
    const r = weightStatus({ parse, limitKg: null, vehicleKg: 60_000 });
    expect(r.status).toBe("no_data");
    expect(r.marginKg).toBeNull();
  });

  it("gives no_data when a value is marked usable but has no number", () => {
    expect(weightStatus({ parse: "value", limitKg: null, vehicleKg: 60_000 }).status).toBe("no_data");
  });
});
