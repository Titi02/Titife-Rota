---
name: rota-screen-design
description: >-
  Operational workflow and quality criteria for designing and reviewing Rota mobile screens.
  Enforces the approved Indigo/Slate design system, anti-generic quality checks, React Native
  component contracts, accessibility benchmarks, and strict PRD boundaries.
---

# Rota Screen Design & Review Skill

This skill governs all mobile screen design, text wireframing, layout planning, and UI code reviews for **Rota**. It ensures that AI agents produce high-density, accessible, distinctive workforce scheduling interfaces rather than generic, templated AI web designs.

---

## 1. Mandatory Pre-Design Reading
Before proposing any screen layout, text wireframe, or component implementation, the agent **MUST** review the project authorities:

1. **Authoritative PRD:** [`docs/Rota_PRD_Revised_Build_Ready (1).md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/Rota_PRD_Revised_Build_Ready%20%281%29.md) (Check Section 12 for screen inventory, navigation stacks, and error codes).
2. **Formal Design System:** [`docs/ROTA_DESIGN_SYSTEM.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/ROTA_DESIGN_SYSTEM.md) (Check approved Indigo/Slate tokens, verified contrast ratios, and component prop contracts).
3. **Design Brief & Anti-Generic Guide:** [`design.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/design.md) (Check reference board intelligence, wireframes, and anti-cliché quality gates).
4. **Mobile Architecture Rules:** [`.agents/rules/mobile-architecture.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/.agents/rules/mobile-architecture.md) (Check React Native, Expo, FlashList, and SecureStore invariants).

---

## 2. The 5-Step Screen Design Workflow

Whenever tasked with designing or revising a Rota interface, follow this systematic procedure:

```
┌────────────────────────────────────────────────────────────────────────┐
│                      5-STEP SCREEN DESIGN WORKFLOW                     │
├──────────────┬──────────────┬──────────────┬────────────┬──────────────┤
│ 1. CONTEXT   │ 2. RESEARCH  │ 3. DESIGN    │ 4. CODE    │ 5. CRITIQUE  │
│    & ROLE    │    & BENCH   │    PLAN      │    CONTRACT│    & AUDIT   │
├──────────────┼──────────────┼──────────────┼────────────┼──────────────┤
│ • Who is the │ • Study real │ • Top-to-    │ • Approved │ • Contrast & │
│   user?      │   scheduling │   bottom     │   tokens   │   touch size │
│ • PRD job to │   products   │   hierarchy  │ • React    │ • Anti-cliché│
│   complete   │ • Note what  │ • Action     │   Native / │   checklist  │
│ • Offline /  │   to avoid   │   trays      │   Expo     │ • Report     │
│   states     │   (no slop)  │ • Wireframes │   props    │   table      │
└──────────────┴──────────────┴──────────────┴────────────┴──────────────┘
```

### Step 1: Context, Persona, and States
Identify:
- **Target User:** `Owner`, `Manager`, or `Staff` (enforce role boundaries; e.g., Staff cannot edit shifts or access billing).
- **Primary Job to Be Done:** What single task must the user complete within 5 seconds on a busy shift?
- **All Required States:** Document `Default`, `Loading Skeleton`, `Empty`, `Offline (Cached)`, `Error`, and `Restricted Mode` (if team subscription is past due).

### Step 2: Reference & Intelligence
- Ground visual decisions in operational shift tools (e.g., Deputy, Tempest) rather than generic marketing landing pages.
- Focus on clarity, information density, and unambiguous status indicators.

### Step 3: Produce a Design Plan & Text Wireframe
Before writing code, produce a concise structured wireframe specifying:
- **Top-to-Bottom Layout Hierarchy:** Contextual headers, filter toggles, content container, action triggers.
- **Thumb-Zone Optimization:** Critical action buttons (swap request, shift publish, invite member) positioned in the bottom 60% of the screen.
- **Density & Spacing:** Explicit 8pt/4pt spatial multipliers (`spacing[2]`, `spacing[4]`, etc.).

### Step 4: Component & Token Enforcement
- **Colours:** Use only approved theme tokens (`indigo[600]`, `slate[900]`, `slate[50]`, `slate[800]`, `semantic.*`).
- **Typography:** Plus Jakarta Sans for headings, Inter for body/UI, Inter Tabular Figures (`fontVariant: ['tabular-nums']`) for hours and dollar amounts.
- **Touch Targets:** Minimum $48 \times 48\text{pt}$ for all pressable targets, applying `hitSlop` where visual bounding boxes are smaller.
- **Zero Client Secrets:** Verify that no secret keys (`FLW_SECRET_KEY`) or auth tokens are exposed in component props.

### Step 5: Pre-Implementation Anti-Generic Critique
Audit the proposed design against the anti-cliché checklist in Section 4 below before generating code.

---

## 3. Technology Alignment: React Native & Expo

Do not treat web CSS or `shadcn/ui` web primitives as directly compatible with React Native. All component specifications must strictly adhere to the React Native runtime:

| Web / Browser Pattern | React Native / Expo Requirement | Rota Architecture Reference |
| :--- | :--- | :--- |
| `<div>`, `<section>`, `<header>` | `<View>`, `<SafeAreaView>` | `AR-01` |
| `<p>`, `<span>`, `<h1>` | `<Text>` with explicit typography styles | `AR-01`, Design System Section 5 |
| `css` hover / cursor styles | `<Pressable style={({ pressed }) => ...}>` | Mobile Architecture Section 1 |
| Web CSS box-shadow | Dual elevation: `elevation: 2` (Android) + `shadow*` (iOS) | Design System Section 6.2 |
| Long scrolling lists (`map()`) | `@shopify/flash-list` (`FlashList`) | `AR-28`, Mobile Architecture Section 1 |
| Fixed pixel heights on text containers | Dynamic wrapping with `minHeight` | 200% Accessibility Font Scaling |
| `transition: all 300ms` | React Native `Animated` or `Reanimated` with explicit properties | Motion Framework Section 5 |

---

## 4. Anti-Generic Quality Audit Checklist

When reviewing any proposed or implemented interface, evaluate these 6 quality gates:

1. **Card Heterogeneity:** Are different content types visually differentiated?
   - *Requirement:* Shift cards have a leading 3pt color bar and tabular time block; swap cards have two-party comparison avatars and approval button trays; activity items use compact timeline typography.
2. **Zero Cliché Gradients:** Are surfaces solid and functional?
   - *Requirement:* Eliminate decorative purple/pink gradients. Use verified solid fills (`#3748D0`, `#FFFFFF`, `#1E293B`).
3. **No Unprompted Animations:** Does the screen avoid unsolicited motion?
   - *Requirement:* No fade-and-slide sequences on standard list loads. Limit animations to user feedback (150ms press feedback, 250ms sheet entrance).
4. **Tabular Numerals:** Are operational hours and financial cents aligned?
   - *Requirement:* Enforce `fontVariant: ['tabular-nums']` on all shift hours, durations, and money amounts.
5. **Operational Realism (No Invented Stats):** Are metrics restricted to PRD data models?
   - *Requirement:* Never invent vanity widgets ("Productivity Score", "Hours Worked This Year"). Show only schedule calendars, roster members, and seat counters.
6. **Accessible Boundary Definition:** Are inputs and cards distinctly bounded?
   - *Requirement:* Input borders must use `#64748B` (`4.76:1` on white surface), exceeding the 3.0:1 non-text threshold.

---

## 5. UI Code Review Reporting Format

When reviewing implemented UI code, agents **MUST** use an actionable Markdown review table. Never provide vague praise such as *"looks good"* or *"clean design"*.

### Required Review Table Format:

```markdown
| Component / Element | Before / Identified Defect | After / Actionable Fix | Reasoning (PRD / Design System Rule) |
| :--- | :--- | :--- | :--- |
| `ShiftCard` Time Display | Regular Inter font without tabular figures causing time column jitter. | Apply `style={{ fontVariant: ['tabular-nums'] }}`. | Design System Section 5.1 & PRD `AR-20`: Numbers must align vertically during live updates. |
| `SubmitButton` Touch Target | Visual icon button sized at $32 \times 32\text{pt}$ without hitSlop. | Add `hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}` to achieve $48 \times 48\text{pt}$. | WCAG 2.5.5 & Android Native Target Size: Minimum $48\text{pt}$ touch target required. |
| Input Border State | Border uses `#CBD5E1` (`1.48:1` contrast on white). | Change default border token to `#64748B` (`4.76:1` contrast). | WCAG SC 1.4.11: Non-text interactive boundaries must achieve $\ge 3.0:1$. |
| Card Container Height | Hardcoded `height: 80` clipping text under large font sizes. | Change to `minHeight: 80` and remove `overflow: 'hidden'`. | Accessibility Invariant: Containers must support 200% dynamic font scaling. |
```

---

## 6. Attributions and Adaptations
- **Anti-Cliché Design Principles:** Conceptual framing adapted from Anthropic's public `frontend-design` skill (grounding designs in operational subject matter, eliminating AI tells like single-word gradient emphasis and numbered pseudo-steps).
- **Animation Decision Framework & Table Review Format:** Framing inspired by Emil Kowalski's `emil-design-eng` (frequency-based animation rules, Before/After/Why review table), refactored natively for React Native and Expo touch interactions.

---

*This skill is triggered whenever an agent is asked to create, design, wireframe, or review Rota mobile screens. Adherence is mandatory.*
