/**
 * Rota Design System, Color Tokens (redesign)
 * Authority: REDESIGN_HANDOFF.md section 4 and design-reference/
 */

export const slate = {
  50: '#F8FAFC',  // Light Theme: Canvas Background
  100: '#F1F5F9', // Light Theme: Muted Surface / Row Hover
  200: '#E2E8F0', // Light Theme: Card Border, Table Dividers
  300: '#CBD5E1', // Light Theme: Secondary Component Borders
  400: '#94A3B8', // Light Theme: Placeholder Text / Dark Theme: Muted Text
  500: '#64748B', // Light Theme: Verified Input Border (4.76:1) / Captions
  600: '#475569', // Light Theme: Secondary Body Text (7.06:1)
  700: '#334155', // Dark Theme: Card Borders, Subdued Surface Dividers
  800: '#1E293B', // Dark Theme: Elevated Card & Surface Fill
  900: '#0F172A', // Light Theme: Primary Text (16.51:1) / Dark Theme: Canvas Background
  950: '#020617', // Dark Theme: Deep Canvas / High-Contrast Floor
} as const;

export const indigo = {
  50: '#EEF2FF',  // Light Theme: Active Row Fill, Info Background
  100: '#E0E7FF', // Light Theme: Info Chip Fill, Selected Tab Background
  200: '#C7D2FE', // Light Theme: Accent Border
  400: '#818CF8', // Dark Theme: Primary Accent / Button Background
  500: '#4F46E5', // Light Theme: Button Hover / Dark Theme: Button Active
  600: '#3748D0', // Light Theme: Primary Button Fill, Brand Anchor (7.00:1 text)
  700: '#2D39A8', // Light Theme: Button Pressed / Active State
  950: '#1E1B4B', // Dark Theme: Info Chip Fill, Deep Brand Accent
} as const;

export const semantic = {
  success: {
    lightBg: '#DCFCE7',     // Emerald 100
    lightBorder: '#86EFAC', // Emerald 300
    lightText: '#166534',   // Emerald 800 (6.27:1)
    darkBg: '#052E16',      // Emerald 950
    darkBorder: '#166534',  // Emerald 800
    darkText: '#4ADE80',    // Emerald 400 (8.44:1)
  },
  warning: {
    lightBg: '#FEF3C7',     // Amber 100
    lightBorder: '#FCD34D', // Amber 300
    lightText: '#92400E',   // Amber 800 (6.32:1)
    darkBg: '#451A03',      // Amber 950
    darkBorder: '#92400E',  // Amber 800
    darkText: '#FBBF24',    // Amber 400 (8.21:1)
  },
  error: {
    lightBg: '#FEE2E2',     // Red 100
    lightBorder: '#FCA5A5', // Red 300
    lightText: '#991B1B',   // Red 800 (6.64:1)
    darkBg: '#450A0A',      // Red 950
    darkBorder: '#991B1B',  // Red 800
    darkText: '#F87171',    // Red 400 (5.84:1)
  },
  info: {
    lightBg: '#E0E7FF',     // Indigo 100
    lightBorder: '#A5B4FC', // Indigo 300
    lightText: '#3748D0',   // Indigo 600 (7.00:1)
    darkBg: '#1E1B4B',      // Indigo 950
    darkBorder: '#3748D0',  // Indigo 600
    darkText: '#818CF8',    // Indigo 400 (5.76:1)
  },
} as const;


export interface SemanticStateColors {
  bg: string;
  border: string;
  text: string;
}

/** One tinted accent family: background, foreground text, and icon stroke or fill. */
export interface AccentFamily {
  bg: string;
  fg: string;
  icon: string;
  border: string;
}

export type AccentName = 'green' | 'blue' | 'amber' | 'amberAlt' | 'red' | 'purple' | 'pink';

/** Accent families in a stable order, used to hash free-form values (roles, names) to a tint. */
export const ACCENT_ROTATION: readonly AccentName[] = ['green', 'blue', 'amber', 'purple', 'pink', 'amberAlt'];

export interface ThemeTokens {
  mode: 'light' | 'dark';
  canvas: {
    background: string;
  };
  surface: {
    card: string;
    modal: string;
    inset: string;
    overlay: string;
    /** Segmented-control track, tab track. */
    sunken: string;
    /** Selected segment pill. */
    raised: string;
    /** Pressed and hover rows. */
    hover: string;
    /** Selected radio card or row fill. */
    selected: string;
  };
  border: {
    subtle: string;
    /** Accessible (SC 1.4.11) boundary for text fields and controls whose edge is the only affordance. */
    default: string;
    focused: string;
    error: string;
    /** Decorative card edges. */
    hairline: string;
    /** Circular icon buttons. */
    control: string;
    /** Outline buttons and unselected chips (decorative, label carries the affordance). */
    field: string;
    /** Empty states, pending avatars. */
    dashed: string;
    /** 3px focus halo around a focused field. */
    focusRing: string;
    /** Row dividers inside grouped lists. */
    divider: string;
    /** Unselected radio and check outline. */
    radio: string;
  };
  text: {
    primary: string;
    /** Form labels. */
    strong: string;
    secondary: string;
    /** Inactive tab labels. */
    tab: string;
    muted: string;
    placeholder: string;
    /** Days outside the current month in the calendar grid. */
    disabled: string;
  };
  action: {
    primaryBg: string;
    primaryText: string;
    primaryPressed: string;
    secondaryBg: string;
    secondaryPressed: string;
    secondaryText: string;
    outlineBorder: string;
    outlinePressedBg: string;
    outlineText: string;
    destructiveBg: string;
    destructivePressed: string;
    destructiveText: string;
    /** Links and text buttons. */
    link: string;
    linkPressed: string;
  };
  brand: {
    accent: string;
    subtleBg: string;
    subtleBorder: string;
    subtleText: string;
    /** Radio and check fills, selected borders, progress bars, logo tile. */
    bright: string;
    /** Secondary seat bar segment. */
    softBar: string;
  };
  semantic: {
    success: SemanticStateColors;
    warning: SemanticStateColors;
    error: SemanticStateColors;
    info: SemanticStateColors;
    brand: SemanticStateColors;
    neutral: SemanticStateColors;
  };
  /** Tinted families for avatars, icon tiles, status badges, role tags. */
  accents: Record<AccentName, AccentFamily>;
  /** Swap progress bars and the vertical timeline (design-reference Swaps, SwapDetail). */
  progress: {
    track: string;
    line: string;
    nowBg: string;
    waitBorder: string;
    /** Unmet rule dot in the Register checklist. */
    idleDot: string;
    pending: string;
    review: string;
    done: string;
    failed: string;
  };
  /** Switch track and knob (design-reference NotificationSettings). */
  switch: {
    onTrack: string;
    offTrack: string;
    knob: string;
  };
  /** Selected filter chip and Owner badge (dark fill in light mode, inverted in dark). */
  selectedChip: {
    bg: string;
    text: string;
  };
  /** Dark pill toast. */
  toast: {
    bg: string;
    text: string;
  };
  /** Fixed values that are the same in both themes. */
  fixed: {
    notificationDot: string;
    roleBarGreen: string;
    roleBarBlue: string;
    roleBarAmber: string;
    seatPending: string;
    /** Selected-day dot on the dark-green day pill. */
    onPrimaryDot: string;
  };
  /** Gradient used only by the Onboarding hero banner (splash colours live in brand.ts). */
  gradient: {
    hero: readonly [string, string, string];
  };
  /** Frosted floating tab bar recipe (section 4.4). */
  glass: {
    tint: 'light' | 'dark';
    intensity: number;
    fill: string;
    fillAndroid: string;
    border: string;
    sheen: readonly [string, string];
    shadow: string;
    shadowOpacity: number;
    innerRing: string;
  };
  /** Animated splash backdrop (design-reference Main / MainDark). */
  splash: {
    ringOuter: string;
    ringInner: string;
    halo: string;
    track: string;
    /** Swap mini-card icon stroke on the splash. */
    orangeIcon: string;
  };
  /** Shadow colours for the few elevated elements the design allows. */
  shadow: {
    card: string;
    fab: string;
    toast: string;
    activeTab: string;
    knob: string;
  };
  /** Welcome screen redesign tokens (light and dark). Authority: WELCOME_HANDOFF.md */
  welcome: WelcomeThemeTokens;
}

export interface WelcomeThemeTokens {
  canvasBg: string;
  photoDimOverlay?: string;
  topVeilStops: readonly [string, string, string];
  plantVeilStops: readonly [string, string, string];
  bottomGradientStops: readonly [string, string, string, string, string, string, string];
  sparkleStroke: string;
  wordmark: string;
  headlineLine1: string;
  headlineLine2: readonly [string, string];
  headlineLine2Solid: string;
  subheadline: string;
  glassCard: {
    bgStops: readonly [string, string, string];
    border: string;
    shadow: string;
    innerHighlight: string;
    text: string;
  };
  card1Tile: {
    bg: string;
    border: string;
    icon: string;
  };
  card2Tile: {
    gradient: readonly [string, string];
    icon: string;
  };
  card3Tile: {
    gradient: readonly [string, string];
    icon: string;
    streak: string;
  };
  primaryButton: {
    gradient: readonly [string, string, string];
    text: string;
    shadow: string;
    sheen: readonly [string, string];
  };
  outlineButton: {
    border: string;
    text: string;
    hoverBg: string;
  };
  inviteLink: string;
  logo: {
    gradient: readonly [string, string];
    shadow: string;
  };
}

/**
 * Redesign palette: solid mint canvas, white cards, dark-green pill actions.
 * Source: REDESIGN_HANDOFF.md section 4 and design-reference/.
 */
export const lightTheme: ThemeTokens = {
  mode: 'light',
  canvas: {
    background: '#F5FBF8',
  },
  surface: {
    card: '#FFFFFF',
    modal: '#FFFFFF',
    inset: '#F7FBF9',
    overlay: 'rgba(9, 30, 22, 0.5)',
    sunken: '#E6F2EC',
    raised: '#FFFFFF',
    hover: '#F2F8F5',
    selected: '#F0FAF5',
  },
  border: {
    subtle: '#E6EFEA',
    default: '#5F7F70',
    focused: '#12935F',
    error: '#B42318',
    hairline: '#E6EFEA',
    control: '#E1ECE6',
    field: '#D9E6DF',
    dashed: '#CFE3D8',
    focusRing: 'rgba(18, 147, 95, 0.16)',
    divider: '#EEF3F0',
    radio: '#B9CFC4',
  },
  text: {
    primary: '#0F2A1F',
    strong: '#2A3D34',
    secondary: '#4E5F57',
    tab: '#3F5249',
    muted: '#5A6B63',
    placeholder: '#7C8B84',
    disabled: '#B5C2BB',
  },
  action: {
    primaryBg: '#0F6E4A',
    primaryText: '#FFFFFF',
    primaryPressed: '#0B5238',
    secondaryBg: '#E3F5EC',
    secondaryPressed: '#DDF3E8',
    secondaryText: '#0B5E3E',
    outlineBorder: '#D9E6DF',
    outlinePressedBg: '#F2F8F5',
    outlineText: '#0F2A1F',
    destructiveBg: '#B42318',
    destructivePressed: '#912018',
    destructiveText: '#FFFFFF',
    link: '#0F6E4A',
    linkPressed: '#0B5238',
  },
  brand: {
    accent: '#0F6E4A',
    subtleBg: '#E3F5EC',
    subtleBorder: '#BFE3D0',
    subtleText: '#0B5E3E',
    bright: '#12935F',
    softBar: '#6CCB9E',
  },
  semantic: {
    success: { bg: '#E6F6EE', border: '#BFE3D0', text: '#0B5E3E' },
    warning: { bg: '#FEF3C7', border: '#FBE6B8', text: '#92400E' },
    error: { bg: '#FDECEC', border: '#F4C7C3', text: '#B42318' },
    info: { bg: '#E8F0FE', border: '#DCE8FD', text: '#1F4FA3' },
    brand: { bg: '#DDF3E8', border: '#BFE3D0', text: '#0B5E3E' },
    neutral: { bg: '#EEF3F0', border: '#D9E6DF', text: '#2A3D34' },
  },
  accents: {
    green: { bg: '#E6F6EE', fg: '#0B5E3E', icon: '#15925F', border: '#BFE3D0' },
    blue: { bg: '#E8F0FE', fg: '#1F4FA3', icon: '#2F6FDB', border: '#DCE8FD' },
    amber: { bg: '#FEF3C7', fg: '#92400E', icon: '#B7791F', border: '#FBE6B8' },
    amberAlt: { bg: '#FEF1E2', fg: '#8A4A0E', icon: '#B45F12', border: '#FBE6B8' },
    red: { bg: '#FDECEC', fg: '#B42318', icon: '#B42318', border: '#F4C7C3' },
    purple: { bg: '#F1ECFD', fg: '#5B3BB8', icon: '#7650D8', border: '#E1D8FA' },
    pink: { bg: '#FCE7F3', fg: '#9D174D', icon: '#9D174D', border: '#F7CDE3' },
  },
  progress: {
    track: '#E1ECE6',
    line: '#DCE8E1',
    nowBg: '#FFF4E5',
    waitBorder: '#C9D8D0',
    idleDot: '#D5E2DB',
    pending: '#E28A2B',
    review: '#2F6FDB',
    done: '#12935F',
    failed: '#D92D20',
  },
  switch: {
    onTrack: '#12935F',
    offTrack: '#C9D8D0',
    knob: '#FFFFFF',
  },
  selectedChip: {
    bg: '#0F2A1F',
    text: '#FFFFFF',
  },
  toast: {
    bg: '#0F2A1F',
    text: '#FFFFFF',
  },
  fixed: {
    notificationDot: '#D92D20',
    roleBarGreen: '#12935F',
    roleBarBlue: '#2F6FDB',
    roleBarAmber: '#E0A020',
    seatPending: '#F5B84B',
    onPrimaryDot: '#A7F3D0',
  },
  gradient: {
    hero: ['#0F6E4A', '#11804F', '#12935F'],
  },
  glass: {
    tint: 'light',
    intensity: 50,
    fill: 'rgba(255, 255, 255, 0.45)',
    fillAndroid: 'rgba(255, 255, 255, 0.90)',
    border: 'rgba(255, 255, 255, 0.85)',
    sheen: ['rgba(255, 255, 255, 0.55)', 'rgba(255, 255, 255, 0.15)'],
    shadow: '#064E3B',
    shadowOpacity: 0.16,
    innerRing: 'rgba(18, 147, 95, 0.10)',
  },
  splash: {
    ringOuter: '#E1F1E8',
    ringInner: '#DAEEE3',
    halo: '#E3F5EC',
    track: '#D9EEE3',
    orangeIcon: '#D9771E',
  },
  shadow: {
    card: '#064E3B',
    fab: '#0F6E4A',
    toast: '#06281C',
    activeTab: '#0F6E4A',
    knob: '#000000',
  },
  welcome: {
    canvasBg: '#F4F8F7',
    topVeilStops: ['rgba(244, 249, 247, 0.90)', 'rgba(244, 249, 247, 0.80)', 'rgba(244, 249, 247, 0.20)'],
    plantVeilStops: ['rgba(244, 249, 247, 0.92)', 'rgba(244, 249, 247, 0.85)', 'rgba(244, 249, 247, 0)'],
    bottomGradientStops: [
      'rgba(8, 109, 72, 0)',
      'rgba(10, 108, 72, 0.55)',
      'rgba(8, 109, 72, 0.97)',
      '#086D48',
      '#055A3E',
      '#044F38',
      '#044F38',
    ],
    sparkleStroke: '#17C27D',
    wordmark: '#06301F',
    headlineLine1: '#063C2A',
    headlineLine2: ['#0A7A4A', '#12A36B'],
    headlineLine2Solid: '#0E8A56',
    subheadline: '#2A3A35',
    glassCard: {
      bgStops: ['rgba(255, 255, 255, 0.76)', 'rgba(255, 255, 255, 0.42)', 'rgba(255, 255, 255, 0.52)'],
      border: 'rgba(255, 255, 255, 0.72)',
      shadow: 'rgba(6, 48, 32, 0.16)',
      innerHighlight: 'rgba(255, 255, 255, 0.55)',
      text: '#04281A',
    },
    card1Tile: {
      bg: '#E4F7EE',
      border: '#1BAF77',
      icon: '#12935F',
    },
    card2Tile: {
      gradient: ['#3AD39A', '#14A672'],
      icon: '#E6FBF2',
    },
    card3Tile: {
      gradient: ['#1FC287', '#0E9F68'],
      icon: '#E6FBF2',
      streak: 'rgba(255, 255, 255, 0.28)',
    },
    primaryButton: {
      gradient: ['#0FB06F', '#10BB76', '#0FAC6C'],
      text: '#FFFFFF',
      shadow: 'rgba(2, 50, 34, 0.28)',
      sheen: ['rgba(255, 255, 255, 0.14)', 'rgba(255, 255, 255, 0)'],
    },
    outlineButton: {
      border: '#FFFFFF',
      text: '#FFFFFF',
      hoverBg: 'rgba(255, 255, 255, 0.12)',
    },
    inviteLink: '#FFFFFF',
    logo: {
      gradient: ['#1DB878', '#0D9A61'],
      shadow: 'rgba(8, 100, 64, 0.25)',
    },
  },
};

export const darkTheme: ThemeTokens = {
  mode: 'dark',
  canvas: {
    background: '#0B1511',
  },
  surface: {
    card: '#14231C',
    modal: '#14231C',
    inset: '#182A22',
    overlay: 'rgba(9, 30, 22, 0.5)',
    sunken: '#16261F',
    raised: '#26402F',
    hover: '#1B3027',
    selected: '#143528',
  },
  border: {
    subtle: '#22352C',
    default: '#6F9585',
    focused: '#12935F',
    error: '#FF8A80',
    hairline: '#22352C',
    control: '#26392F',
    field: '#2E4439',
    dashed: '#355245',
    focusRing: 'rgba(18, 147, 95, 0.16)',
    divider: '#1E3027',
    radio: '#4A6357',
  },
  text: {
    primary: '#E8F3ED',
    strong: '#CFE0D6',
    secondary: '#A3B7AC',
    tab: '#A9BDB2',
    muted: '#8FA499',
    placeholder: '#7C9086',
    disabled: '#3C5247',
  },
  action: {
    primaryBg: '#0F6E4A',
    primaryText: '#FFFFFF',
    primaryPressed: '#0B5238',
    secondaryBg: '#123A2A',
    secondaryPressed: '#16302A',
    secondaryText: '#7FE0B0',
    outlineBorder: '#2E4439',
    outlinePressedBg: '#1B3027',
    outlineText: '#E8F3ED',
    destructiveBg: '#B42318',
    destructivePressed: '#912018',
    destructiveText: '#FFFFFF',
    link: '#4FD39A',
    linkPressed: '#7FE0B0',
  },
  brand: {
    accent: '#4FD39A',
    subtleBg: '#123A2A',
    subtleBorder: '#2E6B52',
    subtleText: '#7FE0B0',
    bright: '#12935F',
    softBar: '#6CCB9E',
  },
  semantic: {
    success: { bg: '#123A2A', border: '#2E6B52', text: '#7FE0B0' },
    warning: { bg: '#3A2B0C', border: '#4A3510', text: '#F5C26B' },
    error: { bg: '#3F1714', border: '#7A2A25', text: '#FF8A80' },
    info: { bg: '#14284A', border: '#1B3560', text: '#8DB4F5' },
    brand: { bg: '#123A2A', border: '#2E6B52', text: '#7FE0B0' },
    neutral: { bg: '#22352C', border: '#2E4439', text: '#CFE0D6' },
  },
  accents: {
    green: { bg: '#123A2A', fg: '#7FE0B0', icon: '#4FD39A', border: '#2E6B52' },
    blue: { bg: '#14284A', fg: '#8DB4F5', icon: '#6FA0F0', border: '#1B3560' },
    amber: { bg: '#3A2B0C', fg: '#F5C26B', icon: '#B7791F', border: '#4A3510' },
    amberAlt: { bg: '#3A2410', fg: '#F2B77A', icon: '#F0A860', border: '#4A3510' },
    red: { bg: '#3F1714', fg: '#FF8A80', icon: '#B42318', border: '#7A2A25' },
    purple: { bg: '#2A2150', fg: '#C0ABFA', icon: '#B39BF5', border: '#3A2F6A' },
    pink: { bg: '#3F1730', fg: '#F59BC8', icon: '#F59BC8', border: '#5A2445' },
  },
  progress: {
    track: '#2A3F34',
    line: '#2A3F34',
    nowBg: '#3A2410',
    waitBorder: '#C9D8D0',
    idleDot: '#3A5144',
    pending: '#E28A2B',
    review: '#2F6FDB',
    done: '#12935F',
    failed: '#D92D20',
  },
  switch: {
    onTrack: '#12935F',
    offTrack: '#C9D8D0',
    knob: '#14231C',
  },
  selectedChip: {
    bg: '#E8F3ED',
    text: '#0B1511',
  },
  toast: {
    bg: '#E8F3ED',
    text: '#0B1511',
  },
  fixed: {
    notificationDot: '#D92D20',
    roleBarGreen: '#12935F',
    roleBarBlue: '#2F6FDB',
    roleBarAmber: '#E0A020',
    seatPending: '#F5B84B',
    onPrimaryDot: '#A7F3D0',
  },
  gradient: {
    hero: ['#0F6E4A', '#11804F', '#12935F'],
  },
  glass: {
    tint: 'dark',
    intensity: 50,
    fill: 'rgba(20, 35, 28, 0.55)',
    fillAndroid: 'rgba(20, 35, 28, 0.92)',
    border: 'rgba(255, 255, 255, 0.14)',
    sheen: ['rgba(255, 255, 255, 0.10)', 'rgba(255, 255, 255, 0.02)'],
    shadow: '#000000',
    shadowOpacity: 0.45,
    innerRing: 'rgba(255, 255, 255, 0)',
  },
  splash: {
    ringOuter: '#1B2D25',
    ringInner: '#1F342A',
    halo: '#0F2D22',
    track: '#2A4538',
    orangeIcon: '#D9771E',
  },
  shadow: {
    card: '#000000',
    fab: '#0F6E4A',
    toast: '#000000',
    activeTab: '#0F6E4A',
    knob: '#000000',
  },
  welcome: {
    canvasBg: '#0B1511',
    photoDimOverlay: 'rgba(0, 0, 0, 0.22)',
    topVeilStops: ['rgba(11, 21, 17, 0.90)', 'rgba(11, 21, 17, 0.80)', 'rgba(11, 21, 17, 0.20)'],
    plantVeilStops: ['rgba(11, 21, 17, 0.92)', 'rgba(11, 21, 17, 0.85)', 'rgba(11, 21, 17, 0)'],
    bottomGradientStops: [
      'rgba(8, 109, 72, 0)',
      'rgba(10, 108, 72, 0.55)',
      'rgba(8, 109, 72, 0.97)',
      '#086D48',
      '#055A3E',
      '#044F38',
      '#044F38',
    ],
    sparkleStroke: '#17C27D',
    wordmark: '#E8F3ED',
    headlineLine1: '#E8F3ED',
    headlineLine2: ['#3FCB92', '#6FE0B1'],
    headlineLine2Solid: '#4FD39A',
    subheadline: '#B5C8BE',
    glassCard: {
      bgStops: ['rgba(255, 255, 255, 0.22)', 'rgba(255, 255, 255, 0.08)', 'rgba(255, 255, 255, 0.12)'],
      border: 'rgba(255, 255, 255, 0.34)',
      shadow: 'rgba(0, 0, 0, 0.35)',
      innerHighlight: 'rgba(255, 255, 255, 0.55)',
      text: '#E8F3ED',
    },
    card1Tile: {
      bg: '#123A2A',
      border: '#2FCB8E',
      icon: '#4FD39A',
    },
    card2Tile: {
      gradient: ['#3AD39A', '#14A672'],
      icon: '#E6FBF2',
    },
    card3Tile: {
      gradient: ['#1FC287', '#0E9F68'],
      icon: '#E6FBF2',
      streak: 'rgba(255, 255, 255, 0.28)',
    },
    primaryButton: {
      gradient: ['#0FB06F', '#10BB76', '#0FAC6C'],
      text: '#FFFFFF',
      shadow: 'rgba(2, 50, 34, 0.28)',
      sheen: ['rgba(255, 255, 255, 0.14)', 'rgba(255, 255, 255, 0)'],
    },
    outlineButton: {
      border: '#FFFFFF',
      text: '#FFFFFF',
      hoverBg: 'rgba(255, 255, 255, 0.12)',
    },
    inviteLink: '#FFFFFF',
    logo: {
      gradient: ['#1DB878', '#0D9A61'],
      shadow: 'rgba(8, 100, 64, 0.25)',
    },
  },
};

/** Stable hash of a free-form role name into one of the three shift role bar colours. */
export function roleBarColor(role: string, theme: ThemeTokens): string {
  const bars = [theme.fixed.roleBarGreen, theme.fixed.roleBarBlue, theme.fixed.roleBarAmber];
  let hash = 0;
  for (let i = 0; i < role.length; i += 1) {
    hash = (hash * 31 + role.charCodeAt(i)) | 0;
  }
  return bars[Math.abs(hash) % bars.length];
}

/** Stable hash of a free-form value (for example a role name) into an accent family. */
export function accentForKey(key: string): AccentName {
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) | 0;
  }
  return ACCENT_ROTATION[Math.abs(hash) % ACCENT_ROTATION.length];
}
