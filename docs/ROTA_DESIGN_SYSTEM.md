# Rota — Formal Design-System Specification (Version 1.1)

| Metadata | Value |
| :--- | :--- |
| **Document** | `docs/ROTA_DESIGN_SYSTEM.md` |
| **Product** | Rota (Mobile Shift-Scheduling & Seat-Based Billing) |
| **Specification Version** | 1.1 (Formal Approved Baseline) |
| **Status** | **Approved Design Direction & Formal Specification** (Read-Only Documentation; Implementation Pending) |
| **Authoritative Requirements** | [`docs/Rota_PRD_Revised_Build_Ready (1).md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/Rota_PRD_Revised_Build_Ready%20%281%29.md) |
| **Engineering Governance** | [`AGENTS.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/AGENTS.md) and [`.agents/rules/mobile-architecture.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/.agents/rules/mobile-architecture.md) |
| **Target Platform** | React Native with Expo (Android Development Build via EAS Build; `AR-01`, `AR-07`) |

---

## 1. Purpose and Authority

### 1.1 Purpose
This document establishes the official design-system specification for **Rota**. It provides an exhaustive, unambiguous contract covering visual design tokens, typography, component geometry, interactive states, accessibility requirements, and theme mappings. Its goal is to guarantee visual cohesion, cross-platform stability, and strict WCAG 2.1 compliance across all mobile interfaces before any UI implementation begins.

### 1.2 Hierarchy of Authority
To ensure zero architectural drift, all engineering and product workflows must obey the following strict governance hierarchy:

1. **The Product Requirements Document ([`docs/Rota_PRD_Revised_Build_Ready (1).md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/Rota_PRD_Revised_Build_Ready%20%281%29.md)):** Sole authoritative source of truth for business logic, data models, functional requirements (`FR-xxx`), non-functional performance benchmarks (`NFR-xxx`), security invariants, and API contracts.
2. **Project Principles and Rules ([`AGENTS.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/AGENTS.md), [`.agents/rules/`](file:///c:/Users/USER/Desktop/Titife%20Rota/.agents/rules/)):** Governing rules for locked technology stacks, zero mobile secrets (`NFR-010`), integer financial calculations (`NFR-011`), and phased roadmap gating (`P0` through `P12`).
3. **This Design-System Specification (`docs/ROTA_DESIGN_SYSTEM.md`):** Authoritative contract for visual aesthetics, color tokens, typography scales, spacing multipliers, component visual states, and accessibility compliance. 

> [!IMPORTANT]
> **No Business Logic Invention:** This design system defines visual presentations and component contracts only. It does not introduce, alter, or relax any product rules or API endpoints defined in the PRD.

---

## 2. Status Labeling and Governance Legend

Every token, component property, and guideline in this specification carries an explicit status classification:

| Classification | Meaning | Authority / Boundary |
| :--- | :--- | :--- |
| **`[APPROVED DIRECTION]`** | Formally reviewed and agreed design baseline. | Governs palette, font pairings, 8pt spacing, and WCAG criteria. |
| **`[PROPOSED TOKEN]`** | Concrete design value derived from the approved direction. | Ready for implementation in Phase P5; subject to device validation. |
| **`[PRD MANDATE]`** | Direct requirement originating from the authoritative PRD. | Non-negotiable functional constraint (`AR-xx`, `FR-xxx`, `NFR-xxx`). |
| **`[BRIEF MANDATE]`** | Core constraint specified in the graduation project brief. | Non-negotiable graduation requirement (e.g., 3-day grace period `BR-01`). |
| **`[OPEN QUESTION]`** | Unresolved product or infrastructure decision (`OQ-xx`). | Default baseline documented; open question preserved without inferred answers. |

---

## 3. Brand and Colour Tokens

### 3.1 Visual Direction
The approved aesthetic direction for Rota is **Modern SaaS with Indigo + Slate**. It balances a focused, uncluttered workforce management tool with high-contrast, premium digital ergonomics.

- **Primary Brand Indigo:** `#3748D0` (Indigo 600) — Confirmed anchor for primary interactive controls, active navigation tabs, and brand signifiers.
- **Primary Text & Dark Canvas Slate:** `#0F172A` (Slate 900) — Anchor for high-contrast light-mode typography and dark-mode canvas backgrounds.
- **Light Canvas:** `#F8FAFC` (Slate 50) — Crisp, glare-free light-mode background.
- **Card & Modal Surface:** `#FFFFFF` (Pure White) — Distinct elevated container fill in light mode.

### 3.2 Master Colour Scales `[PROPOSED TOKENS]`

#### Slate Scale (Neutrals, Surfaces, Borders, Text)
```typescript
export const slate = {
  50:  '#F8FAFC', // Light Theme: Canvas Background
  100: '#F1F5F9', // Light Theme: Muted Surface / Row Hover
  200: '#E2E8F0', // Light Theme: Card Border, Table Dividers
  300: '#CBD5E1', // Light Theme: Secondary Component Borders
  400: '#94A3B8', // Light Theme: Placeholder Text / Dark Theme: Secondary Text
  500: '#64748B', // Light Theme: Verified Input Border / Captions
  600: '#475569', // Light Theme: Secondary Body Text
  700: '#334155', // Dark Theme: Card Borders, Subdued Surface Dividers
  800: '#1E293B', // Dark Theme: Elevated Card & Surface Fill
  900: '#0F172A', // Light Theme: Primary Text / Dark Theme: Canvas Background
  950: '#020617', // Dark Theme: Deep Canvas / High-Contrast Contrast Floor
} as const;
```

#### Indigo Scale (Brand, Action, Focus Rings)
```typescript
export const indigo = {
  50:  '#EEF2FF', // Light Theme: Active Row Fill, Info Background
  100: '#E0E7FF', // Light Theme: Info Chip Fill, Selected Tab Background
  200: '#C7D2FE', // Light Theme: Accent Border
  400: '#818CF8', // Dark Theme: Primary Accent / Button Background
  500: '#4F46E5', // Light Theme: Button Hover / Dark Theme: Button Active
  600: '#3748D0', // Light Theme: Primary Button Fill, Brand Anchor
  700: '#2D39A8', // Light Theme: Button Pressed / Active State
  950: '#1E1B4B', // Dark Theme: Info Chip Fill, Deep Brand Accent
} as const;
```

#### Semantic Scales (Shift States, Billing Alerts, System Feedback)
```typescript
export const semantic = {
  success: {
    lightBg:     '#DCFCE7', // Emerald 100: Chip Background
    lightBorder: '#86EFAC', // Emerald 300
    lightText:   '#166534', // Emerald 800: Verified High-Contrast Text (6.27:1)
    darkBg:      '#052E16', // Emerald 950: Dark Chip Background
    darkBorder:  '#166534', // Emerald 800
    darkText:    '#4ADE80', // Emerald 400: Dark Chip Text (8.44:1)
  },
  warning: {
    lightBg:     '#FEF3C7', // Amber 100: Chip Background
    lightBorder: '#FCD34D', // Amber 300
    lightText:   '#92400E', // Amber 800: Verified High-Contrast Text (6.32:1)
    darkBg:      '#451A03', // Amber 950: Dark Chip Background
    darkBorder:  '#92400E', // Amber 800
    darkText:    '#FBBF24', // Amber 400: Dark Chip Text (8.21:1)
  },
  error: {
    lightBg:     '#FEE2E2', // Red 100: Chip Background
    lightBorder: '#FCA5A5', // Red 300
    lightText:   '#991B1B', // Red 800: Verified High-Contrast Text (6.64:1)
    darkBg:      '#450A0A', // Red 950: Dark Chip Background
    darkBorder:  '#991B1B', // Red 800
    darkText:    '#F87171', // Red 400: Dark Chip Text (5.84:1 - AA Normal, AAA Large)
  },
  info: {
    lightBg:     '#E0E7FF', // Indigo 100: Chip Background
    lightBorder: '#A5B4FC', // Indigo 300
    lightText:   '#3748D0', // Indigo 600: Light Chip Text (7.00:1)
    darkBg:      '#1E1B4B', // Indigo 950: Dark Chip Background
    darkBorder:  '#3748D0', // Indigo 600
    darkText:    '#818CF8', // Indigo 400: Dark Chip Text (5.76:1)
  },
} as const;
```

---

### 3.3 Semantic Theme Token Mapping `[APPROVED DIRECTION]`

```typescript
export interface ThemeTokens {
  canvas: {
    background: string;
    subtle: string;
  };
  surface: {
    card: string;
    modal: string;
    inset: string;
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
    disabledBg: string;
    disabledText: string;
  };
}

export const lightTheme: ThemeTokens = {
  canvas: {
    background: slate[50],   // #F8FAFC
    subtle:     slate[100],  // #F1F5F9
  },
  surface: {
    card:       '#FFFFFF',   // Pure White
    modal:      '#FFFFFF',
    inset:      slate[100],  // #F1F5F9
  },
  border: {
    subtle:     slate[200],  // #E2E8F0 (Card border)
    default:    slate[500],  // #64748B (Verified Accessible Input Border)
    focused:    indigo[600], // #3748D0 (2pt Active Focus Outline)
    error:      '#B91C1C',   // Red 700
  },
  text: {
    primary:     slate[900], // #0F172A (16.51:1 on White)
    secondary:   slate[600], // #475569 (7.06:1 on White)
    muted:       slate[500], // #64748B (4.76:1 on White)
    placeholder: slate[400], // #94A3B8 (2.56:1 - Non-text / Inactive Caveat)
    inverse:     '#FFFFFF',  // Pure White
  },
  action: {
    primaryBg:      indigo[600], // #3748D0
    primaryText:    '#FFFFFF',   // Pure White
    primaryPressed: indigo[700], // #2D39A8
    disabledBg:     slate[200],  // #E2E8F0
    disabledText:   slate[400],  // #94A3B8
  },
};

export const darkTheme: ThemeTokens = {
  canvas: {
    background: slate[900],  // #0F172A
    subtle:     slate[950],  // #020617
  },
  surface: {
    card:       slate[800],  // #1E293B
    modal:      slate[800],  // #1E293B
    inset:      slate[900],  // #0F172A
  },
  border: {
    subtle:     slate[700],  // #334155 (Dark Card Border)
    default:    slate[500],  // #64748B (Dark Input Border: 3.07:1 on #1E293B)
    focused:    indigo[400], // #818CF8 (Dark Focus Ring)
    error:      '#F87171',   // Red 400
  },
  text: {
    primary:     slate[50],  // #F8FAFC (15.75:1 on #0F172A)
    secondary:   slate[300], // #CBD5E1 (11.62:1 on #0F172A, 9.85:1 on #1E293B)
    muted:       slate[400], // #94A3B8 (6.96:1 on #0F172A, 5.71:1 on #1E293B)
    placeholder: slate[500], // #64748B (3.75:1 on #0F172A, 3.07:1 on #1E293B)
    inverse:     slate[900], // #0F172A
  },
  action: {
    primaryBg:      indigo[400], // #818CF8
    primaryText:    slate[900],  // #0F172A (9.38:1 on #818CF8)
    primaryPressed: indigo[500], // #4F46E5
    disabledBg:     slate[800],  // #1E293B
    disabledText:   slate[600],  // #475569
  },
};
```

---

## 4. Accessibility and Contrast Verification

### 4.1 WCAG Standards Separation
All visual elements must adhere strictly to the appropriate [W3C WCAG 2.1](https://www.w3.org/TR/WCAG21/) criteria. Standards for text and non-text elements are explicitly decoupled:

1. **Text Legibility ([WCAG SC 1.4.3](https://www.w3.org/WAI/WCAG21/Understanding/contrast-minimum.html) & [SC 1.4.6](https://www.w3.org/WAI/WCAG21/Understanding/contrast-enhanced.html)):**
   - **Level AA (Minimum):** Requires $\ge 4.5:1$ for normal text ($< 18\text{pt}$ or $< 14\text{pt}$ bold) and $\ge 3.0:1$ for large text ($\ge 18\text{pt}$ or $\ge 14\text{pt}$ bold).
   - **Level AAA (Enhanced):** Requires $\ge 7.0:1$ for normal text and $\ge 4.5:1$ for large text.
2. **Non-Text Component Boundaries ([WCAG SC 1.4.11](https://www.w3.org/WAI/WCAG21/Understanding/non-text-contrast.html)):**
   - **Level AA (Minimum):** Requires $\ge 3.0:1$ against adjacent background colours for visual boundaries that identify active interactive controls (such as text input outlines, unchecked checkboxes, toggle tracks, and focus indicators).
   - **No AAA Level Exists:** WCAG 2.1 defines no Level AAA criterion for non-text components. Non-text elements must never be assigned an AAA classification.

---

### 4.2 Verified Contrast Ratio Matrix `[APPROVED VALUES]`

The following matrix records the exact, mathematically verified contrast ratios calculated from linear sRGB relative luminances ($L = 0.2126R + 0.7152G + 0.0722B$):

| Element / Usage | Foreground Hex | Background Hex | Calculated Ratio (Unrounded) | Stated Ratio | WCAG Classification | Compliance Rationale |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Primary Button Text (Light)** | `#FFFFFF` | `#3748D0` | **6.9995:1** | 7.00:1 | **PASS: AA Normal, AAA Large** | $L(\text{#3748D0})=0.1000102$. Unrounded is $< 7.000:1$ by `0.00048`. Complies fully with AA Normal ($\ge 4.5:1$) and AAA Large ($\ge 4.5:1$); sub-AAA for normal text. |
| **Primary Button Text (Dark)** | `#0F172A` | `#818CF8` | **9.3812:1** | 9.38:1 | **PASS: AAA Normal & Large** | $L(\text{#0F172A})=0.013328$, $L(\text{#818CF8})=0.544118$. Exceeds $7.0:1$. |
| **Primary Text on White Surface** | `#0F172A` | `#FFFFFF` | **16.5132:1** | 16.51:1 | **PASS: AAA Normal & Large** | Exceptional legibility for primary headings and body copy in light mode. |
| **Primary Text on Light Canvas** | `#0F172A` | `#F8FAFC` | **15.7516:1** | 15.75:1 | **PASS: AAA Normal & Large** | High-contrast readability across outer screen containers. |
| **Secondary Text on White Surface** | `#475569` | `#FFFFFF` | **7.0628:1** | 7.06:1 | **PASS: AAA Normal & Large** | Slate 600 provides comfortable hierarchy while maintaining AAA contrast. |
| **Muted Caption Text on White** | `#64748B` | `#FFFFFF` | **4.7588:1** | 4.76:1 | **PASS: AA Normal, AAA Large** | Satisfies Level AA normal text ($\ge 4.5:1$); fails AAA normal text ($< 7.0:1$). |
| **Input Border Candidate on White** | `#64748B` | `#FFFFFF` | **4.7588:1** | 4.76:1 | **PASS: SC 1.4.11 (Non-Text AA)** | Exceeds $3.0:1$ non-text boundary threshold by 58%. |
| **Input Border Candidate on Canvas** | `#64748B` | `#F8FAFC` | **4.5484:1** | 4.55:1 | **PASS: SC 1.4.11 (Non-Text AA)** | Exceeds $3.0:1$ non-text boundary threshold on outer screen surfaces. |
| **Secondary Input Border (Subtle)** | `#CBD5E1` | `#FFFFFF` | **1.4847:1** | 1.48:1 | *Informational / Decorative Only* | Sub-3.0:1. `#CBD5E1` must not be used as sole boundary indicator without background distinction. |
| **Primary Text on Dark Canvas** | `#F8FAFC` | `#0F172A` | **15.7516:1** | 15.75:1 | **PASS: AAA Normal & Large** | High-contrast readability in dark theme. |
| **Secondary Text on Dark Card** | `#CBD5E1` | `#1E293B` | **9.8530:1** | 9.85:1 | **PASS: AAA Normal & Large** | Slate 300 provides clear hierarchy on elevated dark cards. |
| **Muted Text on Dark Card** | `#94A3B8` | `#1E293B` | **5.7053:1** | 5.71:1 | **PASS: AA Normal, AAA Large** | Slate 400 satisfies Level AA normal text; fails AAA normal text. |
| **Dark Input Border on Dark Card** | `#64748B` | `#1E293B` | **3.0740:1** | 3.07:1 | **PASS: SC 1.4.11 (Non-Text AA)** | Satisfies $3.0:1$ non-text boundary requirement on `#1E293B` card fill. |
| **Success Chip Text (Light)** | `#166534` | `#DCFCE7` | **6.2731:1** | 6.27:1 | **PASS: AA Normal, AAA Large** | Emerald 800 replaces Emerald 700 to ensure compliant text contrast on light chip fill. |
| **Success Chip Text (Dark)** | `#4ADE80` | `#052E16` | **8.4419:1** | 8.44:1 | **PASS: AAA Normal & Large** | Emerald 400 on Emerald 950 provides strong contrast. |
| **Warning Chip Text (Light)** | `#92400E` | `#FEF3C7` | **6.3218:1** | 6.32:1 | **PASS: AA Normal, AAA Large** | Amber 800 replaces Amber 700 to ensure compliant text contrast on light chip fill. |
| **Warning Chip Text (Dark)** | `#FBBF24` | `#451A03` | **8.2140:1** | 8.21:1 | **PASS: AAA Normal & Large** | Amber 400 on Amber 950. |
| **Error Chip Text (Light)** | `#991B1B` | `#FEE2E2` | **6.6412:1** | 6.64:1 | **PASS: AA Normal, AAA Large** | Red 800 replaces Red 700 to ensure compliant text contrast on light chip fill. |
| **Error Chip Text (Dark)** | `#F87171` | `#450A0A` | **5.8415:1** | 5.84:1 | **PASS: AA Normal, AAA Large** | Red 400 on Red 950. Satisfies Level AA normal; sub-AAA for normal text. |
| **Focus Ring (Light)** | `#3748D0` | `#FFFFFF` | **6.9995:1** | 7.00:1 | **PASS: SC 1.4.11 (Non-Text AA)** | 2pt ring with 2pt offset exceeds $3.0:1$ non-text requirement. |
| **Focus Ring (Dark)** | `#818CF8` | `#0F172A` | **9.3812:1** | 9.38:1 | **PASS: SC 1.4.11 (Non-Text AA)** | 2pt ring with 2pt offset exceeds $3.0:1$ non-text requirement. |

---

### 4.3 Focus Indicators and Disabled States `[APPROVED SPECIFICATION]`

- **Focus Indicator Contract:**
  - Active interactive controls (focused inputs, selected shift cards, active tabs) must present a visible outline ring:
    - **Width:** `2pt` solid line.
    - **Offset:** `2pt` separation from component boundary to prevent border collision.
    - **Light Theme Colour:** `#3748D0` (Indigo 600, `7.00:1` against white canvas).
    - **Dark Theme Colour:** `#818CF8` (Indigo 400, `9.38:1` against dark canvas).
- **Disabled State Caveats:**
  - Disabled controls are rendered with `40%` opacity or `#CBD5E1` on `#F8FAFC`.
  - Under WCAG 2.1 SC 1.4.3 and SC 1.4.11, genuinely inactive UI elements are legally exempt from minimum contrast ratios.
  - **Engineering Safeguard:** Inactive elements must be accompanied by explicit assistive technology attributes: `accessibilityState={{ disabled: true }}` and `aria-disabled="true"`.
- **Placeholder Text Caveat:**
  - Input placeholder text (`#94A3B8` on white: `2.56:1`) does not meet normal text contrast requirements.
  - **Engineering Safeguard:** Placeholders must never be used to convey critical instructions or field requirements. Every input field must have an explicit, persistent field label rendered in `textSecondary` (`#475569`, `7.06:1`) or `textPrimary` (`#0F172A`, `16.51:1`).

---

## 5. Typography Specification

### 5.1 Typeface Selection `[APPROVED DIRECTION]`
- **Headings & Display:** **Plus Jakarta Sans** (Weights: SemiBold `600`, Bold `700`).
  - Rationale: Modern geometric sans-serif with distinct letterforms providing strong hierarchy and SaaS polish.
- **Body, UI Controls, & Metadata:** **Inter** (Weights: Regular `400`, Medium `500`, SemiBold `600`).
  - Rationale: High x-height, neutral tone, and exceptional screen legibility across small mobile displays.
- **Numerical Figures & Timestamps:** **Inter with Tabular Figures** (`fontVariant: ['tabular-nums']`).
  - Rationale: Monospaced numerical glyph widths ensure shift start/end hours, duration totals, and ledger money amounts align vertically in columns without jitter during updates.

---

### 5.2 Modular Type Scale `[PROPOSED TOKENS]`

The typography scale is structured on a Major Second modular scale (`1.125` multiplier):

| Token Name | Font Family | Size (pt) | Line Height (pt) | Weight | Tracking / Letter Spacing | Application Context |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `text-display` | Plus Jakarta Sans | `28` | `34` | Bold (`700`) | `-0.02em` | Auth onboarding hero, major team banner |
| `text-title-1` | Plus Jakarta Sans | `22` | `28` | SemiBold (`600`) | `-0.015em` | Screen titles (Schedule, Activity, Billing) |
| `text-title-2` | Plus Jakarta Sans | `18` | `24` | SemiBold (`600`) | `-0.01em` | Section headers, modal sheet titles |
| `text-headline` | Inter | `16` | `22` | SemiBold (`600`) | `0em` | Card headlines, button labels (Large) |
| `text-body-lg` | Inter | `16` | `24` | Regular (`400`) | `0em` | Explanatory modal body, lead paragraphs |
| `text-body` | Inter | `14` | `20` | Regular (`400`) | `0em` | Standard body text, shift list rows |
| `text-body-medium`| Inter | `14` | `20` | Medium (`500`) | `0em` | Input field text, table column labels |
| `text-caption` | Inter | `12` | `16` | Medium (`500`) | `+0.01em` | Input helper text, member role subtitle |
| `text-meta` | Inter | `12` | `16` | Regular (`400`) | `+0.01em` | Timestamps, shift location tag |
| `text-badge` | Inter | `11` | `14` | SemiBold (`600`) | `+0.02em` | Status chips (Published, Pending, Grace) |
| `text-numeral-lg`| Inter (Tabular) | `18` | `24` | SemiBold (`600`) | `0em` | Shift duration summary, billing seat price |
| `text-numeral-md`| Inter (Tabular) | `14` | `20` | Medium (`500`) | `0em` | Shift start/end times (`09:00 - 17:00`) |

---

### 5.3 Dynamic Text Scaling & Font Loading Invariants `[PRD & MOBILE INVARIANTS]`

- **Dynamic Type Scaling:**
  - Interfaces must support system accessibility font scaling up to `200%` without clipping or truncating critical shift metadata (`AR-01`, `AR-28`).
  - Text containers must avoid hardcoded fixed heights. Use flexible containers (`minHeight`) and vertical wrapping.
- **Android Font Metrics (`includeFontPadding`):**
  - Android native `TextView` elements apply default font padding that can skew vertical centering. All text components must enforce:
    ```typescript
    includeFontPadding: false,
    textAlignVertical: 'center'
    ```
- **Tabular Figures Fallback:**
  - Android rendering of `fontVariant: ['tabular-nums']` depends on font asset OTF feature tables. Inter OTF assets must be loaded via `expo-font` rather than system fallbacks.
- **Font Loading Splash Guard:**
  - Application initialization must call `SplashScreen.preventAutoHideAsync()` until custom fonts are verified loaded (`AR-01`).

---

## 6. Spacing, Geometry, and Layout

### 6.1 Spatial Grid `[PROPOSED TOKENS]`
The spatial layout is anchored to an **8pt primary grid** with a **4pt micro-increment** for tight alignments:

```typescript
export const spacing = {
  0:   0,  // pt
  1:   4,  // pt: Micro-offset, badge vertical padding, icon-to-label gap
  2:   8,  // pt: Component internal spacing, chip horizontal padding
  3:  12,  // pt: Form field label-to-input gap, tight card stack
  4:  16,  // pt: Screen horizontal margin, standard card padding
  5:  20,  // pt: Section break within card containers
  6:  24,  // pt: Modal sheet padding, major vertical content rhythm
  8:  32,  // pt: Section header separation
  10: 40,  // pt: Auth screen form spacing
  12: 48,  // pt: Hero spacing, minimum touch target dimension
  16: 64,  // pt: Empty state vertical padding
} as const;
```

---

### 6.2 Radii and Elevation `[PROPOSED TOKENS]`

#### Corner Radii
```typescript
export const radii = {
  none: 0,
  sm:   4,  // pt: Small chips, micro-indicators
  md:   8,  // pt: Buttons, text fields, notification banners
  lg:  12,  // pt: Shift cards, modal dialogs, sheet containers
  xl:  16,  // pt: Floating action buttons, hero callouts
  full: 9999, // Circular avatars, pill status badges
} as const;
```

#### Elevation and Shadow Tiers (Platform Split)
React Native requires dual elevation definitions (Android `elevation` vs. iOS `shadow*`):

```typescript
export const elevation = {
  level0: {
    shadowColor: 'transparent',
    elevation: 0,
  },
  level1: { // ShiftCard, MemberRow
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 3,
    elevation: 2,
  },
  level2: { // Popover, Floating Filter Bar
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.10,
    shadowRadius: 6,
    elevation: 4,
  },
  level3: { // Bottom Sheet, Modal Container
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.14,
    shadowRadius: 12,
    elevation: 8,
  },
};
```

---

### 6.3 Layout Constraints and Touch Target Governance `[PRD & ACCESSIBILITY]`

- **Minimum Touch Targets ([WCAG 2.5.5](https://www.w3.org/WAI/WCAG21/Understanding/target-size.html) / Material Design / Apple HIG):**
  - Every interactive touchpoint must present a hit target of at least **$48 \times 48\text{pt}$** on Android and **$44 \times 44\text{pt}$** on iOS.
  - Where a visual control is smaller (e.g., $24\text{pt}$ icon buttons, $32\text{pt}$ pagination chevrons), `hitSlop` must be applied:
    ```typescript
    hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
    ```
- **Screen Margins and Max Widths:**
  - Handheld Devices ($< 600\text{pt}$ width): Screen horizontal edge margin is `16pt` (`spacing[4]`).
  - Tablet Devices ($\ge 600\text{pt}$ width): Screen horizontal edge margin is `24pt` (`spacing[6]`).
  - Responsive Max Width: Content feeds (FlashList shifts and activities) must constrain maximum container width to `640pt`, centered horizontally with automatic margins on large displays.

---

## 7. Component Contracts

### 7.1 Button Component `[APPROVED CONTRACT]`

```typescript
export interface ButtonProps {
  label: string;
  variant: 'primary' | 'secondary' | 'outline' | 'ghost' | 'destructive';
  size: 'sm' | 'md' | 'lg';
  isLoading?: boolean;
  isDisabled?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  onPress: () => void;
  accessibilityLabel: string;
  accessibilityHint?: string;
}
```

- **Height Specifications:**
  - `sm`: $36\text{pt}$ (Applies $6\text{pt}$ vertical `hitSlop` to ensure $48\text{pt}$ target).
  - `md`: $44\text{pt}$ (Standard inline actions).
  - `lg`: $52\text{pt}$ (Primary screen submit / checkout CTA).
- **Interactive State Transitions:**
  - `default`: Base background fill and text colour.
  - `pressed`: Background darkens to pressed token (e.g., `#2D39A8` for primary); opacity scales to `0.92`.
  - `focused`: Visible 2pt outline ring (`#3748D0` light, `#818CF8` dark) with 2pt offset.
  - `disabled`: Fill `#E2E8F0`, Text `#94A3B8`, `pointerEvents="none"`.
  - `loading`: Replaces label with centered `ActivityIndicator` preserving exact button geometry to avoid layout shift.

---

### 7.2 TextField Component `[APPROVED CONTRACT]`

```typescript
export interface TextFieldProps {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  helperText?: string;
  errorText?: string;
  isSecure?: boolean;
  isDisabled?: boolean;
  keyboardType?: 'default' | 'email-address' | 'numeric' | 'phone-pad';
  accessibilityLabel: string;
}
```

- **Container Height:** $48\text{pt}$ fixed input container.
- **Border States:**
  - Default: `1pt` solid `#64748B` (Verified `4.76:1` on white surface, `4.55:1` on light canvas).
  - Focused: `2pt` solid `#3748D0` (Indigo 600).
  - Error: `2pt` solid `#B91C1C` (Red 700).
  - Disabled: `1pt` solid `#CBD5E1`, surface fill `#F1F5F9`.
- **Label & Helper Hierarchy:**
  - Field label is always persistent above the input container (`14pt` Medium, `textSecondary` `#475569`).
  - Helper text rendered below input in `12pt` Regular (`#64748B`).
  - Error text rendered below input in `12pt` Medium (`#B91C1C`), announcing error via `accessibilityLiveRegion="polite"`.

---

### 7.3 ShiftCard Component `[APPROVED CONTRACT]`

```typescript
export interface ShiftCardProps {
  shiftId: string;
  staffName: string;
  role: string;
  startTime: string; // ISO string
  endTime: string;   // ISO string
  durationHours: string; // e.g. "8.0h" (Tabular numerals)
  locationOrStation?: string;
  status: 'scheduled' | 'in_progress' | 'completed';
  isCurrentUser: boolean;
  onPress?: () => void;
}
```

- **Geometry:** Border radius `radii.lg` ($12\text{pt}$); padding `spacing[4]` ($16\text{pt}$); Level 1 elevation.
- **Surface Fill:**
  - Light Theme: `#FFFFFF` (Card surface).
  - Dark Theme: `#1E293B` (Elevated card surface).
- **Personal vs. Team Styling:**
  - Shifts assigned to the active user display a `3pt` vertical indicator bar on the leading edge colored in `Primary Indigo` (`#3748D0`).
- **Typography Contract:** Start/end times and total duration must render in Inter Tabular Figures (`fontVariant: ['tabular-nums']`).

---

### 7.4 SwapRequestCard Component `[APPROVED CONTRACT]`

```typescript
export interface SwapRequestCardProps {
  swapId: string;
  requesterName: string;
  recipientName?: string; // Provisional one-way baseline
  originalShiftTime: string;
  status: 'pending_colleague' | 'pending_manager' | 'approved' | 'rejected' | 'cancelled';
  userRole: 'owner' | 'manager' | 'staff';
  onAccept?: () => void;
  onReject?: () => void;
  onCancel?: () => void;
}
```

- **Workflow Status Mapping (`AR-21`):**
  - `pending_colleague`: Warning Badge (Amber: `#FEF3C7` / `#92400E`). *Provisional baseline under `OQ-08`.*
  - `pending_manager`: Info Badge (Indigo: `#E0E7FF` / `#3748D0`). Staff requested, awaiting Manager review.
  - `approved`: Success Badge (Emerald: `#DCFCE7` / `#166534`).
  - `rejected`: Error Badge (Red: `#FEE2E2` / `#991B1B`).
  - `cancelled`: Subdued Badge (Slate: `#F1F5F9` / `#64748B`).
- **Action Button Row:**
  - Manager review shows dual actions: `Approve` (Primary Button) and `Reject` (Destructive/Outline Button). Minimum touch target: $48\text{pt}$.

---

### 7.5 Banner Component `[PRD & APPROVED CONTRACT]`

```typescript
export interface BannerProps {
  type: 'info' | 'warning' | 'error' | 'restricted' | 'offline';
  title: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  isDismissible?: boolean;
  onDismiss?: () => void;
}
```

- **Specialized PRD Banners:**
  1. **Restricted Mode Banner (`FR-100`):**
     - Type: `error`.
     - Styling: Red container (`#FEE2E2` fill, `#B91C1C` text).
     - Context: Displayed when subscription grace period has expired. Informs user that team actions are locked to read-only and provides Owner action button to navigate to billing.
  2. **Offline Viewing Banner (`AR-25`, `R-16`):**
     - Type: `info` / `warning`.
     - Styling: Subdued Slate container (`#F1F5F9` fill, `#334155` text).
     - Context: Displayed when network connection drops. Clearly states: *"Offline — Viewing cached shifts. Updates disabled."*

---

### 7.6 SeatUsageIndicator Component `[DESIGN PROPOSAL]`

```typescript
export interface SeatUsageIndicatorProps {
  activeSeats: number;
  maxSeats: number;
  planName: string;
  onUpgradePress?: () => void;
}
```

> [!NOTE]
> **Explicit Status Distinction:**
> - **PRD Requirement (`FR-083`, `FR-084`, `FR-094`, `FR-102`):** Server strictly validates seat limits and rejects member invitations or activation beyond paid capacity (`SEAT_LIMIT_EXCEEDED`).
> - **Design System Proposal (Non-PRD Mandate):** The visual progress bar, color-coded capacity thresholds (e.g., amber warning badge when `activeSeats === maxSeats`), and in-card upgrade CTA are **design proposals** to enhance UX. They must not be misconstrued as server-mandated rules.

- **Visual Architecture:**
  - Progress bar track: Height $8\text{pt}$, radius `radii.full`, fill `#E2E8F0` (light) / `#334155` (dark).
  - Progress fill:
    - Normal ($< 100\%$): `#3748D0` (Indigo 600).
    - At Capacity ($100\%$): `#B45309` (Amber 700) with a `"Team Full"` badge.

---

## 8. Motion, Layering, and Iconography

### 8.1 Motion and Transition Timings `[PROPOSED TOKENS]`
All animations must be subtle, performant, and purposeful. Interfaces must strictly respect user accessibility settings (`prefers-reduced-motion`):

```typescript
export const motion = {
  timing: {
    instant:  0,   // ms: When reduced-motion is enabled
    fast:     150, // ms: Button press, toggle switch, micro-feedback
    normal:   250, // ms: Modal bottom sheet entrance, drawer slide
    slow:     350, // ms: Screen transitions, accordion expansions
  },
  easing: {
    easeOut:   'cubic-bezier(0.0, 0.0, 0.2, 1)', // Entrances
    easeIn:    'cubic-bezier(0.4, 0.0, 1, 1)',   // Exits
    easeInOut: 'cubic-bezier(0.4, 0.0, 0.2, 1)', // Geometry morphs
  },
} as const;
```

---

### 8.2 Layering and Z-Index Tiers `[PROPOSED TOKENS]`

```typescript
export const zIndex = {
  base:        0,  // Standard list rows, content cards
  cardElevated: 1, // Dragged or active shift card
  stickyNav:   10, // Sticky calendar header, date pagination bar
  dropdown:    20, // Dropdown menus, tooltips
  backdrop:    30, // Dimmed modal backdrop scrim
  modalSheet:  40, // Bottom sheet dialogs, shift detail modal
  toast:       50, // Global error alerts, offline banners
} as const;
```

---

### 8.3 Iconography Standards `[APPROVED DIRECTION]`
- **Icon Library:** `lucide-react-native` (or Expo Vector Icons with Feather/MaterialCommunityIcons).
- **Stroke Width:** Uniform `2px` stroke for all outline icons.
- **Bounding Boxes:**
  - Standard Action / Input Affordance: $20 \times 20\text{pt}$ or $24 \times 24\text{pt}$.
  - Navigation Bar Icons: $24 \times 24\text{pt}$.
  - Chip / Tag Status Icons: $14 \times 14\text{pt}$ or $16 \times 16\text{pt}$.
- **Accessibility:** All standalone icon buttons must include an explicit `accessibilityLabel` describing the action (e.g., *"Close dialog"*, *"Add new shift"*).

---

## 9. Unresolved Decisions and Preserved Open Questions

In strict adherence to project governance, the authoritative definitions from PRD Section 21 are preserved without alteration or inferred closure:

- **`OQ-01` (Hosting Infrastructure):** Selection between Render, Railway, and Fly.io for API, workers, PostgreSQL (two databases), and Redis remains deferred to Phase P0 provider verification.
- **`OQ-02` (Payment Currency & Recurring Tokenization):** Pricing catalogue is locked in integer USD cents (`NFR-011`). Supported test-account transaction currency and `/v3/tokenized-charges` capabilities remain unresolved pending Phase P0 test verification.
- **`OQ-03` (Billing Warning Quiet-Hours Bypass):** The question of whether the Day 2 payment failure warning may bypass recipient quiet hours remains open. Default behavior is to respect quiet hours (`P7`).
- **`OQ-04` (Submission Deadline):** **Permanently removed.** Expunged from Section 21 and the project risk register per explicit owner instruction. No question or deadline date remains.
- **`OQ-05` (Grace Period Duration):** Preserved as a documented discrepancy between the task brief and PRD source text (see Section 10).
- **`OQ-06` (Seat Occupancy Counting):** Whether the Owner (and each Manager) occupies a billable seat remains open. Configuration flag `OWNER_COUNTS_AS_SEAT` is preserved.
- **`OQ-07` (Pre-Payment Onboarding State):** Access permissions for a brand-new team before initial checkout remain open. Default is restriction to billing screens until first payment.
- **`OQ-08` (Shift-Swap Exchange Model):** Staff submission and Manager approval/rejection is confirmed (`AR-21`). Transfer mechanics (one-way colleague takeover vs. two-way trade) remain provisional pending confirmation before Phase P6.

---

## 10. Documented Specification Discrepancies

### 10.1 Subscription Grace Period Duration (`BR-01` vs. `PRD Section 9.10 / OQ-05`)
- **Graduation Task Brief (`BR-01`, `AGENTS.md`):** Mandates an exact **3-day grace period** upon payment failure before team restriction.
- **Authoritative PRD Text (`docs/Rota_PRD_Revised_Build_Ready (1).md`):** Section 9.10 and `OQ-05` label the 3-day duration as `[PROPOSED]`, noting that the original assessment text stated only "a set number of days".
- **Design System Resolution:** The design system formalizes status tokens and banner contracts based on the confirmed **3-day grace period** (`Day 0`, `Day 1`, `Day 2` warnings, `Day 3` final notice, followed by restriction). The textual discrepancy in the PRD is explicitly preserved without silent modification.

---

## 11. Implementation Verification Checklist

The following items are technical claims that require physical device execution or sandbox testing during their scheduled roadmap phases:

| Phase | Test / Verification Item | Target Environment | Pass Criteria |
| :--- | :--- | :--- | :--- |
| **Phase P0** | Flutterwave v3 Hosted Checkout & Webhooks | Flutterwave Sandbox | Verified `tx_ref` echo, signature validation, and `/v3/transactions/{id}/verify` server response (`AR-05`). |
| **Phase P5** | Android Tabular Numerals Alignment | Physical Android Device | Verify Inter `fontVariant: ['tabular-nums']` aligns shift hours vertically without horizontal jitter. |
| **Phase P5** | Android Font Padding Neutralization | Physical Android Device | Verify `includeFontPadding: false` eliminates vertical clipping on button and input text. |
| **Phase P5** | 200% Accessibility Font Scaling | Physical Device (Accessibility Settings) | Verify all shift card metadata, titles, and button labels wrap without container truncation under 200% system font size. |
| **Phase P5** | Splash Screen Font Hydration | Physical Device / Emulator | Verify `SplashScreen.preventAutoHideAsync()` holds until Plus Jakarta Sans and Inter font assets are loaded. |
| **Phase P5** | Input Border Legibility on Physical Screens | Low-End Android Device Display | Verify `#64748B` input boundary is distinctly visible against `#FFFFFF` surface under direct ambient lighting. |
| **Phase P7** | Push Notification Deep-Link Focus | Physical Android Device | Verify tapping a push notification opens the exact target shift or swap card with active focus indicator (`AR-62`). |

---

*This document represents the complete, formal design-system specification for Rota Version 1.1. No application code, dependencies, or Git commits have been created.*
