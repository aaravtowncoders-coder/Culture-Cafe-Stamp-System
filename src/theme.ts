/**
 * Single Source of Truth Theme File for Culture Cafe
 * Brand Tagline: EAT • SIP • GATHER
 *
 * Every color, font family, and spacing token is defined here once so the cafe
 * owner can update them in a single place later.
 */

export const CULTURE_CAFE_THEME = {
  brand: {
    name: 'Culture Cafe',
    tagline: 'EAT • SIP • GATHER',
    cafeId: 'culture-cafe',
    timezone: 'Asia/Kolkata',
    logoPath: '/logo.svg',
  },
  colors: {
    terracotta: '#B5532A', // Primary brand surface, buttons, active tabs, filled stamps
    deepBrown: '#7B3519',  // Borders, pressed states, headings on cream
    cream: '#FBF3E6',      // Page background, card surfaces on terracotta
    sand: '#E6C9A0',       // Dividers, empty states, chart secondary accent
    inkBlack: '#141010',   // Large display text only
    bodyText: '#3A1F10',   // Body text on cream or white
    white: '#FFFFFF',      // Small text on terracotta, dashboard inner cards
    success: '#2F7D4F',    // Muted semantic success
    error: '#B3261E',      // Muted semantic error
    warning: '#B7791F',    // Muted semantic warning
  },
  fonts: {
    display: "'Bebas Neue', sans-serif",
    accent: "'Playfair Display', serif",
    body: "'DM Sans', sans-serif",
  },
  spacing: {
    minTapTarget: '48px',
    cardRadius: '16px',
    buttonRadius: '12px',
  },
  defaults: {
    stampsNeeded: 5,
    minimumSpend: 100,
    stampValidityDays: 15,
    rewardValidityDays: 15,
    maxStaffAccounts: 3,
    qrRotationSeconds: 60,
    maxPinAttempts: 5,
    pinLockoutMinutes: 15,
  },
} as const;

export type ThemeColors = typeof CULTURE_CAFE_THEME.colors;
