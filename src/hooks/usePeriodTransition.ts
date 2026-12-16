import { useState } from 'react';

export type SlideDirection = 'none' | 'next' | 'prev';

/**
 * Tracks chronological period changes (weeks/months) and returns a directional
 * CSS animation class and monotonic transition key without animating initial mount.
 */
export function usePeriodTransition(periodKey: string): {
  direction: SlideDirection;
  transitionKey: number;
  slideClass: string;
} {
  const [state, setState] = useState<{
    key: string;
    direction: SlideDirection;
    seq: number;
  }>({ key: periodKey, direction: 'none', seq: 0 });

  if (state.key !== periodKey) {
    const direction: SlideDirection =
      periodKey > state.key ? 'next' : periodKey < state.key ? 'prev' : 'none';
    setState({ key: periodKey, direction, seq: state.seq + 1 });
  }

  const slideClass =
    state.direction === 'next'
      ? 'animate-gcal-slide-next'
      : state.direction === 'prev'
        ? 'animate-gcal-slide-prev'
        : '';

  return {
    direction: state.direction,
    transitionKey: state.seq,
    slideClass,
  };
}

