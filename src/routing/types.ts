import type { LonLat } from "./polyline.ts";

export type { LonLat };
export type Profile = "truck" | "car";

export type VehicleDimensions = { heightM: number; widthM: number; lengthM: number; massT: number };

export type PointsRequest = {
  origin: LonLat;
  destination: LonLat;
  profile: Profile;
  vehicle: VehicleDimensions;
};

export type ProviderRoute = {
  provider: string;
  coordinates: LonLat[];
  distanceM: number | null;
  cached: boolean;
  savedAt?: string;
};

// Any routing engine that turns two points into a route. The check itself never depends on which.
export interface RouteProvider {
  readonly name: string;
  route(request: PointsRequest): Promise<ProviderRoute>;
}

export type RoutingErrorCode = "ROUTE_NOT_FOUND" | "ROUTING_UNAVAILABLE";

export class RoutingError extends Error {
  readonly code: RoutingErrorCode;

  constructor(code: RoutingErrorCode, message: string) {
    super(message);
    this.name = "RoutingError";
    this.code = code;
  }
}
