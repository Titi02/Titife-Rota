# Mobile Architecture Rules

**Authority:** PRD Sections 1.2, 5, 7, 8, 12  
**Scope:** Applies to React Native, Expo, mobile screens, local storage, state management, and network synchronization.

---

## 1. Platform & Tooling Standards

- **Framework:** React Native with Expo, built for Android development via EAS Build (`AR-01`, `AR-07`).
- **Lists:** Use `@shopify/flash-list` (`FlashList`) for shift calendars, member rosters, and activity feeds (`AR-28`). Standard `FlatList` or `ScrollView` must not be used for unbounded collections.
- **Navigation:** Standard Expo Router / React Navigation structured by role and auth state. Deep linking must route taps directly to the referenced shift, swap, or billing screen (`AR-62`).

---

## 2. Secure Token Storage & Zero Secrets

- **Hardware Storage (`AR-38`, `FR-006`):**
  - Access tokens, refresh tokens, and authentication session keys must be stored strictly in `expo-secure-store`.
  - `AsyncStorage` is strictly forbidden for authentication tokens, passwords, or payment references.
- **Client Bundle Safety (`NFR-010`):**
  - Never embed `FLW_SECRET_KEY`, `FLW_SECRET_HASH`, database credentials, or server-side API keys in the client bundle. Only public client identifiers are permissible.

---

## 3. State Management & Offline Capabilities

- **Server State:** TanStack Query (`AR-32`) handles caching, refetching, and pagination.
  - Query keys must follow deterministic hierarchical patterns (e.g., `['shifts', teamId, month]`).
  - Refresh queries automatically on app foregrounding, network reconnect, and pull-to-refresh (`AR-24`).
- **Client State:** Zustand (`AR-33`) handles localized transient UI state (active team selection, theme toggle, calendar view modes).
- **Offline Viewing (`AR-25`, `R-16`):**
  - Cache upcoming shifts in client storage for offline reading.
  - Offline mutation writes are not supported in v1; the UI must indicate offline read-only status when disconnected.
  - Clear all cached shift data and user details immediately upon user logout (`FR-010`).

---

## 4. UI Invariants & User Settings

- **Time Zones & Quiet Hours (`AR-64`, `AR-65`):**
  - Time zones must use IANA time zone strings (e.g., `Europe/London`, `Africa/Lagos`).
  - Quiet hours are configured locally in HH:mm but synchronized to the server for notification suppression (`AR-67`).
  - Optimistic updates may be used for user settings, rolling back with toast notification if server mutation rejects.
