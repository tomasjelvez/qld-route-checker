import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StatusBadge } from "@/components/StatusBadge.tsx";
import { findingHeadline, STATUS_UI, type FindingView, type Status } from "@/components/format.ts";

const statuses: Status[] = ["conflict", "review", "no_data", "no_known_conflict"];

describe("StatusBadge", () => {
  it.each(statuses)("shows text, an icon and a colour for %s", (status) => {
    const html = renderToStaticMarkup(<StatusBadge status={status} />);
    const ui = STATUS_UI[status];
    expect(html).toContain(ui.label); // text
    expect(html).toContain(`aria-hidden="true">${ui.icon}<`); // icon, hidden from screen readers
    expect(html).toContain(ui.className); // colour class
  });

  it("uses a different icon, label and colour for each status", () => {
    for (const key of ["label", "icon", "className"] as const) {
      expect(new Set(statuses.map((s) => STATUS_UI[s][key])).size).toBe(4);
    }
  });

  it("describes no_known_conflict with the required wording", () => {
    expect(STATUS_UI.no_known_conflict.meaning).toBe("No known conflict in the data we loaded.");
  });
});

describe("findingHeadline", () => {
  const base: FindingView = {
    id: "x",
    status: "conflict",
    check: "height",
    distanceAlongRouteM: 100,
    structureName: "Synthetic bridge",
    relation: "under",
    limit: { value: 3.6, unit: "m" },
    vehicle: { value: 4.3, unit: "m" },
    marginM: -0.7,
    marginT: null,
    reason: "synthetic reason text",
    source: {
      kind: "tmr_structure",
      name: "synthetic",
      recordId: "tmr:1:1",
      url: "https://example.invalid",
      recordDate: null,
      fetchedAt: "2027-01-01T00:00:00Z",
      licence: "synthetic",
      rawValue: null,
    },
    sources: [],
    position: [153, -27.5],
  };

  it("never calls a margin of at least 200 mm small", () => {
    const h = findingHeadline({
      ...base,
      status: "review",
      relation: "under",
      limit: { value: 5.4, unit: "m" },
      marginM: 1.1,
    });
    expect(h).not.toMatch(/Small margin/);
  });

  it.each<[Partial<FindingView>, RegExp]>([
    [{}, /Does not fit: 3\.6 m clearance, vehicle 4\.3 m/],
    [{ limit: { value: 4.3, unit: "m" }, marginM: 0 }, /equals the vehicle height/],
    [{ status: "review", limit: { value: 4.4, unit: "m" }, marginM: 0.1 }, /Small margin: 100 mm/],
    [
      { status: "review", relation: "ambiguous", limit: { value: 5.2, unit: "m" }, marginM: 0.9 },
      /Unclear if the route passes under/,
    ],
    [{ status: "no_data", limit: null, marginM: null }, /no usable clearance/],
    [{ status: "no_known_conflict", limit: { value: 5.7, unit: "m" }, marginM: 1.4 }, /margin 1400 mm/],
    [
      {
        check: "weight",
        status: "review",
        limit: { value: 42.5, unit: "t" },
        vehicle: { value: 60, unit: "t" },
      },
      /over the mapped 42\.5 t limit/,
    ],
  ])("%j", (override, expected) => {
    expect(findingHeadline({ ...base, ...override })).toMatch(expected);
  });
});
