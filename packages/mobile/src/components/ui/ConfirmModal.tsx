/**
 * Rota UI Component, ConfirmModal (redesign)
 * Bottom sheet over a scrim: grabber, tinted icon tile, title (Jakarta 800, 20), message,
 * then Cancel (outline pill) and Confirm (primary, or solid red when destructive) side by side.
 * The sheet rises 24pt on open; with reduced motion it appears in place.
 * Authority: REDESIGN_HANDOFF.md section 5 and Appendix A (confirm sheets)
 */

import React, { useEffect, useRef } from 'react';
import { Modal, View, Text, Pressable, StyleSheet, Animated, Easing } from 'react-native';
import { AlertTriangle, LucideIcon } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/ThemeContext';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { typography } from '../../theme/typography';
import { spacing, radii, motion } from '../../theme/spacing';
import { Button } from './Button';
import { strings } from '../../strings/en';

export interface ConfirmModalProps {
  visible: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'default' | 'destructive';
  /** Icon shown in the tinted tile. Defaults to a warning triangle for destructive sheets. */
  icon?: LucideIcon;
  isLoading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  visible,
  title,
  message,
  confirmLabel = strings.common.confirm,
  cancelLabel = strings.common.cancel,
  variant = 'default',
  icon,
  isLoading = false,
  onConfirm,
  onCancel,
}) => {
  const { theme } = useTheme();
  const reducedMotion = useReducedMotion();
  const insets = useSafeAreaInsets();
  const isDestructive = variant === 'destructive';
  const rise = useRef(new Animated.Value(reducedMotion ? 0 : 24)).current;

  useEffect(() => {
    if (!visible) return;
    if (reducedMotion) {
      rise.setValue(0);
      return;
    }
    rise.setValue(24);
    Animated.timing(rise, {
      toValue: 0,
      duration: motion.timing.normal,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [visible, reducedMotion, rise]);

  const TileIcon: LucideIcon | undefined = icon ?? (isDestructive ? AlertTriangle : undefined);
  const tile = isDestructive ? theme.accents.red : theme.accents.green;

  return (
    <Modal
      visible={visible}
      transparent={true}
      animationType={reducedMotion ? 'none' : 'fade'}
      onRequestClose={onCancel}
    >
      <View style={[styles.scrim, { backgroundColor: theme.surface.overlay }]}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={isLoading ? undefined : onCancel}
          accessibilityRole="button"
          accessibilityLabel={strings.common.close}
        />
        <Animated.View
          accessibilityViewIsModal={true}
          style={[
            styles.sheet,
            {
              backgroundColor: theme.surface.modal,
              paddingBottom: Math.max(insets.bottom, spacing[4]) + spacing[4],
              transform: [{ translateY: rise }],
            },
          ]}
        >
          <View style={[styles.grabber, { backgroundColor: theme.border.field }]} />

          {TileIcon ? (
            <View style={[styles.iconTile, { backgroundColor: tile.bg }]}>
              <TileIcon size={24} color={tile.icon} strokeWidth={1.8} />
            </View>
          ) : null}

          <View style={styles.copy}>
            <Text style={[styles.title, { color: theme.text.primary }]} accessibilityRole="header">
              {title}
            </Text>
            <Text style={[styles.message, { color: theme.text.secondary }]}>{message}</Text>
          </View>

          <View style={styles.actionsRow}>
            <Button
              label={cancelLabel}
              variant="outline"
              size="md"
              isDisabled={isLoading}
              onPress={onCancel}
              accessibilityLabel={cancelLabel}
              style={styles.actionButton}
            />
            <Button
              label={confirmLabel}
              variant={isDestructive ? 'destructive' : 'primary'}
              size="md"
              isLoading={isLoading}
              onPress={onConfirm}
              accessibilityLabel={confirmLabel}
              style={styles.actionButton}
            />
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  scrim: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    width: '100%',
    borderTopLeftRadius: radii.hero,
    borderTopRightRadius: radii.hero,
    paddingTop: spacing[3],
    paddingHorizontal: spacing[6],
    gap: spacing[4],
  },
  grabber: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: radii.pill,
  },
  iconTile: {
    width: 52,
    height: 52,
    borderRadius: radii.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copy: {
    gap: 6,
  },
  title: {
    ...typography.title2,
  },
  message: {
    ...typography.body,
    lineHeight: 21,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  actionButton: {
    flex: 1,
  },
});
