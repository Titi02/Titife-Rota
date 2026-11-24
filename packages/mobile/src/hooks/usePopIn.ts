/**
 * Rota Mobile, badge pop-in animation (REDESIGN_HANDOFF.md section 4.6):
 * 0.35s ease-out, scale 0.85 to 1 with a fade. With reduced motion the values start at rest.
 */

import { useEffect, useRef } from 'react';
import { Animated, Easing } from 'react-native';
import { motion } from '../theme/spacing';

export function usePopIn(reducedMotion: boolean, trigger: unknown = true) {
  const progress = useRef(new Animated.Value(reducedMotion ? 1 : 0)).current;

  useEffect(() => {
    if (reducedMotion) {
      progress.setValue(1);
      return;
    }
    progress.setValue(0);
    const anim = Animated.timing(progress, {
      toValue: 1,
      duration: motion.badgePop,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    anim.start();
    return () => anim.stop();
  }, [reducedMotion, trigger, progress]);

  return {
    opacity: progress,
    transform: [
      {
        scale: progress.interpolate({ inputRange: [0, 1], outputRange: [motion.badgePopFrom, 1] }),
      },
    ],
  };
}
