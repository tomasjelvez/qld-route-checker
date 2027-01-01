"use client";

import { Component, type ReactNode } from "react";

export function MapUnavailable({ reason }: { reason: string }) {
  return (
    <div className="map map-unavailable" role="region" aria-label="Map">
      <p>
        <strong>The map cannot be shown in this browser</strong> ({reason}). The results, findings and
        evidence still work.
      </p>
    </div>
  );
}

// Keeps a map failure (no WebGL, lost GPU context, tile errors thrown by the library) from taking
// down the rest of the page.
export class MapBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? <MapUnavailable reason="the map failed to start" /> : this.props.children;
  }
}
