import { useId } from 'react';

const COLOURS = {
  red: { light: '#ff7a70', base: '#c4202f', dark: '#4d0710', stitch: '#f6e3c5' },
  white: { light: '#ffffff', base: '#e6e8e2', dark: '#7d877f', stitch: '#2f7a4d' },
};

/** A drawn cricket ball. Animate .ball-seam only: the light stays put, so it reads as rolling. */
export function CricketBall({ colour, className }) {
  const fill = useId();
  const { light, base, dark, stitch } = COLOURS[colour];
  return (
    <span className={className}>
      <svg viewBox="0 0 100 100">
        <defs>
          <radialGradient id={fill} cx="36%" cy="30%" r="75%">
            <stop offset="0" stopColor={light} />
            <stop offset="0.45" stopColor={base} />
            <stop offset="1" stopColor={dark} />
          </radialGradient>
        </defs>
        <circle cx="50" cy="50" r="50" fill={`url(#${fill})`} />
        <g className="ball-seam" fill="none" stroke={stitch}>
          <path d="M42 1.5Q54 50 42 98.5M58 1.5Q70 50 58 98.5" strokeWidth="1.6" />
          <path d="M37 3Q49 50 37 97M63 3Q75 50 63 97" strokeWidth="4" strokeDasharray="2 4" />
        </g>
        <ellipse cx="34" cy="24" rx="13" ry="8" fill="#fff" opacity="0.35" />
      </svg>
    </span>
  );
}
