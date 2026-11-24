/**
 * Rota Mobile, No Access / Not Found Screen (redesign: design-reference NoAccessNotFound)
 * One StateScreen per situation: not found (blue), no workspace (amber), forbidden (red),
 * invalid link (blue), plus magic link disabled. The primary return action and its
 * destinations are unchanged; the secondary action only goes back or to an existing route.
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 12.2 & Section 12.3
 */

import React from 'react';
import { Link2, Link2Off, Search, ShieldAlert, UserX, LucideIcon } from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { StateScreen, StateTone, StateAction } from '../components/ui/StateScreen';
import { useAppStore, NotFoundReason } from '../state/appStore';
import { strings } from '../strings/en';

interface ReasonCopy {
  code: string;
  title: string;
  body: string;
  hint: string;
  tone: StateTone;
  icon: LucideIcon;
}

function getReasonCopy(reason: NotFoundReason): ReasonCopy {
  switch (reason) {
    case 'no_access':
      return {
        code: strings.notFound.codeNoAccess,
        title: strings.notFound.titleNoAccess,
        body: strings.notFound.bodyNoAccess,
        hint: strings.notFound.hintNoAccess,
        tone: 'amber',
        icon: UserX,
      };
    case 'forbidden':
      return {
        code: strings.notFound.codeForbidden,
        title: strings.notFound.titleForbidden,
        body: strings.notFound.bodyForbidden,
        hint: strings.notFound.hintForbidden,
        tone: 'red',
        icon: ShieldAlert,
      };
    case 'invalid_link':
      return {
        code: strings.notFound.codeInvalidLink,
        title: strings.notFound.titleInvalidLink,
        body: strings.notFound.bodyInvalidLink,
        hint: strings.notFound.hintInvalidLink,
        tone: 'blue',
        icon: Link2,
      };
    case 'magic_link_disabled':
      return {
        code: strings.notFound.codeMagicDisabled,
        title: strings.notFound.titleMagicDisabled,
        body: strings.notFound.bodyMagicDisabled,
        hint: strings.notFound.hintMagicDisabled,
        tone: 'blue',
        icon: Link2Off,
      };
    case 'not_found':
    default:
      return {
        code: strings.notFound.codeNotFound,
        title: strings.notFound.titleNotFound,
        body: strings.notFound.bodyNotFound,
        hint: strings.notFound.hintNotFound,
        tone: 'blue',
        icon: Search,
      };
  }
}

export const NoAccessNotFoundScreen: React.FC = () => {
  const { isAuthenticated, activeTeam, navigateTo, navigateToSchedule, goBack } = useAuth();
  const reason = useAppStore((s) => s.notFoundReason);
  const customDetail = useAppStore((s) => s.notFoundContext);

  const copy = getReasonCopy(reason);

  const primaryLabel = !isAuthenticated
    ? strings.notFound.backToWelcome
    : activeTeam
    ? strings.notFound.returnToSchedule
    : strings.notFound.returnToOnboarding;

  const handleReturn = () => {
    if (!isAuthenticated) {
      navigateTo('welcome');
    } else if (activeTeam) {
      navigateToSchedule();
    } else {
      navigateTo('onboarding');
    }
  };

  // Secondary action always goes back (no new routes). Forbidden comes from Settings, so it says so.
  const secondary: StateAction = {
    label: reason === 'forbidden' ? strings.notFound.backToSettings : strings.notFound.goBack,
    onPress: goBack,
  };

  return (
    <StateScreen
      tone={copy.tone}
      badge="ring"
      icon={copy.icon}
      code={copy.code}
      title={copy.title}
      body={customDetail || copy.body}
      hint={copy.hint}
      role="alert"
      primaryAction={{ label: primaryLabel, onPress: handleReturn }}
      secondaryAction={secondary}
    />
  );
};
