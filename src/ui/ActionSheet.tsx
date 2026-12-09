import React from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { font, radius, useStyles, type Theme } from './theme';

export interface SheetAction {
  label: string;
  onPress: () => void;
  tone?: 'primary' | 'default' | 'danger';
  accessibilityLabel?: string;
}

interface ActionSheetProps {
  visible: boolean;
  title: string;
  subtitle?: string;
  actions: SheetAction[];
  children?: React.ReactNode;
  closeLabel?: string;
  onClose: () => void;
}

/** A bottom sheet with a short list of actions for one item. Tapping outside closes it. */
export function ActionSheet({
  visible,
  title,
  subtitle,
  actions,
  children,
  closeLabel = 'Закрыть',
  onClose,
}: ActionSheetProps) {
  const styles = useStyles(createStyles);
  const insets = useSafeAreaInsets();
  return (
    <Modal animationType="fade" onRequestClose={onClose} statusBarTranslucent transparent visible={visible}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.keyboard}
      >
        <Pressable accessibilityLabel="Закрыть" onPress={onClose} style={styles.backdrop}>
          <Pressable
            accessible={false}
            onPress={() => undefined}
            style={[styles.sheet, { paddingBottom: Math.max(18, insets.bottom + 10) }]}
          >
            <View style={styles.grabber} />
            <Text style={styles.title}>{title}</Text>
            {subtitle ? (
              <Text style={styles.subtitle}>{subtitle.replace(/ (\S+)$/gm, '\u00a0$1')}</Text>
            ) : null}
            {children ? <View style={styles.body}>{children}</View> : null}
            <View style={styles.actions}>
              {actions.map((action) => (
                <Pressable
                  key={action.label}
                  accessibilityLabel={action.accessibilityLabel ?? action.label}
                  accessibilityRole="button"
                  onPress={() => {
                    onClose();
                    action.onPress();
                  }}
                  style={({ pressed }) => [
                    styles.action,
                    action.tone === 'primary' && styles.actionPrimary,
                    action.tone === 'danger' && styles.actionDanger,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text
                    style={[
                      styles.actionText,
                      action.tone === 'primary' && styles.actionTextPrimary,
                      action.tone === 'danger' && styles.actionTextDanger,
                    ]}
                  >
                    {action.label}
                  </Text>
                </Pressable>
              ))}
              <Pressable
                accessibilityRole="button"
                onPress={onClose}
                style={({ pressed }) => [styles.cancel, pressed && styles.pressed]}
              >
                <Text style={styles.cancelText}>{closeLabel}</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const createStyles = (theme: Theme) => ({
  keyboard: {
    flex: 1,
  },
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end' as const,
    backgroundColor: 'rgba(4, 5, 8, 0.56)',
  },
  sheet: {
    alignSelf: 'center' as const,
    width: '100%' as const,
    maxWidth: 480,
    paddingHorizontal: 20,
    paddingTop: 10,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: theme.line,
    backgroundColor: theme.surface,
  },
  grabber: {
    alignSelf: 'center' as const,
    width: 34,
    height: 3.5,
    borderRadius: 2,
    marginBottom: 16,
    backgroundColor: theme.inputLine,
  },
  title: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '700' as const,
    letterSpacing: -0.3,
  },
  subtitle: {
    marginTop: 4,
    color: theme.muted,
    fontFamily: font,
    fontSize: 14,
    lineHeight: 20,
  },
  body: {
    marginTop: 16,
  },
  actions: {
    marginTop: 18,
    gap: 8,
  },
  action: {
    minHeight: 52,
    borderRadius: radius.md,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: theme.surfaceAlt,
  },
  actionPrimary: {
    backgroundColor: theme.primary,
  },
  actionDanger: {
    backgroundColor: theme.dangerSoft,
  },
  actionText: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '600' as const,
  },
  actionTextPrimary: {
    color: theme.onPrimary,
    fontWeight: '700' as const,
  },
  actionTextDanger: {
    color: theme.danger,
    fontWeight: '700' as const,
  },
  cancel: {
    minHeight: 48,
    marginTop: 2,
    borderRadius: radius.md,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  cancelText: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600' as const,
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.99 }],
  },
});
