/**
 * Rota UI Component — ConfirmModal
 * Authority: docs/ROTA_DESIGN_SYSTEM.md Section 6.2, 8.1, 8.2 & PRD Section 12.2
 */

import React from 'react';
import {
  Modal,
  View,
  Text,
  Pressable,
  StyleSheet,
} from 'react-native';
import { AlertTriangle } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { typography } from '../../theme/typography';
import { spacing, radii, elevation } from '../../theme/spacing';
import { Button } from './Button';
import { strings } from '../../strings/en';

export interface ConfirmModalProps {
  visible: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'default' | 'destructive';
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
  isLoading = false,
  onConfirm,
  onCancel,
}) => {
  const { theme } = useTheme();
  const reducedMotion = useReducedMotion();
  const isDestructive = variant === 'destructive';

  return (
    <Modal
      visible={visible}
      transparent={true}
      animationType={reducedMotion ? 'none' : 'fade'}
      onRequestClose={onCancel}
    >
      <Pressable
        style={[styles.backdrop, { backgroundColor: theme.surface.overlay }]}
        onPress={isLoading ? undefined : onCancel}
        accessibilityRole="button"
        accessibilityLabel="Close confirmation dialog"
      >
        <Pressable
          onPress={(e) => e.stopPropagation()}
          accessible={true}
          accessibilityViewIsModal={true}
          style={[
            styles.dialog,
            elevation.level3,
            {
              backgroundColor: theme.surface.modal,
              borderColor: theme.border.subtle,
            },
          ]}
        >
          {isDestructive ? (
            <View
              style={[
                styles.iconBadge,
                {
                  backgroundColor: theme.semantic.error.bg,
                  borderColor: theme.semantic.error.border,
                },
              ]}
            >
              <AlertTriangle
                size={22}
                color={theme.semantic.error.text}
                strokeWidth={2}
              />
            </View>
          ) : null}

          <Text style={[styles.title, { color: theme.text.primary }]}>
            {title}
          </Text>
          <Text style={[styles.message, { color: theme.text.secondary }]}>
            {message}
          </Text>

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
        </Pressable>
      </Pressable>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing[4],
  },
  dialog: {
    width: '100%',
    maxWidth: 440,
    borderRadius: radii.lg,
    borderWidth: 1,
    padding: spacing[6],
  },
  iconBadge: {
    width: 44,
    height: 44,
    borderRadius: radii.full,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing[3],
  },
  title: {
    ...typography.title2,
    marginBottom: spacing[2],
  },
  message: {
    ...typography.body,
    marginBottom: spacing[5],
  },
  actionsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: spacing[3],
  },
  actionButton: {
    minWidth: 112,
    flexGrow: 1,
  },
});

