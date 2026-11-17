---
name: background-jobs-and-notifications
description: >-
  Operational runbook for BullMQ background workers, job retry policies, quiet-hours suppression, and push notification delivery.
  Use when testing queue topologies, job retries, dead-letter lists, recipient timezone quiet hours,
  and Expo push receipt error handling.
---

# Background Jobs and Notifications Skill

This skill provides step-by-step procedures for managing BullMQ workers, job reliability, quiet-hours delays, and push notifications.

---

## 1. BullMQ Worker Configuration (`AR-04`, `NFR-014`)

### Worker Setup Invariants
1. BullMQ queues run on Redis with dedicated connections.
2. Every worker must specify retry options with exponential backoff and jitter:
   ```typescript
   export const defaultJobOptions: JobsOptions = {
     attempts: 5,
     backoff: {
       type: 'exponential',
       delay: 5000, // 5s base delay
     },
     removeOnComplete: { count: 1000 },
     removeOnFail: false, // retain in failed list for diagnostic audit
   };
   ```
3. Workers listen for the `failed` event and log diagnostic details with job payload and error stack to Sentry (`AR-16`).

---

## 2. Quiet-Hours Delivery Scheduling (`AR-64`, `AR-68`, `T-NOTIF-01`)

### Scheduling Procedure
1. When an event triggers a notification, determine recipient time zone and quiet-hours window (`quietHoursStart`, `quietHoursEnd` as local HH:mm).
2. Check if current recipient local time falls within the quiet-hours window.
3. Check for urgency bypass (`FR-117`):
   - A shift change affecting a shift starting within the next 2 hours is **urgent** and delivers immediately (`T-NOTIF-04`).
   - Ordinary billing reminders and standard swaps respect quiet hours (`FR-118`).
4. If non-urgent and inside quiet hours:
   - Calculate delay until the exact moment quiet hours end in the recipient's time zone.
   - Enqueue the job as a delayed BullMQ job (`delay: delayMs`).
   - At execution time, re-verify that the shift has not been cancelled before sending (`FR-120`).

---

## 3. Expo Push Notification Dispatch & Token Cleanup (`AR-61`, `FR-121`)

### Delivery & Receipt Handling
1. Dispatch push notifications to Expo Push API (`POST https://exp.host/--/api/v2/push/send`).
2. Collect push tickets. If a ticket returns error `DeviceNotRegistered`:
   - Immediately delete the push device row from the directory database (`FR-121`).
3. For tickets returning `ok`, record the ticket ID for receipt verification.
4. Schedule a follow-up BullMQ receipt check job 15 minutes later (`POST https://exp.host/--/api/v2/push/getReceipts`).
5. If the receipt indicates `DeviceNotRegistered` or invalid credentials, clean up the device token immediately.
