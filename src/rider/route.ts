export interface Point {
  latitude: number;
  longitude: number;
}

const EARTH_RADIUS_METERS = 6_371_000;

/** Great-circle distance in meters (haversine), as the API works out distances. */
export function distanceMeters(from: Point, to: Point): number {
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = toRadians(to.latitude - from.latitude);
  const dLon = toRadians(to.longitude - from.longitude);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(from.latitude)) * Math.cos(toRadians(to.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * The way a rider at this point still has to go: along the street they are on to the customer's, then to the door. It
 * matches drivingPath, so the line on the map gets shorter as the simulated rider moves along it.
 */
export function remainingPath(rider: Point, home: Point): Point[] {
  return [rider, { latitude: home.latitude, longitude: rider.longitude }, home];
}

/**
 * The points a simulated rider sends on the way from the store to the customer, one every intervalMs at speedKmph.
 * Riders do not ride in a straight line, so the path goes along one street and then the other (latitude first, then
 * longitude), like a block of city streets. The first point is one step out of the store and the last is the door.
 */
export function drivingPath(from: Point, to: Point, speedKmph: number, intervalMs: number): Point[] {
  if (speedKmph <= 0 || intervalMs <= 0) {
    throw new Error('speed and interval must be positive');
  }
  const corner: Point = { latitude: to.latitude, longitude: from.longitude };
  const legs: [Point, Point][] = [
    [from, corner],
    [corner, to],
  ];
  const total = distanceMeters(from, corner) + distanceMeters(corner, to);
  const stepMeters = (speedKmph * 1000 * intervalMs) / 3_600_000;
  const steps = Math.max(1, Math.ceil(total / stepMeters));

  const points: Point[] = [];
  for (let i = 1; i <= steps; i++) {
    let along = Math.min(total, i * stepMeters);
    for (const [start, end] of legs) {
      const length = distanceMeters(start, end);
      if (along <= length || end === to) {
        const fraction = length === 0 ? 1 : Math.min(1, along / length);
        points.push({
          latitude: round(start.latitude + (end.latitude - start.latitude) * fraction),
          longitude: round(start.longitude + (end.longitude - start.longitude) * fraction),
        });
        break;
      }
      along -= length;
    }
  }
  return points;
}

/** About 1 cm, more than any phone's GPS gives, and keeps the JSON short. */
function round(degrees: number): number {
  return Math.round(degrees * 1e7) / 1e7;
}
