import React from 'react';
import { CULTURE_CAFE_THEME } from '../theme';

/**
 * Repeating SVG mandala/tile-pattern band in Terracotta (#B5532A),
 * Cream (#FBF3E6), and Deep Brown (#7B3519).
 * Used sparingly: thin band under header, top accent on cards, QR frame,
 * unlocked reward frame, and splash screen. Never placed behind text.
 */
export const MandalaPatternBand: React.FC<{
  className?: string;
  height?: number;
  variant?: 'header' | 'card';
}> = ({ className = '', height = 14, variant = 'header' }) => {
  const patternId = React.useId();
  return (
    <div
      className={`w-full overflow-hidden select-none pointer-events-none shrink-0 ${className}`}
      style={{ height: `${height}px` }}
      aria-hidden="true"
    >
      <svg
        width="100%"
        height={height}
        xmlns="http://www.w3.org/2000/svg"
        preserveAspectRatio="none"
      >
        <defs>
          <pattern
            id={patternId}
            x="0"
            y="0"
            width="36"
            height={height}
            patternUnits="userSpaceOnUse"
          >
            {/* Background fill */}
            <rect
              width="36"
              height={height}
              fill={
                variant === 'header'
                  ? CULTURE_CAFE_THEME.colors.deepBrown
                  : CULTURE_CAFE_THEME.colors.terracotta
              }
            />
            {/* Top & bottom hairline borders */}
            <line
              x1="0"
              y1="1"
              x2="36"
              y2="1"
              stroke={CULTURE_CAFE_THEME.colors.sand}
              strokeWidth="1"
            />
            <line
              x1="0"
              y1={height - 1}
              x2="36"
              y2={height - 1}
              stroke={CULTURE_CAFE_THEME.colors.sand}
              strokeWidth="1"
            />
            {/* Mandala Tile Petal Arch */}
            <path
              d={`M 2 ${height - 2} Q 18 0 34 ${height - 2}`}
              fill="none"
              stroke={CULTURE_CAFE_THEME.colors.cream}
              strokeWidth="1.6"
            />
            {/* Center Diamond Motif */}
            <polygon
              points={`18,3 22,${height / 2} 18,${height - 3} 14,${height / 2}`}
              fill={CULTURE_CAFE_THEME.colors.cream}
            />
            <circle
              cx="18"
              cy={height / 2}
              r="1.8"
              fill={CULTURE_CAFE_THEME.colors.terracotta}
            />
            {/* Corner Dots */}
            <circle
              cx="5"
              cy={height / 2}
              r="1.5"
              fill={CULTURE_CAFE_THEME.colors.sand}
            />
            <circle
              cx="31"
              cy={height / 2}
              r="1.5"
              fill={CULTURE_CAFE_THEME.colors.sand}
            />
          </pattern>
        </defs>
        <rect width="100%" height={height} fill={`url(#${patternId})`} />
      </svg>
    </div>
  );
};

/**
 * Ornate Mandala Frame for Customer QR Code and Unlocked Rewards.
 * Never places pattern behind text—creates a clean cream inner sanctuary.
 */
export const MandalaPatternFrame: React.FC<{
  children: React.ReactNode;
  className?: string;
}> = ({ children, className = '' }) => {
  return (
    <div
      className={`rounded-2xl border-2 border-[#7B3519] bg-[#B5532A] p-1.5 shadow-sm overflow-hidden ${className}`}
    >
      <MandalaPatternBand height={12} variant="header" className="rounded-t-xl" />
      <div className="bg-[#FBF3E6] border-x border-[#7B3519] p-4 sm:p-5">
        {children}
      </div>
      <MandalaPatternBand height={12} variant="header" className="rounded-b-xl" />
    </div>
  );
};

/**
 * Official Culture Cafe Circular Logo Component
 * Enforces logo rules: uses /logo.svg as-is, never stretched or recolored,
 * with clear space around it proportional to the height of the "C".
 */
export const CultureCafeLogo: React.FC<{
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}> = ({ size = 'sm', className = '' }) => {
  const dimensions =
    size === 'sm'
      ? 'w-10 h-10 p-0.5'
      : size === 'md'
      ? 'w-20 h-20 p-1.5'
      : 'w-28 h-28 sm:w-32 sm:h-32 p-2';

  return (
    <div
      className={`inline-flex items-center justify-center rounded-full shrink-0 select-none ${dimensions} ${className}`}
    >
      <img
        src={CULTURE_CAFE_THEME.brand.logoPath}
        alt="Culture Cafe — Eat • Sip • Gather"
        referrerPolicy="no-referrer"
        className="w-full h-full rounded-full object-contain block"
      />
    </div>
  );
};
