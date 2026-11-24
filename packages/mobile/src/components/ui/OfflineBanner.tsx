/**
 * Rota Mobile, OfflineBanner (redesign)
 * Neutral tinted Banner while offline; switches to the amber tone once cached data is stale.
 * Authority: REDESIGN_HANDOFF.md section 5; behaviour per AR-25, FR-141, FR-143 (unchanged)
 */

import React from 'react';
import { ViewStyle } from 'react-native';
import { WifiOff, AlertTriangle } from 'lucide-react-native';
import { strings } from '../../strings/en';
import { Banner } from './Banner';

export interface OfflineBannerProps {
  lastUpdated?: string;
  isStaleWarning?: boolean;
  style?: ViewStyle;
}

export const OfflineBanner: React.FC<OfflineBannerProps> = ({
  lastUpdated,
  isStaleWarning = false,
  style,
}) => {
  const message =
    strings.banners.offlineMessage +
    (lastUpdated ? ` (${strings.banners.offlineLastUpdatedPrefix} ${lastUpdated})` : '') +
    (isStaleWarning ? `. ${strings.banners.offlineStaleWarning}` : '');

  return (
    <Banner
      tone={isStaleWarning ? 'warning' : 'neutral'}
      icon={isStaleWarning ? AlertTriangle : WifiOff}
      title={strings.banners.offlineTitle}
      message={message}
      accessibilityLabel={`${strings.banners.offlineTitle}. ${message}`}
      style={style}
    />
  );
};
