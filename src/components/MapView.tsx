"use client";

import maplibregl, { type GeoJSONSource, type LngLatLike } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import type { CheckResponse } from "@/api/schema.ts";
import { DEMO_AREA } from "@/domain/area.ts";
import { MapUnavailable } from "./MapBoundary.tsx";

export type LonLat = [number, number];

const STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";
export const STATUS_COLORS = {
  conflict: "#c81e1e",
  review: "#b45309",
  no_data: "#6b7280",
  no_known_conflict: "#15803d",
  excluded: "#7c3aed",
} as const;

const statusColor = [
  "match",
  ["get", "status"],
  "conflict",
  STATUS_COLORS.conflict,
  "review",
  STATUS_COLORS.review,
  "no_data",
  STATUS_COLORS.no_data,
  "excluded",
  STATUS_COLORS.excluded,
  STATUS_COLORS.no_known_conflict,
] as unknown as maplibregl.ExpressionSpecification;

type Props = {
  result: CheckResponse | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
  picking: "origin" | "destination" | null;
  onPick: (point: LonLat) => void;
  origin: LonLat | null;
  destination: LonLat | null;
};

// MapLibre needs WebGL; without it the constructor throws.
function webglAvailable(): boolean {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

const empty: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

function layersData(result: CheckResponse | null, selectedId: string | null) {
  if (!result) return { segments: empty, points: empty };
  return {
    segments: {
      type: "FeatureCollection",
      features: result.segments.map((s) => ({
        type: "Feature",
        properties: { status: s.status },
        geometry: s.geometry,
      })),
    } as GeoJSON.FeatureCollection,
    points: {
      type: "FeatureCollection",
      features: [
        ...result.excluded.map((e) => ({ id: e.id, status: "excluded", position: e.position })),
        ...[...result.findings].reverse().map((f) => ({ id: f.id, status: f.status, position: f.position })),
      ].map((p) => ({
        type: "Feature",
        properties: { id: p.id, status: p.status, selected: p.id === selectedId },
        geometry: { type: "Point", coordinates: p.position },
      })),
    } as GeoJSON.FeatureCollection,
  };
}

const areaOutline: GeoJSON.Feature = {
  type: "Feature",
  properties: {},
  geometry: {
    type: "LineString",
    coordinates: [
      [DEMO_AREA.west, DEMO_AREA.south],
      [DEMO_AREA.east, DEMO_AREA.south],
      [DEMO_AREA.east, DEMO_AREA.north],
      [DEMO_AREA.west, DEMO_AREA.north],
      [DEMO_AREA.west, DEMO_AREA.south],
    ],
  },
};

export default function MapView({
  result,
  selectedId,
  onSelect,
  picking,
  onPick,
  origin,
  destination,
}: Props) {
  const [hasWebgl] = useState(webglAvailable);
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const ready = useRef(false);
  const markers = useRef<{ origin?: maplibregl.Marker; destination?: maplibregl.Marker }>({});
  const latest = useRef({ onSelect, onPick, picking });
  useEffect(() => {
    latest.current = { onSelect, onPick, picking };
  }, [onSelect, onPick, picking]);
  const fittedRoute = useRef<string | null>(null);

  useEffect(() => {
    if (!container.current || !hasWebgl) return;
    const m = new maplibregl.Map({
      container: container.current,
      style: STYLE_URL,
      center: [153.2, -27.7],
      zoom: 9,
      attributionControl: { compact: false },
      cooperativeGestures: false,
    });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    m.on("load", () => {
      m.addSource("area", { type: "geojson", data: areaOutline });
      m.addLayer({
        id: "area",
        type: "line",
        source: "area",
        paint: { "line-color": "#1d4ed8", "line-width": 1.5, "line-dasharray": [3, 2], "line-opacity": 0.6 },
      });
      m.addSource("segments", { type: "geojson", data: empty });
      m.addLayer({
        id: "segments-casing",
        type: "line",
        source: "segments",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#ffffff", "line-width": 8 },
      });
      m.addLayer({
        id: "segments",
        type: "line",
        source: "segments",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": statusColor, "line-width": 5 },
      });
      m.addSource("points", { type: "geojson", data: empty });
      m.addLayer({
        id: "points-selected",
        type: "circle",
        source: "points",
        filter: ["==", ["get", "selected"], true],
        paint: {
          "circle-radius": 15,
          "circle-color": "rgba(0,0,0,0)",
          "circle-stroke-width": 3,
          "circle-stroke-color": "#111827",
        },
      });
      m.addLayer({
        id: "points",
        type: "circle",
        source: "points",
        paint: {
          "circle-radius": ["case", ["==", ["get", "status"], "excluded"], 5, 8],
          "circle-color": statusColor,
          "circle-stroke-width": 2,
          "circle-stroke-color": "#ffffff",
        },
      });
      m.on("click", "points", (e) => {
        const id = e.features?.[0]?.properties?.id;
        if (typeof id === "string") latest.current.onSelect(id);
      });
      m.on("mouseenter", "points", () => (m.getCanvas().style.cursor = "pointer"));
      m.on("mouseleave", "points", () => (m.getCanvas().style.cursor = ""));
      ready.current = true;
      m.fire("qrc:ready");
    });
    m.on("click", (e) => {
      if (latest.current.picking) latest.current.onPick([e.lngLat.lng, e.lngLat.lat]);
    });
    map.current = m;
    return () => {
      ready.current = false;
      m.remove();
      map.current = null;
    };
  }, [hasWebgl]);

  // Route segments: only when the result changes (they are the heaviest layer).
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const apply = () => {
      (m.getSource("segments") as GeoJSONSource | undefined)?.setData(layersData(result, null).segments);
      const coords = result?.route.geometry.coordinates;
      const key = coords
        ? `${coords.length}:${coords[0]?.join()}:${coords[coords.length - 1]?.join()}`
        : null;
      if (coords && key !== fittedRoute.current) {
        fittedRoute.current = key;
        const bounds = coords.reduce(
          (b, c) => b.extend(c as LngLatLike),
          new maplibregl.LngLatBounds(coords[0]!, coords[0]!),
        );
        m.fitBounds(bounds, { padding: 40, duration: 0, maxZoom: 16 });
      }
    };
    if (ready.current) apply();
    else m.once("qrc:ready", apply);
  }, [result]);

  // Finding points and the selection ring.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const apply = () =>
      (m.getSource("points") as GeoJSONSource | undefined)?.setData(layersData(result, selectedId).points);
    if (ready.current) apply();
    else m.once("qrc:ready", apply);
  }, [result, selectedId]);

  // Centre the map on the selected finding.
  useEffect(() => {
    const m = map.current;
    if (!m || !result || !selectedId) return;
    const item = [...result.findings, ...result.excluded].find((f) => f.id === selectedId);
    if (!item) return;
    const go = () => m.easeTo({ center: item.position, zoom: Math.max(m.getZoom(), 15), duration: 600 });
    if (ready.current) go();
    else m.once("qrc:ready", go);
  }, [selectedId, result]);

  // Origin / destination markers.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    for (const [key, point, color] of [
      ["origin", origin, "#1d4ed8"],
      ["destination", destination, "#111827"],
    ] as const) {
      markers.current[key]?.remove();
      delete markers.current[key];
      if (point) markers.current[key] = new maplibregl.Marker({ color }).setLngLat(point).addTo(m);
    }
  }, [origin, destination]);

  useEffect(() => {
    if (map.current) map.current.getCanvas().style.cursor = picking ? "crosshair" : "";
  }, [picking]);

  if (!hasWebgl) return <MapUnavailable reason="WebGL is not available" />;

  return (
    <div
      ref={container}
      className="map"
      role="region"
      aria-label="Map of the route. Findings are listed in the panel; select one to centre the map on it."
    />
  );
}
