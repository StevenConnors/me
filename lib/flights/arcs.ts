import type { Airport, Flight } from '@/lib/flights/schema';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export type ProjectedPoint = { x: number; y: number };

export type FlightMapAirport = {
  iata: string;
  name: string;
  city: string;
  x: number;
  y: number;
};

export type FlightMapRoute = {
  key: string;
  originIata: string;
  originCity: string;
  destIata: string;
  destCity: string;
  count: number;
  paths: string[];
};

export function flightRouteKey(originIata: string, destIata: string): string {
  return originIata < destIata ? `${originIata}-${destIata}` : `${destIata}-${originIata}`;
}

export function projectLonLat(lat: number, lon: number): ProjectedPoint {
  return {
    x: lon + 180,
    y: 90 - lat,
  };
}

function toCartesian(latDeg: number, lonDeg: number): [number, number, number] {
  const lat = latDeg * DEG_TO_RAD;
  const lon = lonDeg * DEG_TO_RAD;
  const cosLat = Math.cos(lat);
  return [cosLat * Math.cos(lon), cosLat * Math.sin(lon), Math.sin(lat)];
}

function toLatLon(x: number, y: number, z: number): { lat: number; lon: number } {
  const hyp = Math.hypot(x, y);
  return {
    lat: Math.atan2(z, hyp) * RAD_TO_DEG,
    lon: Math.atan2(y, x) * RAD_TO_DEG,
  };
}

function roundCoord(value: number): string {
  return value.toFixed(2);
}

function segmentToPath(points: ProjectedPoint[]): string {
  return points
    .map((point, index) => `${index === 0 ? 'M' : 'L'}${roundCoord(point.x)} ${roundCoord(point.y)}`)
    .join(' ');
}

export function greatCircleArcPaths(
  from: Pick<Airport, 'lat' | 'lon'>,
  to: Pick<Airport, 'lat' | 'lon'>,
  segments = 48,
): string[] {
  const a = toCartesian(from.lat, from.lon);
  const b = toCartesian(to.lat, to.lon);
  const dot = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  const omega = Math.acos(dot);

  if (omega < 1e-6) return [];

  const sinOmega = Math.sin(omega);
  const rawPoints: Array<{ lat: number; lon: number }> = [];

  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    const weightA = Math.sin((1 - t) * omega) / sinOmega;
    const weightB = Math.sin(t * omega) / sinOmega;
    const x = weightA * a[0] + weightB * b[0];
    const y = weightA * a[1] + weightB * b[1];
    const z = weightA * a[2] + weightB * b[2];
    rawPoints.push(toLatLon(x, y, z));
  }

  const paths: ProjectedPoint[][] = [];
  let current: ProjectedPoint[] = [projectLonLat(rawPoints[0].lat, rawPoints[0].lon)];

  for (let i = 1; i < rawPoints.length; i += 1) {
    const prev = rawPoints[i - 1];
    const next = rawPoints[i];
    const deltaLon = next.lon - prev.lon;

    if (Math.abs(deltaLon) > 180) {
      const crossingEdgeLon = deltaLon > 0 ? -180 : 180;
      const oppositeEdgeLon = -crossingEdgeLon;
      const adjustedNextLon = deltaLon > 0 ? next.lon - 360 : next.lon + 360;
      const denom = adjustedNextLon - prev.lon;
      const frac = Math.abs(denom) > 1e-9 ? (crossingEdgeLon - prev.lon) / denom : 0.5;
      const crossLat = prev.lat + frac * (next.lat - prev.lat);

      current.push(projectLonLat(crossLat, crossingEdgeLon));
      paths.push(current);
      current = [
        projectLonLat(crossLat, oppositeEdgeLon),
        projectLonLat(next.lat, next.lon),
      ];
    } else {
      current.push(projectLonLat(next.lat, next.lon));
    }
  }

  if (current.length > 1) paths.push(current);
  return paths.map(segmentToPath);
}

export function buildFlightMapData(flights: readonly Flight[]): {
  airports: FlightMapAirport[];
  routes: FlightMapRoute[];
} {
  const airportMap = new Map<string, FlightMapAirport>();
  const routeMap = new Map<string, { origin: Airport; dest: Airport; count: number; span: number }>();

  for (const flight of flights) {
    const origin = flight.departure.airport;
    const dest = flight.arrival.airport;

    if (!airportMap.has(origin.iata)) {
      const projected = projectLonLat(origin.lat, origin.lon);
      airportMap.set(origin.iata, {
        iata: origin.iata,
        name: origin.name,
        city: origin.city,
        x: projected.x,
        y: projected.y,
      });
    }
    if (!airportMap.has(dest.iata)) {
      const projected = projectLonLat(dest.lat, dest.lon);
      airportMap.set(dest.iata, {
        iata: dest.iata,
        name: dest.name,
        city: dest.city,
        x: projected.x,
        y: projected.y,
      });
    }

    const [a, b] = origin.iata < dest.iata ? [origin, dest] : [dest, origin];
    const key = flightRouteKey(origin.iata, dest.iata);
    const existing = routeMap.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      const ca = toCartesian(a.lat, a.lon);
      const cb = toCartesian(b.lat, b.lon);
      const dot = Math.max(-1, Math.min(1, ca[0] * cb[0] + ca[1] * cb[1] + ca[2] * cb[2]));
      routeMap.set(key, { origin: a, dest: b, count: 1, span: Math.acos(dot) });
    }
  }

  // Render longest routes first so shorter routes sit on top and remain clickable.
  const sortedEntries = Array.from(routeMap.entries()).sort(([, a], [, b]) => b.span - a.span);
  const routes: FlightMapRoute[] = [];
  for (const [key, entry] of sortedEntries) {
    const paths = greatCircleArcPaths(entry.origin, entry.dest);
    if (paths.length > 0) {
      routes.push({
        key,
        originIata: entry.origin.iata,
        originCity: entry.origin.city,
        destIata: entry.dest.iata,
        destCity: entry.dest.city,
        count: entry.count,
        paths,
      });
    }
  }

  return {
    airports: Array.from(airportMap.values()),
    routes,
  };
}
