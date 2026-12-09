/**
 * Rota UI Component, ErrorBanner (redesign)
 * Red-tinted Banner with a single message and optional dismiss.
 * Authority: REDESIGN_HANDOFF.md section 5
 */

import React from 'react';
import { ViewStyle } from 'react-native';
import { strings } from '../../strings/en';
import { Banner } from './Banner';

export interface ErrorBannerProps {
  message: string;
  title?: string;
  actionLabel?: string;
  onAction?: () => void;
  onDismiss?: () => void;
  style?: ViewStyle;
}

export const ErrorBanner: React.FC<ErrorBannerProps> = ({
  message,
  title,
  actionLabel,
  onAction,
  onDismiss,
  style,
}) => {
  if (!message) return null;
  return (
    <Banner
      tone="error"
      title={title}
      message={message}
      actionLabel={actionLabel}
      onAction={onAction}
      onDismiss={onDismiss}
      dismissLabel={strings.ui.dismissError}
      style={style}
    />
  );
};
