"use client";

import dynamic from "next/dynamic";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { CheckResponse } from "@/api/schema.ts";
import { NO_KNOWN_CONFLICT_TEXT } from "@/domain/wording.ts";
import {
  distanceText,
  findingHeadline,
  formatDate,
  relationText,
  STATUS_UI,
  type ExcludedView,
  type FindingView,
} from "./format.ts";
import type { LonLat } from "./MapView.tsx";
import { MapBoundary } from "./MapBoundary.tsx";
import { StatusBadge } from "./StatusBadge.tsx";

const MapView = dynamic(() => import("./MapView.tsx"), {
  ssr: false,
  loading: () => <div className="map map-loading">Loading map…</div>,
});

export type ScenarioOption = { id: string; title: string; description: string; savedAt: string };
export type ApiError = { code: string; message: string };
type Vehicle = { heightM: string; widthM: string; lengthM: string; massT: string };
type Mode = "scenario" | "points" | "geojson";

export const COMPARE_ID = "compare-logan";
const COMPARE = { car: "logan-river-car", truck: "logan-river-truck" } as const;
const MAX_UPLOAD_BYTES = 1_000_000;
const MAX_POINTS = 20_000;

const FRIENDLY_ERRORS: Record<string, string> = {
  ROUTING_UNAVAILABLE:
    "The routing service is not responding right now. You can still check a saved scenario or upload a GeoJSON route.",
  OUT_OF_AREA:
    "Part of this route is outside the area with loaded data (the dashed box on the map, Gold Coast to Brisbane). Routes are never checked in part.",
  ROUTE_NOT_FOUND: "No route could be found between these points. Try points on or near a road.",
  DATA_UNAVAILABLE:
    "The reference data is not available right now, so the route cannot be checked. Nothing is shown as clear.",
  RATE_LIMITED: "Too many checks in a short time. Wait a minute and try again.",
};

function firstToShow(result: CheckResponse | null): string | null {
  if (!result) return null;
  const worst = result.findings[0]?.status;
  // Among the most severe findings, prefer one backed by an official record.
  const official = result.findings.find(
    (f) => f.status === worst && f.sources.some((s) => s.kind === "tmr_structure"),
  );
  return (official ?? result.findings[0])?.id ?? null;
}

// Reads a GeoJSON file into one LineString, or explains why it cannot.
export function readGeoJsonRoute(text: string): { coordinates: LonLat[] } | { error: string } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { error: "The file is not valid JSON." };
  }
  const geometries: { type?: string; coordinates?: unknown }[] = [];
  const visit = (g: unknown) => {
    const o = g as { type?: string; features?: unknown[]; geometry?: unknown };
    if (o?.type === "FeatureCollection") o.features?.forEach(visit);
    else if (o?.type === "Feature") visit(o.geometry);
    else if (o && typeof o === "object") geometries.push(o as { type?: string; coordinates?: unknown });
  };
  visit(json);
  const lines = geometries.filter((g) => g.type === "LineString");
  if (lines.length !== 1) {
    return { error: `The file must contain exactly one LineString route; it has ${lines.length}.` };
  }
  const coords = lines[0]!.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) return { error: "The route needs at least two points." };
  if (coords.length > MAX_POINTS)
    return { error: `The route has more than ${MAX_POINTS.toLocaleString("en-AU")} points.` };
  const ok = coords.every(
    (c) =>
      Array.isArray(c) &&
      typeof c[0] === "number" &&
      typeof c[1] === "number" &&
      Number.isFinite(c[0]) &&
      Number.isFinite(c[1]),
  );
  if (!ok) return { error: "Every point must be [longitude, latitude] in numbers." };
  return { coordinates: coords.map((c: number[]) => [c[0]!, c[1]!] as LonLat) };
}

export function RouteChecker({
  scenarios,
  initialScenarioId,
  initialResult,
  initialError,
}: {
  scenarios: ScenarioOption[];
  initialScenarioId: string;
  initialResult: CheckResponse | null;
  initialError: ApiError | null;
}) {
  const ids = useId();
  const [mode, setMode] = useState<Mode>("scenario");
  const [scenarioId, setScenarioId] = useState(initialScenarioId);
  const [vehicle, setVehicle] = useState<Vehicle>({
    heightM: "4.3",
    widthM: "2.5",
    lengthM: "26",
    massT: "60",
  });
  const [profile, setProfile] = useState<"truck" | "car">("truck");
  const [origin, setOrigin] = useState<LonLat | null>(null);
  const [destination, setDestination] = useState<LonLat | null>(null);
  const [picking, setPicking] = useState<"origin" | "destination" | null>(null);
  const [upload, setUpload] = useState<{ name: string; coordinates: LonLat[] } | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [result, setResult] = useState<CheckResponse | null>(initialResult);
  const [compare, setCompare] = useState<{ car: CheckResponse; truck: CheckResponse } | null>(null);
  const [error, setError] = useState<ApiError | null>(initialError);
  const [loading, setLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(firstToShow(initialResult));
  // The map only moves to a finding when the user picks one, so a new result always shows the whole route.
  const [focusId, setFocusId] = useState<string | null>(null);
  const [checks, setChecks] = useState(0);
  const resultsHeading = useRef<HTMLHeadingElement>(null);

  function selectFinding(id: string) {
    setSelectedId(id);
    setFocusId(id);
  }

  // After each check, move keyboard focus and the view to the result.
  useEffect(() => {
    if (checks === 0 || loading) return;
    resultsHeading.current?.focus({ preventScroll: true });
    resultsHeading.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [checks, loading]);

  const selected = useMemo(
    () => [...(result?.findings ?? []), ...(result?.excluded ?? [])].find((f) => f.id === selectedId) ?? null,
    [result, selectedId],
  );

  const vehicleNumbers = () => ({
    heightM: Number(vehicle.heightM),
    widthM: Number(vehicle.widthM),
    lengthM: Number(vehicle.lengthM),
    massT: Number(vehicle.massT),
  });

  async function post(
    route: unknown,
  ): Promise<{ ok: true; body: CheckResponse } | { ok: false; error: ApiError }> {
    try {
      const res = await fetch("/api/check", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ route, vehicle: vehicleNumbers() }),
      });
      const body = await res.json();
      if (!res.ok)
        return {
          ok: false,
          error: body.error ?? { code: "DATA_UNAVAILABLE", message: "Unexpected response." },
        };
      return { ok: true, body: body as CheckResponse };
    } catch {
      return { ok: false, error: { code: "DATA_UNAVAILABLE", message: "The check could not be reached." } };
    }
  }

  function show(body: CheckResponse) {
    setResult(body);
    setSelectedId(firstToShow(body));
    setFocusId(null);
  }

  async function check() {
    setLoading(true);
    setError(null);
    setPicking(null);
    try {
      if (mode === "scenario" && scenarioId === COMPARE_ID) {
        const [car, truck] = await Promise.all([
          post({ type: "scenario", id: COMPARE.car }),
          post({ type: "scenario", id: COMPARE.truck }),
        ]);
        if (!car.ok) return setError(car.error);
        if (!truck.ok) return setError(truck.error);
        setCompare({ car: car.body, truck: truck.body });
        show(car.body);
        setChecks((n) => n + 1);
        return;
      }
      setCompare(null);
      let route: unknown;
      if (mode === "scenario") route = { type: "scenario", id: scenarioId };
      else if (mode === "points") {
        if (!origin || !destination)
          return setError({
            code: "INVALID_INPUT",
            message: "Set an origin and a destination on the map first.",
          });
        route = { type: "points", origin, destination, profile };
      } else {
        if (!upload) return setError({ code: "INVALID_INPUT", message: "Choose a GeoJSON file first." });
        route = { type: "geojson", geometry: { type: "LineString", coordinates: upload.coordinates } };
      }
      const out = await post(route);
      if (out.ok) {
        show(out.body);
        setChecks((n) => n + 1);
      } else setError(out.error);
    } finally {
      setLoading(false);
    }
  }

  async function onFile(file: File | undefined) {
    setUpload(null);
    setUploadError(null);
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) return setUploadError("The file is larger than 1 MB.");
    const parsed = readGeoJsonRoute(await file.text());
    if ("error" in parsed) setUploadError(parsed.error);
    else setUpload({ name: file.name, coordinates: parsed.coordinates });
  }

  function onPick(point: LonLat) {
    if (picking === "origin") {
      setOrigin(point);
      setPicking("destination");
    } else if (picking === "destination") {
      setDestination(point);
      setPicking(null);
    }
  }

  const field = (key: keyof Vehicle, label: string, unit: string, min: number, max: number, step: number) => (
    <label className="field">
      <span>
        {label} <span className="unit">({unit})</span>
      </span>
      <input
        type="number"
        inputMode="decimal"
        min={min}
        max={max}
        step={step}
        required
        value={vehicle[key]}
        onChange={(e) => setVehicle({ ...vehicle, [key]: e.target.value })}
      />
    </label>
  );

  return (
    <div className="app">
      <section className="panel" aria-label="Route check">
        <header className="intro">
          <h1>QLD Route Checker</h1>
          <p>
            Checks a route and a vehicle against Queensland open data, and shows what could be checked, what
            could not, and the source of each finding.
          </p>
        </header>

        <div aria-live="polite" aria-busy={loading} className="live">
          {loading && <p className="loading">Checking the route against the loaded data…</p>}
          {error && (
            <div className="error" role="alert">
              <p>
                <strong>
                  {error.code === "OUT_OF_AREA"
                    ? "Outside the loaded area"
                    : "The route could not be checked"}
                </strong>
              </p>
              <p>{FRIENDLY_ERRORS[error.code] ?? error.message}</p>
              {error.code !== "INVALID_INPUT" && FRIENDLY_ERRORS[error.code] && error.message && (
                <p className="hint">{error.message}</p>
              )}
              {error.code === "ROUTING_UNAVAILABLE" && (
                <div className="row">
                  {scenarios.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => {
                        setMode("scenario");
                        setScenarioId(s.id);
                      }}
                    >
                      Use “{s.title}”
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {result && !loading && (
          <Results
            result={result}
            compare={compare}
            onShowCompare={(which) => compare && show(compare[which])}
            selected={selected}
            onSelect={selectFinding}
            headingId={`${ids}-results`}
            headingRef={resultsHeading}
          />
        )}

        <h2 className="controls-title">{result ? "Check another route" : "Check a route"}</h2>
        <form
          className="controls"
          onSubmit={(e) => {
            e.preventDefault();
            void check();
          }}
        >
          <fieldset>
            <legend>Route</legend>
            <div className="tabs" role="radiogroup" aria-label="Route source">
              {(
                [
                  ["scenario", "Saved scenario"],
                  ["points", "Pick on the map"],
                  ["geojson", "Upload GeoJSON"],
                ] as const
              ).map(([value, label]) => (
                <label key={value} className={`tab${mode === value ? " tab-active" : ""}`}>
                  <input
                    type="radio"
                    name="mode"
                    value={value}
                    checked={mode === value}
                    onChange={() => setMode(value)}
                  />
                  {label}
                </label>
              ))}
            </div>

            {mode === "scenario" && (
              <div className="field">
                <label htmlFor={`${ids}-scenario`}>Scenario</label>
                <select
                  id={`${ids}-scenario`}
                  aria-describedby={`${ids}-scenario-hint`}
                  value={scenarioId}
                  onChange={(e) => setScenarioId(e.target.value)}
                >
                  {scenarios.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title}
                    </option>
                  ))}
                  <option value={COMPARE_ID}>Compare car and truck routes (Logan River)</option>
                </select>
                <span className="hint" id={`${ids}-scenario-hint`}>
                  {scenarioId === COMPARE_ID
                    ? "Checks the same trip routed for a car and for a truck, with your vehicle's dimensions."
                    : scenarios.find((s) => s.id === scenarioId)?.description}
                </span>
              </div>
            )}

            {mode === "points" && (
              <div className="points">
                <div className="row">
                  <button
                    type="button"
                    onClick={() => setPicking("origin")}
                    aria-pressed={picking === "origin"}
                  >
                    {origin ? "Move origin" : "Set origin"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPicking("destination")}
                    aria-pressed={picking === "destination"}
                  >
                    {destination ? "Move destination" : "Set destination"}
                  </button>
                </div>
                <p className="hint" aria-live="polite">
                  {picking
                    ? `Click the map to set the ${picking}.`
                    : origin && destination
                      ? "Origin and destination set."
                      : "Use the buttons, then click the map. Both points must be inside the dashed box."}
                </p>
                <label className="field">
                  <span>Routing profile</span>
                  <select value={profile} onChange={(e) => setProfile(e.target.value as "truck" | "car")}>
                    <option value="truck">Truck</option>
                    <option value="car">Car (shows what happens if a truck follows a car route)</option>
                  </select>
                </label>
              </div>
            )}

            {mode === "geojson" && (
              <div className="field">
                <label htmlFor={`${ids}-file`}>
                  GeoJSON file with one LineString (up to 1 MB and 20,000 points)
                </label>
                <input
                  id={`${ids}-file`}
                  aria-describedby={`${ids}-file-status`}
                  type="file"
                  accept=".geojson,.json,application/geo+json,application/json"
                  onChange={(e) => void onFile(e.target.files?.[0])}
                />
                <span id={`${ids}-file-status`}>
                  {upload && (
                    <span className="hint">
                      Loaded {upload.name}: {upload.coordinates.length.toLocaleString("en-AU")} points.
                    </span>
                  )}
                  {uploadError && (
                    <span className="field-error" role="alert">
                      {uploadError}
                    </span>
                  )}
                </span>
              </div>
            )}
          </fieldset>

          <fieldset>
            <legend>Vehicle</legend>
            <div className="grid2">
              {field("heightM", "Height", "m", 0.5, 10, 0.01)}
              {field("widthM", "Width", "m", 0.5, 6, 0.01)}
              {field("lengthM", "Length", "m", 1, 60, 0.1)}
              {field("massT", "Total mass", "t", 0.5, 250, 0.1)}
            </div>
            <p className="hint">Width and length are sent to the routing engine but are not checked.</p>
          </fieldset>

          <button type="submit" className="primary" disabled={loading}>
            {loading ? "Checking…" : "Check route"}
          </button>
        </form>

        <NotChecked />
      </section>

      <MapBoundary>
        <MapView
          result={result}
          otherRoute={
            compare && result
              ? (result === compare.car ? compare.truck : compare.car).route.geometry.coordinates
              : null
          }
          selectedId={selectedId}
          focusId={focusId}
          onSelect={setSelectedId}
          picking={mode === "points" ? picking : null}
          onPick={onPick}
          origin={mode === "points" ? origin : null}
          destination={mode === "points" ? destination : null}
        />
      </MapBoundary>
    </div>
  );
}

function Results({
  result,
  compare,
  onShowCompare,
  selected,
  onSelect,
  headingId,
  headingRef,
}: {
  result: CheckResponse;
  compare: { car: CheckResponse; truck: CheckResponse } | null;
  onShowCompare: (which: "car" | "truck") => void;
  selected: FindingView | ExcludedView | null;
  onSelect: (id: string) => void;
  headingId: string;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
}) {
  const attention = result.findings.filter((f) => f.status !== "no_known_conflict");
  const clear = result.findings.filter((f) => f.status === "no_known_conflict");
  const [clearOpen, setClearOpen] = useState(false);
  const selectedIsClear = clear.some((f) => f.id === selected?.id);
  const item = (f: FindingView) => (
    <li key={f.id}>
      <button
        type="button"
        className={`finding${selected?.id === f.id ? " finding-selected" : ""}`}
        aria-current={selected?.id === f.id ? "true" : undefined}
        onClick={() => onSelect(f.id)}
      >
        <StatusBadge status={f.status} />
        <span className="finding-name">{f.structureName ?? "Unnamed structure"}</span>
        <span className="finding-headline">{findingHeadline(f)}</span>
        <span className="hint">{distanceText(f.distanceAlongRouteM)}</span>
      </button>
      {selected?.id === f.id && <Evidence item={selected} />}
    </li>
  );
  const r = result.route;
  const routeSource =
    r.provider === "saved"
      ? `Saved route (${r.profile} profile), saved ${formatDate(r.savedAt)}`
      : r.provider === "geojson"
        ? "Uploaded GeoJSON route"
        : `Routed by Valhalla (${r.profile} profile)${r.cached ? ", from cache" : ""}`;
  return (
    <section className="results" aria-labelledby={headingId}>
      <h2 id={headingId} ref={headingRef} tabIndex={-1}>
        Result
      </h2>
      <div className="summary">
        <StatusBadge status={result.overallStatus} large />
        <p className="summary-meaning">
          {result.overallStatus === "no_known_conflict"
            ? NO_KNOWN_CONFLICT_TEXT
            : STATUS_UI[result.overallStatus].meaning}
        </p>
        <p className="hint">
          {routeSource} · {(r.distanceM / 1000).toFixed(1)} km · {result.summary.conflict} conflict,{" "}
          {result.summary.review} to review, {result.summary.noData} with no data
        </p>
        <ul className="notices">
          {result.notices.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      </div>

      {compare && (
        <div className="compare" role="group" aria-label="Car and truck routes compared">
          {(["car", "truck"] as const).map((which) => (
            <button
              key={which}
              type="button"
              className={`compare-item${result === compare[which] ? " compare-active" : ""}`}
              aria-pressed={result === compare[which]}
              onClick={() => onShowCompare(which)}
            >
              <span className="compare-title">{which === "car" ? "Car route" : "Truck route"}</span>
              <StatusBadge status={compare[which].overallStatus} />
              <span className="hint">{(compare[which].route.distanceM / 1000).toFixed(1)} km</span>
            </button>
          ))}
          <p className="hint compare-note">
            Both routes are drawn on the map: the selected one in colour, the other as a dashed grey line.
          </p>
        </div>
      )}

      <h3>Findings ({result.findings.length})</h3>
      {result.findings.length === 0 ? (
        <p className="empty">No structures or limits were found near this route in the data we loaded.</p>
      ) : (
        <>
          {attention.length > 0 ? (
            <ol className="findings">{attention.map(item)}</ol>
          ) : (
            <p className="empty">No finding needs attention. {NO_KNOWN_CONFLICT_TEXT}.</p>
          )}
          {clear.length > 0 && (
            <details
              className="nkc-group"
              open={clearOpen || selectedIsClear}
              onToggle={(e) => setClearOpen(e.currentTarget.open)}
            >
              <summary>
                {clear.length} {clear.length === 1 ? "structure" : "structures"} with no known conflict
              </summary>
              <ol className="findings findings-nested">{clear.map(item)}</ol>
            </details>
          )}
        </>
      )}

      {selected && !("status" in selected) && <Evidence item={selected} />}

      {result.excluded.length > 0 && (
        <details className="excluded">
          <summary>Structures near the route that do not apply ({result.excluded.length})</summary>
          <ul>
            {result.excluded.map((e) => (
              <li key={e.id}>
                <button type="button" className="link" onClick={() => onSelect(e.id)}>
                  {e.structureName ?? "Unnamed structure"}
                </button>{" "}
                — {relationText(e.relation)}. {distanceText(e.distanceAlongRouteM)}.
              </li>
            ))}
          </ul>
        </details>
      )}

      <p className="hint attribution-inline">{result.attribution.join(" · ")}</p>
    </section>
  );
}

type SourceView = FindingView["sources"][number];

// One entry per record URL: an OSM way tagged with both maxheight and maxheight:physical is one source.
function groupSources(sources: SourceView[]) {
  const byUrl = new Map<string, SourceView[]>();
  for (const s of sources) byUrl.set(s.url, [...(byUrl.get(s.url) ?? []), s]);
  return [...byUrl.values()].map((group) => ({
    first: group[0]!,
    values: [
      ...new Set(group.filter((s) => s.value).map((s) => `${s.value!.value.toFixed(1)} ${s.value!.unit}`)),
    ],
    tags: group
      .filter((s) => s.rawValue !== null)
      .map((s) => `${s.recordId.split(":").slice(2).join(":") || "value"}=${s.rawValue}`),
  }));
}

function Evidence({ item }: { item: FindingView | ExcludedView }) {
  const isFinding = "status" in item;
  return (
    <section
      className="evidence"
      aria-label={`Evidence for ${item.structureName ?? "the selected structure"}`}
    >
      <h3>Evidence: {item.structureName ?? "Unnamed structure"}</h3>
      {isFinding ? (
        <StatusBadge status={item.status} />
      ) : (
        <span className="status-badge status-excluded">Does not apply</span>
      )}
      {isFinding && <p className="evidence-headline">{findingHeadline(item)}</p>}
      <dl>
        {isFinding && item.limit && (
          <>
            <dt>{item.check === "weight" ? "Mapped weight limit" : "Clearance used"}</dt>
            <dd>
              {item.limit.value.toFixed(item.check === "weight" ? 1 : 1)} {item.limit.unit} (the most
              restrictive value found)
            </dd>
          </>
        )}
        {isFinding && (
          <>
            <dt>Your vehicle</dt>
            <dd>
              {item.vehicle.value} {item.vehicle.unit}
            </dd>
          </>
        )}
        {isFinding && item.marginM !== null && (
          <>
            <dt>Margin</dt>
            <dd>{Math.round(item.marginM * 1000)} mm</dd>
          </>
        )}
        <dt>How the route relates to it</dt>
        <dd>{relationText(item.relation)}</dd>
        <dt>Where</dt>
        <dd>{distanceText(item.distanceAlongRouteM)}</dd>
        <dt>Why</dt>
        <dd>{item.reason}</dd>
      </dl>
      <h4>Sources</h4>
      <ul className="sources">
        {groupSources(item.sources).map(({ first: s, tags, values }) => (
          <li key={s.url}>
            <a href={s.url} target="_blank" rel="noreferrer">
              {s.name}
            </a>
            {values.length ? ` — ${values.join(" / ")}` : " — no usable value"}
            {tags.length ? ` (tagged ${tags.join(", ")})` : ""}
            <br />
            <span className="hint">
              Record date: {formatDate(s.recordDate)} · Downloaded: {formatDate(s.fetchedAt)} · {s.licence}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function NotChecked() {
  return (
    <section className="not-checked" aria-labelledby="not-checked-title">
      <h2 id="not-checked-title">What we did not check</h2>
      <ul>
        <li>Width and length (sent to the routing engine only)</li>
        <li>Legal access: NHVR networks, notices and permits</li>
        <li>Traffic, road closures and roadworks</li>
        <li>Structures missing from both the official data and OpenStreetMap</li>
      </ul>
    </section>
  );
}
