/**
 * Rota UI Component, PasswordField
 * TextField preset for passwords: lock icon, secure entry, show/hide toggle.
 * Pass `isVisible` and `onToggleVisible` to let one toggle control every password field on a screen.
 * Authority: REDESIGN_HANDOFF.md section 5 and Appendix A (passwords)
 */

import React from 'react';
import { Lock } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { TextField, TextFieldProps } from './TextField';

export interface PasswordFieldProps
  extends Omit<TextFieldProps, 'isSecure' | 'isSecureVisible' | 'onToggleSecureVisible' | 'autoCapitalize'> {
  isVisible?: boolean;
  onToggleVisible?: () => void;
  showLockIcon?: boolean;
}

export const PasswordField: React.FC<PasswordFieldProps> = ({
  isVisible,
  onToggleVisible,
  showLockIcon = true,
  leftIcon,
  autoComplete = 'password',
  textContentType = 'password',
  ...rest
}) => {
  const { theme } = useTheme();
  return (
    <TextField
      {...rest}
      isSecure
      isSecureVisible={isVisible}
      onToggleSecureVisible={onToggleVisible}
      autoCapitalize="none"
      autoComplete={autoComplete}
      textContentType={textContentType}
      leftIcon={leftIcon ?? (showLockIcon ? <Lock size={20} color={theme.text.muted} strokeWidth={1.8} /> : undefined)}
    />
  );
};
