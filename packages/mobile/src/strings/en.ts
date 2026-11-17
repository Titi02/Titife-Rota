/**
 * Rota Mobile — Externalized UI String Resources (English)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md FR-138, NFR-034, Section 12.4
 */

export const strings = {
  common: {
    back: 'Back',
    cancel: 'Cancel',
    confirm: 'Confirm',
    close: 'Close',
    dismiss: 'Dismiss',
    retry: 'Retry',
    save: 'Save',
    loading: 'Loading...',
    youBadge: 'You',
    previewBadge: 'Preview',
    today: 'Today',
  },
  tabs: {
    schedule: 'Schedule',
    activity: 'Activity',
    swaps: 'Swaps',
    team: 'Team',
    settings: 'Settings',
  },
  banners: {
    offlineTitle: 'Offline — Viewing Cached Shifts',
    offlineMessage: 'Updates and edits are disabled until connection returns.',
    offlineLastUpdatedPrefix: 'Last updated:',
    offlineStaleWarning: 'May be out of date',
    restrictedTitle: 'Team Workspace Restricted',
    restrictedMessage:
      'Shift editing and new scheduling are locked due to a past-due subscription.',
    restrictedAction: 'Go to Billing',
    graceTitlePrefix: 'Grace Period Active',
    graceMessage:
      'Renewal payment failed. Update billing details to prevent team restriction.',
    graceAction: 'Update Billing',
  },
  welcome: {
    title: 'Rota',
    tagline: 'Simple shift scheduling and team coordination for small businesses',
    pillar1Title: 'No Double-Booked Shifts',
    pillar1Desc:
      'Publish clear weekly schedules with automatic overlap checks and instant team updates.',
    pillar2Title: 'Fast Shift Swaps',
    pillar2Desc:
      'Staff request coverage in two taps while managers review and approve in one place.',
    pillar3Title: 'Clear Per-Seat Plans',
    pillar3Desc:
      'Predictable monthly pricing that scales cleanly as your roster grows.',
    createAccount: 'Create Account',
    signIn: 'Sign In',
    inviteLink: 'Have a team invite link? Preview here',
  },
  shifts: {
    scheduled: 'Scheduled',
    inProgress: 'In Progress',
    completed: 'Completed',
    pendingSwap: 'Pending Swap',
    noShiftsTitle: 'No Shifts Scheduled',
    noShiftsMine: 'You have no shifts assigned for this date.',
    noShiftsAll: 'There are no shifts scheduled for any team member on this date.',
  },
  swaps: {
    screenTitle: 'Shift Swaps',
    screenSubtitle: 'Swap requests and approval queue',
    requestTitle: 'Request Shift Swap',
    detailTitle: 'Swap Details',
    tabMine: 'My Swaps',
    tabReview: 'To Review',
    filterAll: 'All',
    filterPending: 'Open',
    filterPendingColleague: 'Awaiting Colleague',
    filterPendingManager: 'Pending Approval',
    filterResolved: 'Resolved',
    pendingColleague: 'Awaiting Colleague',
    pendingManager: 'Pending Approval',
    approved: 'Approved',
    rejected: 'Rejected',
    declined: 'Declined',
    cancelled: 'Cancelled',
    expired: 'Expired',
    accept: 'Accept',
    decline: 'Decline',
    approve: 'Approve',
    reject: 'Reject',
    cancelRequest: 'Cancel Request',
    viewSwapDetails: 'View Swap Details',
    requestSwapAction: 'Request Shift Swap',
    takeoverExplainerTitle: 'One-Way Shift Takeover',
    takeoverExplainerBody:
      'Your selected colleague must accept coverage first. Once accepted, an uninvolved Owner or Manager reviews and approves the transfer.',
    selectColleagueLabel: 'Select Replacement Colleague',
    noteLabel: 'Note for Colleague & Manager (Optional)',
    notePlaceholder: 'Share why you need coverage or any shift handoff details...',
    submitRequestAction: 'Send Swap Request',
    selfApprovalNotice:
      'You cannot approve or reject a swap in which you are the requester or target colleague.',
    emptyMineTitle: 'No Swap Requests Yet',
    emptyMineMessage:
      'When you request a shift swap or a colleague offers you one, it will appear here.',
    emptyReviewTitle: 'Approval Queue Clear',
    emptyReviewMessage:
      'There are no colleague-accepted swaps awaiting Owner or Manager review right now.',
    emptyFilterTitle: 'No Matching Swaps',
    emptyFilterMessage:
      'Try clearing the status filter or pull down to refresh swap activity.',
    emptyColleaguesTitle: 'No Eligible Colleagues',
    emptyColleaguesMessage:
      'Invite another team member before requesting shift coverage.',
    swapNotFoundTitle: 'Swap Request Not Found',
    swapNotFoundMessage:
      'This swap request could not be found or you do not have permission to view it.',
    loadErrorTitle: 'Unable to Load Swaps',
    restrictedActionsNotice:
      'Swap actions are locked while this workspace subscription requires billing attention.',
    acceptConfirmTitle: 'Accept Shift Swap?',
    acceptConfirmMessage:
      'Accepting notifies a Manager or Owner for final review. You will take over this shift only once approved.',
    declineConfirmTitle: 'Decline Shift Swap?',
    declineConfirmMessage:
      'Your colleague will be notified that you cannot cover this shift.',
    cancelConfirmTitle: 'Cancel Swap Request?',
    cancelConfirmMessage:
      'This withdraws your swap request immediately. Your shift assignment remains unchanged.',
    approveConfirmTitle: 'Approve & Reassign Shift?',
    approveConfirmMessage:
      'Approving transfers this shift immediately after confirming there are no schedule overlaps.',
    rejectConfirmTitle: 'Reject Swap Request?',
    rejectConfirmMessage:
      'The shift will remain assigned to the original team member.',
    decisionReasonLabel: 'Decision Reason (Optional)',
    decisionReasonPlaceholder: 'Add a note explaining your decision...',
  },
  activity: {
    screenTitle: 'Activity Feed',
    screenSubtitle: 'Workspace event timeline',
    caughtUp: "You're all caught up",
    emptyTitle: 'No Activity Yet',
    emptyMessage: 'Schedule updates, swap decisions, and roster events will appear here.',
    loadErrorTitle: 'Unable to Load Activity',
    loadErrorMessage: 'We could not load team activity. Please check your connection and try again.',
    loadMoreError: 'Could not load more activity. Tap to retry',
    loadingMore: 'Loading more updates...',
    readOnlyNotice:
      'Activity feed is read-only. Schedule edits and swap requests are restricted while billing requires attention.',
    types: {
      shiftCreated: 'published a shift',
      shiftUpdated: 'updated a shift',
      shiftDeleted: 'deleted a shift',
      swapRequested: 'requested a shift swap',
      swapAccepted: 'accepted shift swap coverage',
      swapDeclined: 'declined shift swap request',
      swapApproved: 'approved shift swap',
      swapRejected: 'rejected shift swap',
      swapCancelled: 'cancelled shift swap',
      swapExpired: 'Shift swap request expired',
    },
  },
  auth: {
    sessionExpiredNotice: 'Your session has expired or is no longer valid. Please sign in again.',
    sessionRevokedNotice:
      'Your session was signed out for security because a previously used session token was presented. Please sign in again.',
    logoutConfirmTitle: 'Sign out of this device?',
    logoutConfirmMessage: 'Your local session and cached workspace credentials on this device will be removed.',
    logoutAllConfirmTitle: 'Sign out of all devices?',
    logoutAllConfirmMessage:
      'This will immediately revoke access across every phone and browser signed into your Rota account.',
    googleUnavailableHint:
      'Google Sign-In is disabled until OAuth configuration and account-linking rules are finalized.',
  },
  onboarding: {
    createTeamTitle: 'Create Team',
    createTeamSubtitle:
      'Name your team workspace to begin. You will start as the workspace Owner.',
    teamNameLabel: 'Team Workspace Name',
    teamNamePlaceholder: 'e.g. Bluefin Kitchen, St. Mary Clinic',
    teamNameHelper: 'Between 2 and 60 characters.',
    endpointUnavailableTitle: 'Backend Service Unavailable',
    createTeamEndpointUnavailable:
      'POST /v1/teams is not yet mounted on the connected Rota server. Team creation cannot complete until the server team endpoints are enabled.',
    invitePreviewUnavailable:
      'GET /v1/invites/:token/preview is not yet mounted on the connected Rota server. Please enter your token carefully or check back once invite endpoints are live.',
    inviteAcceptUnavailable:
      'POST /v1/invites/accept is not yet mounted on the connected Rota server. Your invite token is saved cleanly until the server invite endpoints are enabled.',
  },
  notFound: {
    titleNotFound: 'Item No Longer Available',
    titleNoAccess: 'Workspace Access Required',
    titleForbidden: 'Permission Required',
    titleInvalidLink: 'Link Not Recognized',
    titleMagicDisabled: 'Magic Link Sign-In Disabled',
  },
  team: {
    rosterTitle: 'Team Roster',
    rosterSubtitleFallback: 'Workspace',
    tabMembers: 'Members',
    tabInvites: 'Invites',
    searchPlaceholder: 'Search team members...',
    searchAccessibilityLabel: 'Search team members by name or role',
    clearSearchLabel: 'Clear search',
    seatUsageTitle: 'Seat Capacity',
    teamFullBadge: 'Team Full',
    upgradeSeatsAction: 'Manage Plan & Seats',
    inviteMemberAction: 'Invite Member',
    inviteMemberBlockedRestricted:
      'Subscription attention is required before inviting new members.',
    inviteMemberBlockedFull:
      'All plan seats are occupied or reserved by pending invites.',
    readOnlyRosterNotice:
      'Read-only directory. Only the workspace Owner can invite members, change roles, or remove staff.',
    emptyMembersTitle: 'No Members Found',
    emptyMembersMessage:
      'Try adjusting your search query or pull down to refresh the roster.',
    emptyInvitesTitle: 'No Pending Invites',
    emptyInvitesMessage:
      'Invitations you send will appear here until they are accepted, revoked, or expire.',
    rosterLoadErrorTitle: 'Unable to Load Team Roster',
    invitesLoadErrorTitle: 'Unable to Load Invitations',
    revokeInviteAction: 'Revoke',
    revokeInviteConfirmTitle: 'Revoke Invitation?',
    revokeInviteConfirmMessage:
      'This pending invitation will be cancelled immediately and its reserved seat will be released.',
    revokeInviteConfirmButton: 'Revoke Invite',
    revokeInviteSuccessTitle: 'Invitation Revoked',
    revokeInviteSuccessMessage:
      'The invitation was revoked and its reserved seat has been released.',
    inviteHistoryNoticeTitle: 'Single-Use Invitation Security',
    inviteHistoryNoticeMessage:
      'For security, invitation tokens are stored hashed and cannot be recovered after creation. Create a new link to share or revoke any pending invite below.',
    inviteTitle: 'Invite Staff',
    inviteRoleSectionTitle: 'Assign Role',
    roleManagerLabel: 'Manager',
    roleManagerDesc:
      'Create, edit, and publish shifts, and approve staff shift swaps.',
    roleStaffLabel: 'Staff',
    roleStaffDesc:
      'View published schedules, track upcoming shifts, and request swaps.',
    inviteMethodEmail: 'Email',
    inviteMethodLink: 'Share Link',
    inviteEmailSectionTitle: 'Email Invitation',
    inviteEmailLabel: 'Colleague Email Address',
    inviteEmailPlaceholder: 'colleague@company.com',
    inviteEmailSubmit: 'Send Email Invite',
    inviteLinkSectionTitle: 'Shareable Invite Link',
    inviteLinkDescription:
      'Generate a single-use invitation link reserving 1 workspace seat for 7 days. The link can only be shared immediately upon creation.',
    inviteLinkSubmit: 'Create & Share Link',
    inviteLinkCreatedTitle: 'Invite Link Created',
    inviteLinkTransientNote:
      'Held only in memory for this screen. Once you leave, create a new link or revoke the pending invite from Team Roster.',
    inviteLinkShareAgain: 'Share Invite Link',
    inviteLinkSharedToast: 'Invitation link shared.',
    inviteSuccessTitle: 'Invitation Sent',
    inviteSeatFullTitle: 'Team Seat Limit Reached',
    inviteSeatFullMessage:
      'Upgrade your seat capacity or revoke a pending invite to free up a seat.',
    inviteOwnerOnlyMessage:
      'Only workspace Owners can invite new members and manage team seats.',
    memberDetailTitle: 'Member Details',
    memberDetailJoinedPrefix: 'Joined',
    memberReadOnlyNotice:
      'Read-only member view. Only the workspace Owner can edit roles or remove members.',
    memberOwnerProtectedNotice:
      'Workspace Owner membership cannot be downgraded or removed here.',
    memberRoleSectionTitle: 'Workspace Role',
    saveRoleAction: 'Save Role',
    roleUpdatedToastTitle: 'Role Updated',
    removeMemberSectionTitle: 'Remove from Team',
    removeMemberDescription:
      'Removing a member revokes their workspace access immediately. Members with upcoming shifts must have those shifts reassigned first.',
    removeMemberAction: 'Remove from Team',
    removeMemberConfirmTitle: 'Remove Team Member?',
    removeMemberConfirmMessagePrefix: 'Are you sure you want to remove',
    removeMemberConfirmButton: 'Remove Member',
    removeMemberSuccessTitle: 'Member Removed',
    removeMemberSuccessMessageSuffix: 'has been removed from this team.',
    blockingShiftsTitle: 'Upcoming Shifts Must Be Reassigned',
    blockingShiftsMessage:
      'This member still has upcoming scheduled shifts. Reassign or remove these shifts in Schedule before removing them.',
    openScheduleAction: 'Open Schedule',
    memberNotFoundTitle: 'Member Not Found',
    memberNotFoundMessage:
      'This team member may have been removed or you switched workspaces.',
    backToTeamAction: 'Back to Team Roster',
  },
  settings: {
    screenTitle: 'Settings',
    screenSubtitle: 'Account preferences & app configuration',
    // Sections
    sectionProfile: 'Profile & Account',
    sectionAppearance: 'Appearance',
    sectionRegional: 'Time Zone & Language',
    sectionNotifications: 'Notifications',
    sectionQuietHours: 'Quiet Hours',
    sectionDevices: 'Device Management',
    sectionSecurity: 'Security',

    // Profile
    profileNameLabel: 'Display Name',
    profileEmailLabel: 'Email Address',
    profileRoleLabel: 'Workspace Role',
    profileReadOnlyNotice: 'Display name and email are read-only in v1.',

    // Appearance
    themeTitle: 'Theme',
    themeDescription: 'Choose how Rota looks on your device',
    themeLight: 'Light',
    themeDark: 'Dark',
    themeSystem: 'System',
    themeSystemDescription: 'Follows your device’s system appearance setting',

    // Regional / Time Zone
    timeZoneTitle: 'Time Zone',
    timeZoneDescription: 'Shift dates and times are displayed in this time zone',
    timeZoneSearchPlaceholder: 'Search time zones...',
    languageTitle: 'Language',
    languageDescription: 'English is the only supported language in v1',
    languageEnglish: 'English (US)',

    // Notifications
    notificationsTitle: 'Notification Preferences',
    notificationsDescription: 'Manage when Rota sends push notifications to your devices',
    notifyShiftsTitle: 'Shift Assignments & Updates',
    notifyShiftsDescription: 'Notify when new shifts are published or times are edited',
    notifySwapsTitle: 'Shift Swap Requests',
    notifySwapsDescription: 'Notify when colleague requests a swap or manager decides',
    notifyBillingTitle: 'Billing & Plan Alerts',
    notifyBillingDescription: 'Notify when payment receipts or subscription alerts occur',

    // Quiet Hours
    quietHoursTitle: 'Quiet Hours',
    quietHoursDescription: 'Suppress non-critical shift notifications during this window',
    quietHoursToggle: 'Enable Quiet Hours',
    quietHoursStartLabel: 'Start Time',
    quietHoursEndLabel: 'End Time',
    quietHoursOvernightNotice: 'Overnight quiet window across midnight is supported',

    // Device Management
    devicesTitle: 'Registered Devices',
    devicesDescription: 'Devices authorized to receive push notifications for your account',
    deviceCurrentBadge: 'This Device',
    deviceRegisteredPrefix: 'Registered',
    deviceUnregisterAction: 'Unregister',
    deviceUnregisterConfirmTitle: 'Unregister Device?',
    deviceUnregisterConfirmMessage: 'This device will stop receiving push notifications until re-registered.',
    deviceUnregisterSuccessToast: 'Device unregistered successfully',

    // Password
    changePasswordTitle: 'Change Password',
    changePasswordDescription: 'Update your account login password',
    currentPasswordLabel: 'Current Password',
    currentPasswordPlaceholder: 'Enter current password',
    newPasswordLabel: 'New Password',
    newPasswordPlaceholder: 'Enter new password (10–128 characters)',
    confirmNewPasswordLabel: 'Confirm New Password',
    confirmNewPasswordPlaceholder: 'Re-enter new password',
    passwordRequirements: 'Password must be between 10 and 128 characters',
    changePasswordSubmit: 'Update Password',
    passwordChangedSuccessTitle: 'Password Updated',
    passwordChangedSuccessMessage: 'Your password has been changed. Other device sessions were revoked for security.',

    // States & Toasts
    loading: 'Loading settings...',
    saving: 'Saving changes...',
    saveChanges: 'Save Changes',
    savedSuccessToast: 'Settings saved successfully',
    discardChanges: 'Discard Changes',
    unsavedChangesTitle: 'Unsaved Changes',
    unsavedChangesMessage: 'You have unsaved changes. Discard them before leaving?',

    // Errors
    errors: {
      loadFailed: 'Unable to load your settings. Pull down to retry.',
      saveFailed: 'Unable to save settings. Please check your connection and retry.',
      invalidTimeZone: 'The selected time zone is invalid.',
      quietHoursInvalid: 'Quiet hours start time cannot equal end time.',
      invalidPushToken: 'The push notification token is invalid.',
      deviceNotFound: 'Device registration was not found.',
      invalidCredentials: 'The current password entered is incorrect.',
      passwordTooShort: 'New password must be at least 10 characters long.',
      passwordsDoNotMatch: 'New password and confirmation do not match.',
      currentPasswordRequired: 'Please enter your current password.',
      networkError: 'Unable to reach the server. Showing cached settings.',
      rateLimited: 'Too many requests. Please wait a moment before trying again.',
      unexpected: 'An unexpected error occurred. Please try again.',
    },
  },
  billing: {
    screenTitle: 'Billing & Seats',
    screenSubtitle: 'Plan tier, seat capacity, and immutable ledger',
    planPickerTitle: 'Choose a Plan',
    checkoutReturnTitle: 'Payment Verification',
    seatsIncluded: 'seats included',
    perExtraSeat: 'per extra seat',
    currentPlanSection: 'Current Subscription',
    noActivePlan: 'No Active Subscription',
    noActivePlanDesc: 'Subscribe to a paid plan to unlock team scheduling and roster invites.',
    viewPlansAction: 'View Available Plans',
    changePlanAction: 'Change Plan / Seats',
    retryPaymentAction: 'Retry Payment',
    cancelSubscriptionAction: 'Cancel Subscription',
    cancelModalTitle: 'Cancel Subscription?',
    cancelModalMessage:
      'Your team will retain access until the end of the current billing cycle. After that, scheduling will be locked.',
    confirmCancelAction: 'Confirm Cancellation',
    gracePeriodTitle: 'Payment Grace Period Active',
    gracePeriodDesc:
      'Renewal payment failed. Please retry payment within 3 days to avoid team scheduling restriction.',
    restrictedTitle: 'Team Workspace Restricted',
    restrictedDesc:
      'Scheduling privileges are locked due to past-due payment. Retry payment to restore full team access.',
    cancelAtPeriodEndTitle: 'Subscription Scheduled to Cancel',
    cancelAtPeriodEndDesc: 'Your subscription will not renew after the current billing cycle ends.',
    pendingChangeTitle: 'Scheduled Plan Change',
    pendingChangeDesc: 'A scheduled downgrade will take effect at the start of your next billing cycle.',
    creditBalanceTitle: 'Available Ledger Credit',
    nextBillingDate: 'Next Billing Date',
    periodEnds: 'Period Ends',
    ledgerSection: 'Billing Ledger',
    ledgerSubtitle: 'Immutable double-entry transaction record',
    noLedgerEntries: 'No transactions recorded on this team ledger yet.',
    stepperTitle: 'Seat Quantity',
    stepperMinNotice: 'Cannot reduce seats below active team member count.',
    quoteSummaryTitle: 'Pricing Quote',
    quoteDueNow: 'Due Today',
    quoteCreditApplied: 'Ledger Credit Applied',
    quoteNextRenewal: 'Next Monthly Renewal',
    quoteEffectiveImmediate: 'Applies immediately',
    quoteEffectivePeriodEnd: 'Applies at period end',
    quoteExpiringNotice: 'Quote expires in',
    proceedToCheckout: 'Proceed to Checkout',
    confirmPlanChange: 'Confirm Plan Update',
    checkoutOpening: 'Opening Flutterwave Checkout...',
    verifyingTitle: 'Verifying Payment with Provider...',
    verifyingDesc:
      'Please wait while our server securely verifies your transaction with Flutterwave.',
    paymentVerifiedTitle: 'Payment Verified & Plan Activated!',
    paymentVerifiedDesc:
      'Your subscription has been updated. Team scheduling and invite privileges are active.',
    paymentFailedTitle: 'Payment Failed or Declined',
    paymentFailedDesc:
      'The transaction was not completed or was declined. Your subscription was not changed.',
    paymentTimeoutTitle: 'Verification Still in Progress',
    paymentTimeoutDesc:
      'Your payment was submitted. Our webhook processor is finalizing verification. Your workspace will update automatically.',
    returnToWorkspace: 'Return to Workspace',
    checkBillingStatus: 'View Billing Details',
    tryAgainAction: 'Try Again',
    coldStartDeepLinkTitle: 'Transaction Reference Received',
    coldStartDeepLinkDesc:
      'Your return reference was received. Please check your team billing status to confirm activation.',
  },
} as const;

