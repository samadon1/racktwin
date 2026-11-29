import { useEffect, useRef, useState } from 'react';
import type { DeploymentVerdictType, RackImpact } from '../../../src/types';

export type Tone = 'nominal' | 'warn' | 'crit';

export const TONE_COLOR: Record<Tone, string> = {
  nominal: '#16a34a',
  warn: '#dd7a00',
  crit: '#ff3b30',
};

export const VERDICT_LABEL: Record<DeploymentVerdictType, string> = {
  SHIP: 'CLEAR TO SHIP',
  CAUTION: 'CAUTION',
  HOLD_DEPLOY: 'HOLD DEPLOY',
};

export const verdictTone = (v: DeploymentVerdictType): Tone =>
  v === 'HOLD_DEPLOY' ? 'crit' : v === 'CAUTION' ? 'warn' : 'nominal';

export const severityTone = (s: RackImpact['severity'] | undefined): Tone =>
  s === 'critical' ? 'crit' : s === 'warning' ? 'warn' : 'nominal';

export const isLiveUrl = (url: string | undefined): boolean =>
  Boolean(url && /^https?:\/\//.test(url));

export const signed = (n: number): string => `${n > 0 ? '+' : ''}${n}`;

/**
 * Eases a displayed number toward its target, so a verdict change reads as a change and not
 * a jump cut. Honours the reduced-motion setting by snapping.
 */
export function useTween(target: number, ms = 650): number {
  const [shown, setShown] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    const start = from.current;
    if (start === target) return;
    const still =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (still) {
      from.current = target;
      setShown(target);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / ms);
      const eased = 1 - Math.pow(1 - k, 3);
      const value = start + (target - start) * eased;
      from.current = value;
      setShown(value);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return shown;
}
