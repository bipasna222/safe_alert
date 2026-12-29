import { classifyDeviceFix, distanceMeters, formatCoordinates, formatDistance, isNearNepal, isPoorAccuracy, isValidCoordinate, KATHMANDU, offsetMeters } from './geo';

describe('geo', () => {
  it('measures distance (Kathmandu → Pokhara is about 140 km)', () => {
    const pokhara = { latitude: 28.2096, longitude: 83.9856 };
    expect(distanceMeters(KATHMANDU, pokhara) / 1000).toBeCloseTo(144, -1);
    expect(distanceMeters(KATHMANDU, KATHMANDU)).toBe(0);
  });

  it('offsets a point by metres in both axes', () => {
    const moved = offsetMeters(KATHMANDU, 100, -50);
    expect(distanceMeters(KATHMANDU, moved)).toBeCloseTo(Math.hypot(100, 50), 0);
    expect(moved.latitude).toBeGreaterThan(KATHMANDU.latitude);
    expect(moved.longitude).toBeLessThan(KATHMANDU.longitude);
  });

  it('validates coordinates and recognises Nepal', () => {
    expect(isValidCoordinate({ latitude: 91, longitude: 0 })).toBe(false);
    expect(isValidCoordinate({ latitude: 0, longitude: 181 })).toBe(false);
    expect(isValidCoordinate({ latitude: Number.NaN, longitude: 0 })).toBe(false);
    expect(isNearNepal(KATHMANDU)).toBe(true);
    expect(isNearNepal({ latitude: 51.5, longitude: -0.12 })).toBe(false);
  });

  it('formats distances and coordinates', () => {
    // Rounded to 10 m: finer precision would overstate what GPS can tell.
    expect(formatDistance(42.4)).toBe('40 m');
    expect(formatDistance(1530)).toBe('1.5 km');
    expect(formatCoordinates({ latitude: 27.717248, longitude: 85.323961 })).toBe('27.71725, 85.32396');
  });

  it('classifies device fixes: coarse permission or poor accuracy means "network"', () => {
    expect(classifyDeviceFix({ accuracyMeters: 8 })).toBe('gps');
    expect(classifyDeviceFix({ accuracyMeters: 8, coarsePermission: true })).toBe('network');
    expect(classifyDeviceFix({ accuracyMeters: 900 })).toBe('network');
    expect(isPoorAccuracy(150)).toBe(true);
    expect(isPoorAccuracy(20)).toBe(false);
    expect(isPoorAccuracy(null)).toBe(false);
  });
});
