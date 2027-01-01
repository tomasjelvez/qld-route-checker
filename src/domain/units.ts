// Explicit unit parsing for limits. Integer arithmetic only, so 4.3 m is exactly 4300 mm.
// Anything not recognised is "invalid" and keeps its raw value; it never becomes a usable limit.

export type HeightLimit =
  | { kind: "value"; mm: number }
  | { kind: "none" } // tagged as no restriction
  | { kind: "unknown"; reason: string } // a structure is there but the value is not usable
  | { kind: "invalid"; reason: string };

export type WeightLimit =
  { kind: "value"; kg: number } | { kind: "none" } | { kind: "invalid"; reason: string };

const DECIMAL = /^(\d+)(?:\.(\d+))?$/;

// Decimal string -> integer thousandths (m -> mm, t -> kg), rounded down. Null if not a plain decimal.
function decimalToThousandths(text: string): number | null {
  const m = DECIMAL.exec(text);
  if (!m) return null;
  const whole = Number(m[1]);
  const fraction = (m[2] ?? "").padEnd(3, "0").slice(0, 3);
  const value = whole * 1000 + Number(fraction);
  return Number.isSafeInteger(value) ? value : null;
}

const FEET_INCHES = /^(\d+)'(?:\s*(\d+(?:\.\d+)?)")?$/;

export function parseOsmHeight(raw: string): HeightLimit {
  const text = raw.trim();
  if (text === "") return { kind: "invalid", reason: "empty value" };
  if (text === "none") return { kind: "none" };
  if (text === "default" || text === "below_default")
    return { kind: "unknown", reason: `value is '${text}'` };

  const metric = /^(.+?)\s*m?$/.exec(text);
  let mm = metric?.[1] ? decimalToThousandths(metric[1]) : null;
  if (mm === null) {
    const imperial = FEET_INCHES.exec(text);
    if (imperial) {
      // 1 inch = 25.4 mm exactly; work in tenths of a millimetre to stay in integers.
      const inchesTimes100 = Number(imperial[1]) * 1200 + Math.round(Number(imperial[2] ?? 0) * 100);
      mm = Math.floor((inchesTimes100 * 254) / 1000);
    }
  }
  if (mm === null) return { kind: "invalid", reason: `unrecognised height '${text}'` };
  if (mm <= 0) return { kind: "invalid", reason: `height must be positive, got '${text}'` };
  return { kind: "value", mm };
}

export function parseOsmWeight(raw: string): WeightLimit {
  const text = raw.trim();
  if (text === "") return { kind: "invalid", reason: "empty value" };
  if (text === "none") return { kind: "none" };

  const kilograms = /^(\S+?)\s*kg$/.exec(text);
  const tonnes = /^(\S+?)\s*t?$/.exec(text);
  let kg: number | null;
  if (kilograms?.[1]) {
    const thousandths = decimalToThousandths(kilograms[1]);
    kg = thousandths === null ? null : Math.floor(thousandths / 1000);
  } else {
    kg = tonnes?.[1] ? decimalToThousandths(tonnes[1]) : null; // t -> kg is also x1000
  }
  if (kg === null) return { kind: "invalid", reason: `unrecognised weight '${text}'` };
  if (kg <= 0) return { kind: "invalid", reason: `weight must be positive, got '${text}'` };
  return { kind: "value", kg };
}

// Official clearance in metres -> integer mm. Null, zero, negative or non-finite is never a usable limit.
export function metresToMm(value: number | null): number | null {
  if (value === null || !Number.isFinite(value) || value <= 0) return null;
  return decimalToThousandths(String(value));
}

// Vehicle mass in tonnes -> integer kg, with the same rules as metresToMm.
export const tonnesToKg = (value: number | null): number | null => metresToMm(value);
