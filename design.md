# Rota — Screen Design Specification & Design Brief

| Metadata | Value |
| :--- | :--- |
| **Document** | `design.md` (Repository Root) |
| **Product** | Rota — Mobile Shift-Scheduling & Seat-Based Billing |
| **Target Platform** | React Native with Expo (Android Development Build via EAS Build; `AR-01`, `AR-07`) |
| **Authoritative Requirements** | [`docs/Rota_PRD_Revised_Build_Ready (1).md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/Rota_PRD_Revised_Build_Ready%20%281%29.md) |
| **Formal Design System** | [`docs/ROTA_DESIGN_SYSTEM.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/ROTA_DESIGN_SYSTEM.md) |
| **Governance & Rules** | [`AGENTS.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/AGENTS.md) and [`.agents/rules/mobile-architecture.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/.agents/rules/mobile-architecture.md) |
| **Status** | **Formal Design Brief & Screen Specification** (Phase D2 Planning Document; Implementation Pending) |

---

## 1. Product and Audience

### 1.1 Product Purpose
Rota is a mobile-first shift-scheduling and seat-based billing application engineered for small, shift-driven teams such as restaurants, clinics, cafes, and retail stores (PRD Section 1). It enables business owners to establish a workspace, invite staff, configure seat tiers, and manage billing. Managers publish shifts, monitor roster coverage, and evaluate shift-swap requests. Frontline employees check schedules, view upcoming commitments offline, and initiate shift swaps with coworkers.

---

### 1.2 User Personas and Confirmed Needs

The PRD defines three core user roles (PRD Section 4.2, `AR-19`):

```
┌────────────────────────────────────────────────────────────────────────┐
│                        ROLE-BASED USER PERSONAS                         │
├────────────────────┬────────────────────┬──────────────────────────────┤
│ 1. TEAM OWNER      │ 2. SHIFT MANAGER   │ 3. FRONTLINE STAFF           │
│ (e.g., Clinic/Cafe │ (e.g., Head Chef,  │ (e.g., Barista, Nurse,       │
│  Owner)            │  Floor Supervisor) │  Retail Associate)           │
├────────────────────┼────────────────────┼──────────────────────────────┤
│ Primary Needs:     │ Primary Needs:     │ Primary Needs:               │
│ • Predictable seat │ • Conflict-free    │ • Glanceable schedule check  │
│   billing          │   schedule publish │ • Rapid shift-swap request   │
│ • Team governance  │ • Shift-swap audit │ • Offline upcoming shift     │
│ • Zero service     │   and approval     │   viewing                    │
│   disruption       │ • Fast activity    │ • Quiet-hours notification   │
│                    │   feed monitoring  │   respect                    │
└────────────────────┴────────────────────┴──────────────────────────────┘
```

#### Detailed Needs by Role:
1. **Team Owner (`Owner`):**
   - **Financial Predictability (`FR-080` to `FR-090`):** Requires transparent pricing in integer USD cents (`NFR-011`), mid-cycle seat upgrade quotes with accurate proration (`AR-48`), and zero-trust verification (`FR-089`).
   - **Grace-Period Resilience (`BR-01`, `FR-100`):** Requires unambiguous countdown alerts during the confirmed 3-day billing grace period before operations enter restricted mode.
   - **Roster Governance (`FR-011` to `FR-022`):** Needs simple invitation flows via email or deep link, seat-limit tracking, and member role assignment.
2. **Shift Manager (`Manager`):**
   - **Coverage Reliability (`FR-030` to `FR-045`):** Needs fast calendar editing with server-enforced overlap prevention (`FR-034`) and optimistic UI feedback.
   - **Swap Governance (`AR-21`, `FR-050` to `FR-065`):** Needs a dedicated "To Review" queue to approve or reject staff swap requests with atomic state changes (`T-SWAP-01`).
   - **Operational Awareness (`FR-040` to `FR-045`):** Requires an activity feed backed by FlashList (`AR-28`) to track schedule updates in real time.
3. **Staff Member (`Staff`):**
   - **Glanceable Time & Place (`FR-035` to `FR-039`):** Operates on the move, often in noisy or fast-paced workplaces. Needs to know instantly when, where, and how long their next shift is.
   - **Frictionless Swaps (`FR-050` to `FR-055`):** Needs a 2-tap mechanism to initiate a shift takeover or trade when personal conflicts arise.
   - **Offline Confidence (`AR-25`, `FR-070` to `FR-075`):** Needs reliable access to upcoming shifts in subway stations, basements, or poor connectivity zones with clear "cached" labeling.
   - **Notification Respect (`AR-64` to `AR-68`):** Demands quiet-hours suppression so non-urgent schedule notices never buzz during rest periods.

---

### 1.3 Mobile-First Operational Context & Constraints
- **One-Handed Field Use:** Employees frequently interact with the app while standing, carrying supplies, or commuting. Primary actions must sit in the lower 60% of the screen (the "thumb zone").
- **Ambient Lighting Extremes:** Retail and restaurant workers move between dimly lit backrooms, bright kitchen task lighting, and outdoor patios. Contrast ratios must comfortably exceed WCAG Level AA thresholds.
- **Intermittent Connectivity:** Offline caching with `expo-secure-store` and TanStack Query persistence (`AR-25`, `AR-35`) must communicate data freshness clearly without misleading the user.
- **Zero In-App Distraction:** Rota is an operational utility, not an engagement-driven social platform. Interface design must minimize taps, eliminate gratuitous animations, and present critical shift metadata without cognitive clutter.

---

## 2. Visual Direction

### 2.1 The Approved Indigo + Slate Theme
Rota uses the formally approved **Modern SaaS** visual direction specified in [`docs/ROTA_DESIGN_SYSTEM.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/ROTA_DESIGN_SYSTEM.md):

- **Primary Brand Anchor:** Indigo 600 (`#3748D0`) for primary buttons, active calendar indicators, and brand touchpoints.
- **Deep Slate Base:** Slate 900 (`#0F172A`) for high-contrast light typography and dark canvas backgrounds.
- **Clean Canvas:** Slate 50 (`#F8FAFC`) providing glare-free daylight legibility.
- **Surface Elevation:** Pure White (`#FFFFFF`) card containers in light mode; Slate 800 (`#1E293B`) in dark mode.

---

### 2.2 Typography, Spacing, and Density Principles

```
┌────────────────────────────────────────────────────────────────────────┐
│                      CORE VISUAL SPECIFICATIONS                        │
├────────────────────┬────────────────────┬──────────────────────────────┤
│ 1. TYPOGRAPHY      │ 2. SPATIAL GRID    │ 3. DENSITY & TARGETS         │
├────────────────────┼────────────────────┼──────────────────────────────┤
│ • Headings: Plus   │ • 8pt primary      │ • Minimum touch target:      │
│   Jakarta Sans     │   spatial grid     │   48x48pt (Android native)   │
│   (SemiBold/Bold)  │ • 4pt micro-step   │ • Screen margin: 16pt mobile │
│ • Body: Inter      │ • Explicit scales: │ • Max content feed width:    │
│   (Regular/Medium) │   4, 8, 12, 16,    │   640pt (tablet auto-center) │
│ • Numerals: Inter  │   20, 24, 32, 48pt │ • Zero container clipping    │
│   Tabular Figures  │ • Corner radii:    │   under 200% dynamic font    │
│   ('tabular-nums') │   8pt md, 12pt lg  │   scaling                    │
└────────────────────┴────────────────────┴──────────────────────────────┘
```

1. **Tabular Numerals for Operational Clocks (`fontVariant: ['tabular-nums']`):** Shift times (`09:00 - 17:00`), durations (`8.0h`), and integer dollar amounts (`$12.00`) must never jitter horizontally during polling, list scrolling, or live time updates.
2. **Dynamic Type Resilience:** All text containers must use flexible auto-wrapping heights (`minHeight`) to survive user-configured 200% OS font scaling without truncating shift times or member names.
3. **Restrained Motion:** Animations are strictly limited to meaningful user actions (button press feedback `150ms`, modal sheet entrances `250ms`). No automatic fade-and-slide sequences on standard list loads (`R-16`, Emil Kowalski framework).

---

### 2.3 What Rota Must Actively Avoid

| Cliché / Anti-Pattern | Why It Fails in Rota | Required Rota Treatment |
| :--- | :--- | :--- |
| **Decorative Multi-Color Gradients** | Distracts from urgent operational data and looks like a generic web3 or marketing landing page. | Solid, flat, accessible color fills (`#3748D0`, `#0F172A`, `#F8FAFC`). |
| **Identical Rounded Cards for Everything** | Makes shifts, comments, swap requests, and settings rows blend into an indistinguishable visual soup. | Distinct component structures: Shift cards use tabular time blocks and leading indicator bars; swap requests use approval split-rows; activity items use compact timeline typography. |
| **Unrequested Dashboard Vanity Metrics** | AI agents frequently invent "Total Hours Worked This Year" or "Productivity Scores" that are completely absent from the PRD. | Show strictly what the PRD specifies: Current shift, upcoming shifts, team members, and subscription seat counts (`AR-20`, `AR-22`). |
| **Floating Decorative Badges Everywhere** | Clutters the viewport and dilutes the urgency of legitimate system warnings. | Badges are reserved strictly for semantic states: `Published`, `Pending Manager`, `Grace Period`, `Restricted`. |
| **All-Caps Small Labels on Every Field** | Hinders rapid reading for tired shift workers and feels like an unstyled developer debug view. | Sentence-case labels with intentional weights (`14pt Medium` for field labels; `12pt Regular` for captions). |

---

## 3. Reference Board & Comparative Intelligence

The following real product benchmarks and industry design galleries were investigated to establish design intelligence for Rota:

```
┌────────────────────────────────────────────────────────────────────────┐
│                        REFERENCE BOARD SUMMARY                         │
├────────────────────┬────────────────────┬──────────────────────────────┤
│ 1. DEPUTY APP      │ 2. TEMPEST PLATFORM│ 3. GALLERY BENCHMARKS        │
│ (Help Doc Review)  │ (Case Study)       │ (Refero, SaaSFrame, Mobbin)  │
├────────────────────┼────────────────────┼──────────────────────────────┤
│ • Help doc review  │ • Chat-like card   │ • Verified notification      │
│   (no direct UI/   │   familiarity      │   banners & billing flows    │
│   screenshot view) │ • Custom unified   │ • Documented access limits   │
│ • Shift offer vs   │   status badges    │   (Mobbin paywall, Zendesk   │
│   swap separation  │ • Restrained,      │   Cloudflare 403 on Deputy   │
│ • Manager approval │   functional UI    │   help center)               │
│   locking workflow │                    │                              │
└────────────────────┴────────────────────┴──────────────────────────────┘
```

---

### Reference 1: Deputy Employee Mobile App
- **Source Reference:** [Deputy Mobile Knowledge Base & Workflows](https://help.deputy.com/hc/en-au/articles/4753097048719-Employee-guide-to-the-Deputy-mobile-app)
- **Access Status & Evidence Boundary:** Direct programmatic HTTP access returned HTTP 403 Forbidden due to Zendesk Cloudflare bot protection. Insights were drawn strictly from official product-help documentation and public search summaries. **Deputy application screenshots were not directly inspected; visual layouts are not claimed as observed evidence.**
- **Documented Workflow Observed:**
  - Distinct workflow separation between "Offering a Shift" (open pool pickup) and "Requesting a Swap" (direct exchange with a coworker).
  - Documented use of schedule indicators for shifts undergoing a pending swap request so workers know they remain responsible for coverage until final resolution.
  - Timesheet lock workflow: once a manager approves a record, editing affordances are disabled and locked.
- **Why It Works:** It eliminates scheduling ambiguity. Frontline workers never have to guess whether they are scheduled or whether their swap was officially acknowledged by leadership.
- **What Rota Can Adapt:**
  - Dedicated "Pending Swap" chip on the shift card on both Schedule and Activity feeds.
  - Clear visual lock when an item is under manager review or when a team is in `Restricted Mode` (`FR-100`).
- **What Must NOT Be Copied:**
  - Deputy's complex multi-tier time-tracking features (unbudgeted timesheet amendments, geofenced GPS punches) which are outside Rota's PRD scope (`AR-20`, `AR-21`).

---

### Reference 2: Tempest Staffing and Scheduling Case Study
- **Source Reference:** [Jovan Mladenović — Tempest Case Study](https://www.jovanmladenovic.com/tempest.html)
- **Access Status:** Fully fetched and verified live (HTTP 200, 717 lines inspected).
- **Pattern Observed:**
  - Grounding mobile shift interaction in familiar, chat-like cards reduces cognitive onboarding friction for workers on the go.
  - Dedicated custom icon and badge system where each operational event (shift request, shift swap, notification, approval) has a consistent, recognizable color-coded visual language.
  - Design restraint: *"Designing for diverse user bases requires restraint; clarity always travels further than sophistication."*
- **Why It Works:** Temporary and shift workers encompass wide ranges of digital literacy. Standardizing on predictable visual cards and legible typography avoids user frustration.
- **What Rota Can Adapt:**
  - Clear visual differentiation between event types in the Activity Feed (e.g., Shift Published vs. Swap Requested vs. Member Invited).
  - Flat, readable surface hierarchy without decorative noise.
- **What Must NOT Be Copied:**
  - Tempest's warm cream/gold editorial palette (`#F3F3EF`, `--gold: #B8955A`, Syne display font), which contradicts Rota's approved SaaS Indigo/Slate system.

---

### Reference 3: SaaSFrame Pattern Library
- **Source Reference:** [SaaSFrame Design Examples](https://saasframe.io/)
- **Access Status:** Fully fetched and verified live (HTTP 200, 956 lines inspected).
- **Pattern Observed:**
  - Highly structured Notification Banners (`/patterns/notification-banner`) and Pricing / Subscription Cards (`/categories/pricing-page`).
  - Alert banners consistently position action CTAs inline on wide screens and stacked on mobile, maintaining clear color contrast between alert containers and text.
- **Why It Works:** Keeps urgent system notices (e.g., trial expiration, billing failures) prominently anchored at the top of the viewport without obscuring navigation.
- **What Rota Can Adapt:**
  - Clean layout for the 3-day billing grace period countdown banner and the restricted-mode banner (`FR-100`).
- **What Must NOT Be Copied:**
  - Marketing landing page patterns (bento grids, customer logo carousels, award badges) that do not belong in an authenticated mobile app.

---

### Reference 4: Mobbin & Refero Design Repositories
- **Source References:** [Mobbin](https://mobbin.com/) and [Refero](https://refero.design/)
- **Access Status:**
  - Mobbin marketing homepage accessible; deep app pattern browsing requires paid account/authentication.
  - Refero homepage accessible (React SPA); deep filtering requires authenticated session.
- **Observation & Technical Limitation:**
  - Both platforms show modern mobile patterns favoring bottom-sheet drawers for fast mobile actions and sticky tab bars for primary navigation.
- **Rota Application:**
  - Use standard Expo Router bottom navigation tabs (`Schedule`, `Activity`, `Swaps`, `Team`, `Settings`) and bottom modal sheets for Shift Detail and Swap Requests.

---

## 4. Screen Inventory and User Journeys

The PRD mandates a complete inventory of 26 screens spanning the Public/Auth Stack and the Authenticated App Stack (PRD Section 12).

```
┌────────────────────────────────────────────────────────────────────────┐
│                        ROTA NAVIGATION TOPOLOGY                         │
├──────────────────────────────────┬─────────────────────────────────────┤
│ AUTH STACK (Signed Out)          │ APP TABS (Active Team Scoped)       │
├──────────────────────────────────┼─────────────────────────────────────┤
│ • Welcome / Splash               │ 1. Schedule (Week/Month Calendar)   │
│ • Log In / Sign Up (Google/Pass) │    └── Shift Detail & Create/Edit   │
│ • Email Verification Pending     │ 2. Activity (Paginated Feed)        │
│ • Forgot Password / Reset Link   │ 3. Swaps (My Swaps / To Review)     │
│ • Invite Landing (/i/<token>)    │    └── Swap Request & Detail Modal  │
│ • Post-Auth Onboarding Gate      │ 4. Team (Roster, Invites, Roles)    │
│    ├── "Create a team" (Owner)   │ 5. Settings (User, Devices, Push)   │
│    └── "Join with an invitation" │    └── Billing (Owner: Grace/Seats) │
└──────────────────────────────────┴─────────────────────────────────────┘
```

---

### Screen Group 1: Authentication & Onboarding (Public Stack)

| Screen Name | Target User | PRD Ref | Primary Content & Layout | Key Actions | Required States |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Welcome** | Public / New User | Section 12.1, 12.2 | Rota brand mark, hero title, value proposition copy. Direct visual options for Continue with Google and email registration/sign-in. | • "Sign In"<br>• "Create Account"<br>• "Continue with Google"<br>• "Have an invite link?" | Default, initial render. Accessible button labels, 48x48pt touch targets. |
| **Log In** | Registered Member | `FR-001`, `AR-18`, Section 12.2 | Email input, password input, visible "Forgot password?" text link below password input, distinct "Continue with Google" OAuth button, magic link toggle option. | • "Sign In" CTA<br>• "Continue with Google"<br>• "Forgot password?"<br>• "Use Magic Link"<br>• Switch to Sign Up | Idle, Submitting (`ActivityIndicator`), Invalid Credentials (`401 INVALID_CREDENTIALS`), Rate Limited (`429`), Google OAuth Error / Cancellation, Success navigation. Accessible labels and 48x48pt touch targets. |
| **Sign Up** | New User | `FR-002`, `AR-18`, Section 12.2 | Full name (`displayName`, 2–60 chars), email address (any valid email), password (10–128 chars), Confirm Password (validation-only matching field; never stored as a separate credential), distinct "Continue with Google" OAuth button, terms acknowledgment. | • "Create Account" CTA<br>• "Continue with Google"<br>• Switch to Log In | Idle, Submitting (`ActivityIndicator`), Field Validation Errors (client/server password mismatch, policy violation `400`), Email Taken (`409 EMAIL_UNAVAILABLE`), Rate Limited (`429`), Google OAuth Error / Cancellation, Success (session issued, routes to onboarding gate). |
| **Email Verification Pending** | Registered Member (Unverified Email) | `FR-005a`, Section 12.1, 12.2 | Confirmation notice that verification link was sent, registered email address display, security notice, resend action with cooldown countdown timer (feedback for rate limits), deep-link listener. | • "Resend Verification Link"<br>• "Back to Log In"<br>• Auto-detection of deep link (`rota://verify-email/<token>`) | Pending verification notice, Sending, Resend Cooldown (active countdown timer feedback; 3/hr limit), Rate Limited (`429`), Error toast, Verified Success toast / banner (`User.emailVerifiedAt` confirmed). Accessible live region for timer. |
| **Forgot Password** | Public / Registered User | `FR-012`, Section 8.3, 12.2 | Dedicated email submission screen. Email input prompting for registered account, security information. Generic anti-enumeration response ensures UI never reveals whether an account exists. | • "Send Reset Instructions" CTA<br>• "Back to Log In" | Idle, Submitting (`ActivityIndicator`), Generic Sent Confirmation (`202 ACCEPTED` generic anti-enumeration notice regardless of email existence), Rate Limited (`429`), Validation Error (`400`). |
| **Reset Password** | Deep Link Recipient | `FR-007`, `AR-42`, Section 12.2 | Opened via deep link (`rota://reset-password/<token>`). New password input (10–128 chars), Confirm New Password input, matching and strength indicators. | • "Update Password" CTA<br>• "Back to Log In" | Idle, Submitting (`ActivityIndicator`), Validation Error (password mismatch or policy `400`), Token Expired or Invalid (`400 TOKEN_INVALID` with zero disclosure of expiry vs reuse), Success confirmation (all sessions revoked via `authEpoch` bump), redirect to Log In with prefilled email. |
| **Magic Link Request** | Public | `FR-004`, `AR-37` | Single email input, security note explaining one-time passwordless login link. Enforces dedicated `ml_` token prefix isolation. | • "Send Magic Link"<br>• "Back to Password" | Idle, Sending, Sent Confirmation ("Check your email" `202 ACCEPTED`), Rate Limited (`429`), Error. |
| **Invite Landing** | Invitee (Link / Email Deep Link) | `FR-014`, `AR-41`, Section 12.2 | Deep link landing (`rota://invite/<token>`). Team name, inviter display name, invited role badge (`Manager` or `Staff`), authenticated user email match indicator. Preserves invite token through authentication. | • "Accept & Join Team"<br>• "Sign In with Different Account" | Loading preview, Preview ready, Token Expired/Revoked/Used (`410 INVITE_UNAVAILABLE`), Email Mismatch (`403 INVITE_EMAIL_MISMATCH`), Seat Limit Exceeded (`409 SEAT_LIMIT_REACHED`). |
| **Post-Auth Onboarding Gate** | Authenticated User without Team (`teams: []`) | PRD Section 12.1, 12.2, Item 10 | Post-authentication onboarding gate displayed exclusively for users with no team membership. Two clear cards: (1) "Create a team" (Owner creation path), (2) "Join with an invitation" (Staff/Manager path with invite code/link entry). Strictly no team switching, multiple-team selection, or auto-routing. | • "Create a team"<br>• "Join with an invitation"<br>• "Sign Out" | Idle selection, Navigating to Create Team form, Navigating to Join Invite code entry, Loading check, Error. |

---

### Screen Group 2: Core Scheduling & Activity (Tab Stack)

| Screen Name | Target User | PRD Ref | Primary Content & Layout | Key Actions | Required States |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Schedule (Calendar)** | All Members | `AR-20`, `FR-035` | Week / Month view toggle, horizontal date ribbon, shift cards list, "My Shifts Only" switch. | • Select date<br>• Tap shift card<br>• Pull to refresh<br>• "+" Add Shift (`Owner`/`Manager`) | Loading skeleton, Active schedule, Empty ("No shifts scheduled"), Error, Offline Banner (with last updated time). |
| **Shift Detail** | All Members | `FR-036`, Section 12 | Shift date/time, total hours, location/station, assigned worker avatar, notes. | • "Request Swap" (`Staff`)<br>• "Edit Shift" (`Manager`)<br>• "Delete Shift" (`Manager`) | Loading, Loaded data, Pending Swap chip, Shift Deleted / Not Found (`404`). |
| **Create / Edit Shift** | `Owner`, `Manager` | `FR-030`, `FR-031` | Worker picker (from team roster), date picker, start/end time pickers, station/role, notes. | • "Publish Shift" CTA<br>• "Delete Shift" (if editing)<br>• Cancel | Idle, Submitting, Validation Error, Overlap Conflict (`SHIFT_OVERLAP` `409`), Restricted Mode Locked. |
| **Activity Feed** | All Members | `AR-20`, `AR-28` | Chronological feed of schedule changes, swap approvals, member joins, and notices. FlashList implementation. | • Infinite scroll down<br>• Pull to refresh<br>• Tap item (deep-links) | Initial skeleton, Active feed, Loading more (footer spinner), End of feed ("All caught up"), Empty feed, Offline mode. |

---

### Screen Group 3: Shift Swaps (Tab Stack)

| Screen Name | Target User | PRD Ref | Primary Content & Layout | Key Actions | Required States |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Swaps Overview** | All Members | `AR-21`, `FR-050` | Segmented tabs: "My Swaps" (all staff) and "To Review" (`Owner`/`Manager` only). List of swap cards. | • Switch tab segment<br>• Tap swap card<br>• Filter by status | Loading, Active list, Empty ("No pending swaps"), Error. |
| **Request Swap Modal**| Shift Assignee | `FR-051`, `FR-052` | Shift summary, colleague selector (from eligible active members), optional reason note. | • "Submit Swap Request" (Optimistic)<br>• Cancel | Idle, Submitting, Optimistic "Requested", Rollback on conflict (`409`), Restricted. |
| **Swap Detail** | Parties & Managers | `FR-053`, `FR-054` | Shift details, requester name, target colleague, timeline status (`Pending Manager`, `Approved`, etc.). | • `Manager`: "Approve" (Primary), "Reject" (Destructive)<br>• `Requester`: "Cancel Request" | Loading, Active actions, Status finalized (buttons disabled), Stale state (`409`). |

---

### Screen Group 4: Team Roster & Invitations (Tab Stack)

| Screen Name | Target User | PRD Ref | Primary Content & Layout | Key Actions | Required States |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Team Roster** | All Members | `FR-020`, `AR-19` | Search input, list of members with avatars, role badges (`Owner`, `Manager`, `Staff`), active seat counter. | • Search staff<br>• Tap member<br>• "Invite Member" (`Owner` only) | Loading, Roster list, Filter empty, Error. |
| **Invite Staff Modal** | `Owner` | `FR-013`, `AR-55` | Email input, role dropdown (`Manager` or `Staff`), or shareable link generator. Shows remaining seats. | • "Send Invite"<br>• "Copy Link"<br>• "Upgrade Plan" (if full) | Idle, Submitting, Success toast, `SEAT_LIMIT_EXCEEDED` (disables form, links to billing). |
| **Member Role Detail** | `Owner` | `FR-021`, `FR-022` | Member profile, role selector radio group, removal button. | • "Save Role Changes"<br>• "Remove from Team" | Idle, Saving, Cannot remove with upcoming shifts (`409`), Success. |

---

### Screen Group 5: User Settings & Billing (Tab Stack)

| Screen Name | Target User | PRD Ref | Primary Content & Layout | Key Actions | Required States |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Settings Overview** | All Members | `AR-24`, `FR-060` | Profile summary, Time Zone selector (IANA), Theme toggle (Light/Dark/System), Push toggles, Billing link (`Owner`). | • Edit profile<br>• Toggle settings<br>• "Log Out"<br>• "Log Out All Devices" | Idle, Saving setting (optimistic), Rollback error. |
| **Notification Settings & Quiet Hours** | All Members | `AR-65`, `FR-062`, Section 12.2 | Notification category toggles (shift updates, swap requests, billing notices) plus daily quiet hours configuration (start/end time pickers in local IANA time zone). | • Toggle notification categories<br>• Save quiet hours range | Idle, Saving setting (optimistic), Rollback error, Invalid quiet-hours range. |
| **Device Manager** | All Members | `AR-59`, `FR-064` | List of user's registered push devices with current device highlighted, push permission status. | • Remove inactive device<br>• Test push trigger | Active device list, Push disabled warning. |
| **Billing & Plan** | `Owner` Only | `AR-22`, `FR-080` | Current plan tier, seat utilization (`X / Y seats`), next renewal date, ledger transaction history. | • "Change Seats"<br>• "Upgrade Plan"<br>• "Cancel Subscription" | Active, In Grace (3-day countdown banner), Restricted Mode (red banner), Cancelled. |
| **Plan Picker & Quote**| `Owner` Only | `FR-085`, `FR-086` | Tier selection (Starter, Pro), seat quantity stepper, live prorated quote preview in USD cents. | • "Proceed to Checkout"<br>• Recalculate quote | Loading quote, Quote displayed, Quote expired (auto-refresh), Checkout launch. |
| **Checkout Return** | `Owner` Only | `FR-089`, `AR-51` | Transaction verification spinner, confirmation checkmark or failure notice with retry button. | • "Return to Rota"<br>• "Retry Payment" | Polling server (`GET /billing/verify`), Success, Failed (`402`), Timeout ("Still processing"). |
| **No Access / Not Found** | All Members | `AR-62`, `FR-138`, Section 12.2, 12.3 | "Item no longer available" headline, explanatory body copy, primary action button to return to Schedule or active team. Displayed when deep links (`rota://...`, `/i/<token>`) or tapped push notifications point to deleted, expired, or forbidden resources (`404` / `403`). | • "Return to Schedule" | Not Found (`404`), Forbidden / Access Revoked (`403`), Expired Link. |

---

## 5. Screen Layout Concepts & Structured Text Wireframes

### Layout Concept 1: Schedule Screen (Calendar & Roster Feed)

```
┌────────────────────────────────────────────────────────┐
│ HEADER                                                 │
│ [Team Selector: Bella Vista Cafe v]        [Filter: Me]│
├────────────────────────────────────────────────────────┤
│ VIEW TOGGLE & DATE RIBBON                              │
│ (•) Week View     ( ) Month View                       │
│ ┌────┬────┬────┬────┬────┬────┬────┐                   │
│ │M 24│T 25│W 26│T 27│F 28│S 29│S 30│                   │
│ │    │  • │ [•]│    │  • │  • │    │  <- [•] = Active  │
│ └────┴────┴────┴────┴────┴────┴────┘                   │
├────────────────────────────────────────────────────────┤
│ ALERT CONTAINER (Conditional)                          │
│ [!] Offline — Viewing cached shifts. Updates disabled. │
├────────────────────────────────────────────────────────┤
│ SHIFTS LIST (FlashList - Grouped by Day)               │
│                                                        │
│ WEDNESDAY, OCTOBER 26                                  │
│ ┌────────────────────────────────────────────────────┐ │
│ │▌ 09:00 - 17:00 (8.0h)                 [Published]  │ │
│ │  Barista Station • Main Floor                      │ │
│ │  Assigned to: Titilope Osho (You)                  │ │
│ └────────────────────────────────────────────────────┘ │
│ ┌────────────────────────────────────────────────────┐ │
│ │  12:00 - 20:00 (8.0h)                 [Pending Swap]│ │
│ │  Kitchen Line • Station 2                          │ │
│ │  Assigned to: Marcus Vance                         │ │
│ └────────────────────────────────────────────────────┘ │
│                                                        │
│ THUMB-ZONE FLOATING ACTION (Manager/Owner Only)        │
│                                           [ + Shift ]  │
├────────────────────────────────────────────────────────┤
│ BOTTOM NAVIGATION BAR                                  │
│ [Schedule]  [Activity]  [Swaps (2)]  [Team]  [Settings]│
└────────────────────────────────────────────────────────┘
```

- **Hierarchy:** Contextual Team header -> Date navigation ribbon -> Operational shift cards -> Global bottom navigation.
- **Primary Actions:** Date selection; shift card expansion for details. Floating "+" shift creation for managers in lower right thumb zone.
- **Density:** 16pt screen padding, 12pt card gap, tabular numerals for instant time scanning.

---

### Layout Concept 2: Shift Detail & Swap Action Modal

```
┌────────────────────────────────────────────────────────┐
│ [====] (Modal Drag Handle)                             │
│ SHIFT DETAILS                                     [ X ]│
├────────────────────────────────────────────────────────┤
│ TIME & ROLE BLOCK                                      │
│ Wednesday, October 26, 2026                            │
│ 09:00 - 17:00 (8.0 Hours)                              │
│ Barista Station — Main Floor Bar                       │
├────────────────────────────────────────────────────────┤
│ ASSIGNED TEAM MEMBER                                   │
│ (Avatar) Titilope Osho                                 │
│          Role: Senior Barista                          │
├────────────────────────────────────────────────────────┤
│ STATUS & POLICIES                                      │
│ Status: Confirmed & Published                          │
│ Policy: Swaps require colleague acceptance             │
│         [Provisional Baseline — OQ-08]                 │
│         + manager approval (Confirmed: AR-21).         │
├────────────────────────────────────────────────────────┤
│ ACTION BUTTONS (Lower Thumb Zone)                      │
│                                                        │
│ [ Request Shift Swap                            ] (Pri)│
│                                                        │
│ [ Cancel / Close                                ] (Sec)│
└────────────────────────────────────────────────────────┘
```

- **Hierarchy:** Non-obtrusive drag handle -> Prominent time and duration headline -> Assigned worker card -> Two-button action tray.
- **Touch Target:** "Request Shift Swap" button spans full card width at 52pt height (`LG` button) ensuring effortless single-handed activation.
- **Governance Boundary:** Colleague acceptance is labeled as `[Provisional Baseline — OQ-08]`. Manager approval is confirmed (`AR-21`). The final transfer model (one-way takeover vs. two-way trade) remains open.

---

### Layout Concept 3: Owner Billing & Subscription Screen

```
┌────────────────────────────────────────────────────────┐
│ < Settings                BILLING & SEATS              │
├────────────────────────────────────────────────────────┤
│ SUBSCRIPTION STATUS BANNER (Dynamic State)             │
│ ┌────────────────────────────────────────────────────┐ │
│ │ ⚠️ Grace Period Active — Day 1 of 3                │ │
│ │ Renewal payment failed. Update card before Oct 27  │ │
│ │ to prevent team restriction.                       │ │
│ └────────────────────────────────────────────────────┘ │
├────────────────────────────────────────────────────────┤
│ CURRENT PLAN CARD                                      │
│ ┌────────────────────────────────────────────────────┐ │
│ │ Starter Plan                             $12.00/mo │ │
│ │ Next renewal date: Nov 1, 2026                     │ │
│ │                                                    │ │
│ │ Seat Utilization: 5 / 5 Seats (100% Full)          │ │
│ │ [████████████████████████████████████████] [Team Full│ │
│ │                                                    │ │
│ │ [ Add Seats / Change Plan                   ] (Pri)│ │
│ └────────────────────────────────────────────────────┘ │
├────────────────────────────────────────────────────────┤
│ BILLING LEDGER HISTORY (Replay Verified)               │
│ • Oct 24, 2026: Failed Renewal Attempt       $12.00 ❌ │
│ • Sep 24, 2026: Successful Monthly Renewal   $12.00 ✅ │
│ • Aug 30, 2026: Prorated Upgrade (+2 Seats)   $3.45 ✅ │
└────────────────────────────────────────────────────────┘
```

- **Hierarchy:** High-urgency Grace/Restricted banner at the top -> Active plan summary with seat progress bar -> Transaction ledger history below.
- **Safety Boundaries:** Highlights confirmed 3-day grace period (`BR-01`) without altering PRD source wording. Displays 100% capacity alert badge as a design recommendation.
- **Illustrative Seat Count (`OQ-06`):** The 5 / 5 seat count is an illustrative example of the Starter plan tier. Whether the Team Owner (and each Manager) occupies one of these billable seats remains unresolved under `OQ-06` (`OWNER_COUNTS_AS_SEAT` configuration flag); neither default nor counting rule is finalized here.

---

## 6. Quality and Anti-Generic Design Checklist

Before approving any screen design or code implementation, Antigravity agents must audit the interface against the following anti-cliché tests:

```
┌────────────────────────────────────────────────────────────────────────┐
│                   ANTI-GENERIC DESIGN QUALITY GATES                    │
├────────────────────┬────────────────────┬──────────────────────────────┤
│ 1. PURPOSEFUL      │ 2. RESTRAINED      │ 3. OPERATIONAL REALISM       │
│    CONTAINERS      │    MOTION          │    (NO FAKE METRICS)         │
├────────────────────┼────────────────────┼──────────────────────────────┤
│ [ ] No identical   │ [ ] No unprompted  │ [ ] Tabular numerals for     │
│     cards for all  │     fade-in-up     │     all times and dollars    │
│     content types  │     loops on lists │ [ ] Real PRD data models     │
│ [ ] Solid fills    │ [ ] Instant tap    │     only (no unbudgeted      │
│     instead of     │     response on    │     vanity stats)            │
│     AI gradients   │     buttons (150ms)│ [ ] Accessible 48pt touch    │
│ [ ] Status badges  │ [ ] Easing is      │     targets on all buttons   │
│     reserved for   │     ease-out on    │ [ ] Clear offline/grace      │
│     critical states│     modal entrances│     banners                  │
└────────────────────┴────────────────────┴──────────────────────────────┘
```

1. **Card Heterogeneity Test:** Are shifts, swaps, and members styled distinctly? If a swap request looks identical to a shift card, redesign it. Shift cards require leading accent bars and tabular hours; swap cards require two-party comparison avatars and approval action trays.
2. **Gradient Elimination Test:** Does the screen use arbitrary purple/pink decorative gradients? If yes, eliminate them. Use solid `#3748D0` (Indigo 600) or clean `#FFFFFF` / `#1E293B` surfaces.
3. **Information Density Test:** Is the screen artificially sparse to mimic a marketing page? Shift workers need dense, scannable information. Ensure 3 to 4 shifts are visible simultaneously without scrolling on a standard 6.1" display.
4. **Numeral Alignment Test:** Do timestamps and dollar figures use tabular numerals? If not, apply `fontVariant: ['tabular-nums']`.
5. **Animation Frequency Test:** Would this animation annoy someone opening the app 15 times a day during a busy shift? If yes, remove it. Reserve animations for user feedback and modal transitions.

---

## 7. Open Decisions and Discrepancy Register

All product questions defined in PRD Section 21 and the graduation task brief remain explicitly preserved:

- **`OQ-01` (Hosting):** Provider selection (Render, Railway, Fly.io) remains open until Phase P0.
- **`OQ-02` (Currency & Recurring Debits):** Catalogue prices are integer USD cents. Test transaction currency and recurring tokenized charges (`/v3/tokenized-charges`) remain unresolved pending Phase P0 sandbox testing.
- **`OQ-03` (Day 2 Billing Warning Quiet Hours):** Day 2 final warning respects quiet hours as default; bypass rule remains open.
- **`OQ-04`:** Permanently removed (deadline expunged).
- **`OQ-05` (Grace Period Duration):** Graduation brief mandates 3 days (`BR-01`); PRD Section 9.10 lists 3 days as proposed. Discrepancy is documented and preserved.
- **`OQ-06` (Seat Occupancy):** Owner/Manager seat counting remains configurable (`OWNER_COUNTS_AS_SEAT`).
- **`OQ-07` (Pre-Payment Onboarding):** Brand-new team restriction to billing screens until first payment remains open.
- **`OQ-08` (Shift-Swap Exchange Model):** Staff request and manager approval is confirmed (`AR-21`); one-way colleague acceptance sequence is a provisional baseline.

---

*This document is the authoritative design brief for Rota interfaces. It must be consulted prior to any UI component implementation in Phase P5.*
