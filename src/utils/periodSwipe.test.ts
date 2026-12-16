import { describe, expect, it } from 'vitest';
import { resolvePeriodSwipeDirection } from './periodSwipe';

describe('resolvePeriodSwipeDirection', () => {
  it('returns "next" for a brisk leftward swipe', () => {
    expect(
      resolvePeriodSwipeDirection({
        dx: -72,
        dy: 8,
        elapsedMs: 220,
      })
    ).toBe('next');
  });

  it('returns "prev" for a brisk rightward swipe', () => {
    expect(
      resolvePeriodSwipeDirection({
        dx: 64,
        dy: -10,
        elapsedMs: 180,
      })
    ).toBe('prev');
  });

  it('ignores short taps and small jitters below the distance threshold', () => {
    expect(
      resolvePeriodSwipeDirection({
        dx: -32,
        dy: 0,
        elapsedMs: 120,
      })
    ).toBeNull();
  });

  it('ignores predominantly vertical or diagonal scrolls', () => {
    expect(
      resolvePeriodSwipeDirection({
        dx: 55,
        dy: 60,
        elapsedMs: 200,
      })
    ).toBeNull();
  });

  it('ignores slow drags that exceed the swipe duration window', () => {
    expect(
      resolvePeriodSwipeDirection({
        dx: -90,
        dy: 4,
        elapsedMs: 900,
      })
    ).toBeNull();
  });
});

