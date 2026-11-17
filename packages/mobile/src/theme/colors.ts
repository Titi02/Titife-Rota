/**
 * Rota Design System — Color Tokens (v1.1)
 * Authority: docs/ROTA_DESIGN_SYSTEM.md Section 3 & Section 4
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

export interface ThemeTokens {
  mode: 'light' | 'dark';
  canvas: {
    background: string;
    subtle: string;
  };
  surface: {
    card: string;
    modal: string;
    inset: string;
    overlay: string;
  };
  border: {
    subtle: string;
    default: string;
    focused: string;
    error: string;
  };
  text: {
    primary: string;
    secondary: string;
    muted: string;
    placeholder: string;
    inverse: string;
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
    disabledBg: string;
    disabledText: string;
  };
  brand: {
    accent: string;
    subtleBg: string;
    subtleBorder: string;
    subtleText: string;
  };
  semantic: {
    success: SemanticStateColors;
    warning: SemanticStateColors;
    error: SemanticStateColors;
    info: SemanticStateColors;
    brand: SemanticStateColors;
    neutral: SemanticStateColors;
  };
}

export const lightTheme: ThemeTokens = {
  mode: 'light',
  canvas: {
    background: slate[50],  // #F8FAFC
    subtle: slate[100],     // #F1F5F9
  },
  surface: {
    card: '#FFFFFF',        // Pure White
    modal: '#FFFFFF',
    inset: slate[100],      // #F1F5F9
    overlay: 'rgba(15, 23, 42, 0.45)',
  },
  border: {
    subtle: slate[200],     // #E2E8F0 (Card border)
    default: slate[500],    // #64748B (Verified Accessible Input Border: 4.76:1)
    focused: indigo[600],   // #3748D0 (Active Focus Outline)
    error: '#B91C1C',       // Red 700
  },
  text: {
    primary: slate[900],    // #0F172A (16.51:1 on White)
    secondary: slate[600],  // #475569 (7.06:1 on White)
    muted: slate[500],      // #64748B (4.76:1 on White)
    placeholder: slate[400],// #94A3B8 (2.56:1 - Non-text / Inactive Caveat)
    inverse: '#FFFFFF',     // Pure White
  },
  action: {
    primaryBg: indigo[600],       // #3748D0
    primaryText: '#FFFFFF',       // Pure White
    primaryPressed: indigo[700],  // #2D39A8
    secondaryBg: slate[100],      // #F1F5F9
    secondaryPressed: slate[200], // #E2E8F0
    secondaryText: slate[900],    // #0F172A
    outlineBorder: slate[500],    // #64748B (>=3.0:1 boundary)
    outlinePressedBg: slate[100], // #F1F5F9
    outlineText: indigo[600],     // #3748D0
    destructiveBg: semantic.error.lightText, // #991B1B
    destructivePressed: '#7F1D1D',           // Red 900
    destructiveText: '#FFFFFF',
    disabledBg: slate[200],       // #E2E8F0
    disabledText: slate[400],     // #94A3B8
  },
  brand: {
    accent: indigo[600],
    subtleBg: indigo[50],
    subtleBorder: indigo[200],
    subtleText: indigo[700],
  },
  semantic: {
    success: {
      bg: semantic.success.lightBg,
      border: semantic.success.lightBorder,
      text: semantic.success.lightText,
    },
    warning: {
      bg: semantic.warning.lightBg,
      border: semantic.warning.lightBorder,
      text: semantic.warning.lightText,
    },
    error: {
      bg: semantic.error.lightBg,
      border: semantic.error.lightBorder,
      text: semantic.error.lightText,
    },
    info: {
      bg: semantic.info.lightBg,
      border: semantic.info.lightBorder,
      text: semantic.info.lightText,
    },
    brand: {
      bg: indigo[100],
      border: indigo[200],
      text: indigo[700],
    },
    neutral: {
      bg: slate[100],
      border: slate[200],
      text: slate[700],
    },
  },
};

export const darkTheme: ThemeTokens = {
  mode: 'dark',
  canvas: {
    background: slate[900], // #0F172A
    subtle: slate[950],     // #020617
  },
  surface: {
    card: slate[800],       // #1E293B
    modal: slate[800],      // #1E293B
    inset: slate[900],      // #0F172A
    overlay: 'rgba(2, 6, 23, 0.7)',
  },
  border: {
    subtle: slate[700],     // #334155 (Dark Card Border)
    default: slate[500],    // #64748B (Dark Input Border: 3.07:1 on #1E293B)
    focused: indigo[400],   // #818CF8 (Dark Focus Ring)
    error: '#F87171',       // Red 400
  },
  text: {
    primary: slate[50],     // #F8FAFC (15.75:1 on #0F172A)
    secondary: slate[300],  // #CBD5E1 (11.62:1 on #0F172A, 9.85:1 on #1E293B)
    muted: slate[400],      // #94A3B8 (6.96:1 on #0F172A, 5.71:1 on #1E293B)
    placeholder: slate[500],// #64748B (3.75:1 on #0F172A, 3.07:1 on #1E293B)
    inverse: slate[900],    // #0F172A
  },
  action: {
    primaryBg: indigo[400],       // #818CF8
    primaryText: slate[900],      // #0F172A (9.38:1 on #818CF8)
    primaryPressed: indigo[500],  // #4F46E5
    secondaryBg: slate[700],      // #334155
    secondaryPressed: slate[600], // #475569
    secondaryText: slate[50],     // #F8FAFC
    outlineBorder: slate[500],    // #64748B (3.07:1 on #1E293B)
    outlinePressedBg: slate[700], // #334155
    outlineText: indigo[400],     // #818CF8
    destructiveBg: semantic.error.darkText, // #F87171
    destructivePressed: '#EF4444',          // Red 500
    destructiveText: slate[900],            // #0F172A
    disabledBg: slate[800],       // #1E293B
    disabledText: slate[600],     // #475569
  },
  brand: {
    accent: indigo[400],
    subtleBg: indigo[950],
    subtleBorder: indigo[600],
    subtleText: indigo[400],
  },
  semantic: {
    success: {
      bg: semantic.success.darkBg,
      border: semantic.success.darkBorder,
      text: semantic.success.darkText,
    },
    warning: {
      bg: semantic.warning.darkBg,
      border: semantic.warning.darkBorder,
      text: semantic.warning.darkText,
    },
    error: {
      bg: semantic.error.darkBg,
      border: semantic.error.darkBorder,
      text: semantic.error.darkText,
    },
    info: {
      bg: semantic.info.darkBg,
      border: semantic.info.darkBorder,
      text: semantic.info.darkText,
    },
    brand: {
      bg: indigo[950],
      border: indigo[600],
      text: indigo[400],
    },
    neutral: {
      bg: slate[700],
      border: slate[600],
      text: slate[100],
    },
  },
};
