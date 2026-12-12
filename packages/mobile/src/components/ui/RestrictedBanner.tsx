/**
 * Rota Mobile, RestrictedBanner (redesign)
 * Grace period (amber) and restricted (red) billing banners. The action stays Owner-only.
 * Authority: REDESIGN_HANDOFF.md section 5; behaviour per FR-100, BR-01 (unchanged)
 */

import React from 'react';
import { ViewStyle } from 'react-native';
import { ShieldAlert, Clock, CreditCard } from 'lucide-react-native';
import { strings } from '../../strings/en';
import { accessStateToBannerStatus } from '../../utils/roles';
import { Banner } from './Banner';

export type RestrictedBannerType = 'restricted' | 'grace' | 'no_subscription';

export function toRestrictedBannerType(statusOrAccessState: unknown): RestrictedBannerType {
  const status = accessStateToBannerStatus(statusOrAccessState);
  if (status === 'grace') return 'grace';
  if (status === 'no_subscription') return 'no_subscription';
  return 'restricted';
}

export interface RestrictedBannerProps {
  type: RestrictedBannerType;
  graceDay?: number; // 1 to 3
  isOwner?: boolean;
  onPressAction?: () => void;
  onDismiss?: () => void;
  dismissLabel?: string;
  style?: ViewStyle;
}

export const RestrictedBanner: React.FC<RestrictedBannerProps> = ({
  type,
  graceDay = 1,
  isOwner = false,
  onPressAction,
  onDismiss,
  dismissLabel,
  style,
}) => {
  const isNoSubscription = type === 'no_subscription';
  const isRestricted = type === 'restricted';
  const canAct = isOwner && Boolean(onPressAction);

  let tone: 'error' | 'warning' = 'error';
  let icon = ShieldAlert;
  let title: string = strings.banners.restrictedTitle;
  let message: string = strings.banners.restrictedMessage;
  let actionLabel: string | undefined = canAct ? strings.banners.restrictedAction : undefined;

  if (isNoSubscription) {
    tone = 'warning';
    icon = CreditCard;
    title = strings.banners.noSubscriptionTitle;
    message = strings.banners.noSubscriptionMessage;
    actionLabel = canAct ? strings.banners.noSubscriptionAction : undefined;
  } else if (!isRestricted) {
    tone = 'warning';
    icon = Clock;
    title = strings.ui.graceDayTitle(graceDay);
    message = strings.banners.graceMessage;
    actionLabel = canAct ? strings.banners.graceAction : undefined;
  }

  return (
    <Banner
      tone={tone}
      icon={icon}
      title={title}
      message={message}
      actionLabel={actionLabel}
      onAction={canAct ? onPressAction : undefined}
      onDismiss={onDismiss}
      dismissLabel={dismissLabel}
      style={style}
    />
  );
};
