import { describe, expect, it } from 'vitest';
import { distanceMeters, drivingPath } from './route';

const STORE = { latitude: 12.9784, longitude: 77.6408 };
const HOME = { latitude: 12.9716, longitude: 77.6412 };

describe('distanceMeters', () => {
  it('measures the walkthrough store to home at about 757 m', () => {
    expect(distanceMeters(STORE, HOME)).toBeCloseTo(757, -1);
    expect(distanceMeters(HOME, HOME)).toBe(0);
  });
});

describe('drivingPath', () => {
  it('goes along one street then the other, in steps the rider covers in one interval, ending at the door', () => {
    const path = drivingPath(STORE, HOME, 20, 2000);
    const stepMeters = (20 * 1000 * 2) / 3600;

    expect(path.at(-1)).toEqual(HOME);
    // Down the latitude first, then across: the longitude stays the store's until the corner
    expect(path[0]?.longitude).toBe(STORE.longitude);
    const legs = distanceMeters(STORE, { latitude: HOME.latitude, longitude: STORE.longitude }) +
      distanceMeters({ latitude: HOME.latitude, longitude: STORE.longitude }, HOME);
    expect(path).toHaveLength(Math.ceil(legs / stepMeters));
    let from = STORE;
    for (const point of path) {
      expect(distanceMeters(from, point)).toBeLessThanOrEqual(stepMeters + 1);
      from = point;
    }
  });

  it('is shorter at a higher speed and refuses a speed of zero', () => {
    expect(drivingPath(STORE, HOME, 60, 2000).length).toBeLessThan(drivingPath(STORE, HOME, 20, 2000).length);
    expect(() => drivingPath(STORE, HOME, 0, 2000)).toThrow();
  });

  it('gives one point when the rider is already there', () => {
    expect(drivingPath(HOME, HOME, 20, 2000)).toEqual([HOME]);
  });
});
