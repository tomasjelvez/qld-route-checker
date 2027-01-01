import { describe, expect, it } from "vitest";
import { metresToMm, parseOsmHeight, parseOsmWeight } from "@/domain/units.ts";

describe("parseOsmHeight", () => {
  it.each([
    ["4.3", 4300],
    ["4.3 m", 4300],
    ["4.3m", 4300],
    ["2.06", 2060],
    ["5", 5000],
    ["5.0", 5000],
    ["1.005", 1005],
    ["4.3456", 4345], // more than mm precision: round down, the conservative side for a clearance
    [`13'1"`, 3987], // 157 in = 3987.8 mm, rounded down
    ["13'", 3962],
    [`13' 1"`, 3987],
  ])("reads %j as %i mm", (raw, mm) => {
    expect(parseOsmHeight(raw)).toEqual({ kind: "value", mm });
  });

  it("reads 'none' as an explicit absence of restriction", () => {
    expect(parseOsmHeight("none")).toEqual({ kind: "none" });
  });

  it.each(["default", "below_default"])("reads %j as a structure with no usable value", (raw) => {
    expect(parseOsmHeight(raw)).toEqual({ kind: "unknown", reason: `value is '${raw}'` });
  });

  it.each(["", "   ", "abc", "4,3", "4.3 ft", "m", "4.3.1", "-4.3", "0", "0.0", `0'0"`, "Infinity", "1e3"])(
    "rejects %j",
    (raw) => {
      expect(parseOsmHeight(raw).kind).toBe("invalid");
    },
  );
});

describe("parseOsmWeight", () => {
  it.each([
    ["14.5", 14_500],
    ["66", 66_000],
    ["20 t", 20_000],
    ["7.6 t", 7_600],
    ["4t", 4_000],
    ["2500 kg", 2_500],
  ])("reads %j as %i kg", (raw, kg) => {
    expect(parseOsmWeight(raw)).toEqual({ kind: "value", kg });
  });

  it("reads 'none' as an explicit absence of restriction", () => {
    expect(parseOsmWeight("none")).toEqual({ kind: "none" });
  });

  it.each(["", "inf", "default", "20 lbs", "ten", "-5", "0", "0 t"])("rejects %j", (raw) => {
    expect(parseOsmWeight(raw).kind).toBe("invalid");
  });
});

describe("metresToMm", () => {
  it.each([
    [4.3, 4300],
    [4.5, 4500],
    [9.4, 9400],
    [0.29, 290],
    [1.005, 1005],
  ])("converts %d m to %i mm exactly", (m, mm) => {
    expect(metresToMm(m)).toBe(mm);
  });

  it.each([null, 0, -0, -1.2, Number.NaN, Number.POSITIVE_INFINITY])(
    "never turns %s into a valid limit",
    (value) => {
      expect(metresToMm(value)).toBeNull();
    },
  );
});

describe("parser edge cases", () => {
  it("rejects numbers too large to be exact", () => {
    expect(parseOsmHeight("99999999999999999").kind).toBe("invalid");
    expect(parseOsmWeight("99999999999999999 kg").kind).toBe("invalid");
  });

  it("rejects a kg value that is not a plain decimal", () => {
    expect(parseOsmWeight("1e3 kg").kind).toBe("invalid");
  });
});
