/**
 * Rota Design System v2, Emerald brand palette and on-dark glass tokens.
 * Derived from the Dribbble "E Employee" reference direction (mint surfaces,
 * deep-green anchors). Theme-aware values live on lightTheme/darkTheme in colors.ts;
 * these are the fixed, mode-independent brand constants (splash, hero art).
 */

export const emerald = {
  50: '#ECFDF5',
  100: '#D1FAE5',
  200: '#A7F3D0',
  300: '#6EE7B7',
  400: '#34D399',
  500: '#10B981',
  600: '#059669',
  700: '#047857',
  800: '#065F46',
  900: '#064E3B',
  950: '#022C22',
} as const;

/** Glass tokens for surfaces that always sit on a dark-green backdrop (splash, hero). */
export const glass = {
  fill: 'rgba(255,255,255,0.12)',
  fillStrong: 'rgba(255,255,255,0.20)',
  border: 'rgba(255,255,255,0.32)',
  borderSubtle: 'rgba(255,255,255,0.16)',
} as const;

/** Fixed colours for the animated brand splash (identical in light and dark mode). */
export const splash = {
  base: '#03231C',
  mid: '#064E3B',
  bottom: '#087F5B',
  white: '#FFFFFF',
} as const;

/** Text and glass recipe for content that always sits on the dark-green hero gradient. */
export const onHero = {
  text: '#FFFFFF',
  textMuted: 'rgba(236,253,245,0.82)',
  glassFill: 'rgba(255,255,255,0.10)',
  glassBorder: 'rgba(255,255,255,0.22)',
  glassSheen: ['rgba(255,255,255,0.22)', 'rgba(255,255,255,0)'],
  /** Redesign Onboarding banner (design-reference OnboardingGate). */
  textBody: 'rgba(255,255,255,0.88)',
  circleStrong: 'rgba(255,255,255,0.12)',
  circleSoft: 'rgba(255,255,255,0.10)',
} as const;

/** Flat logo tile (design-reference SignIn and Schedule headers); identical in light and dark. */
export const logoTile = {
  tile: '#12935F',
  ring: '#FFFFFF',
  hands: '#0B5E3E',
} as const;

/**
 * Official Google "G" mark colours. Fixed in both themes: the Google branding guidelines
 * require the multicolour mark to keep its exact colours on light and dark surfaces.
 */
export const googleBrand = {
  blue: '#4285F4',
  green: '#34A853',
  yellow: '#FBBC05',
  red: '#EA4335',
} as const;
