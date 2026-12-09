import React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { PoraIcon } from '../../ui/PoraIcon';
import { font, radius, useStyles, useTheme, type Theme } from '../../ui/theme';

interface PrivacyScreenProps {
  onBack: () => void;
  /** The edition with an optional account also describes what the server keeps. */
  syncEnabled: boolean;
}

export function PrivacyScreen({ onBack, syncEnabled }: PrivacyScreenProps) {
  const theme = useTheme();
  const styles = useStyles(createStyles);

  const points: { title: string; text: string }[] = [
    {
      title: 'Записи хранятся на телефоне',
      text: 'Лекарства, расписание, остатки и история приемов записываются в память этого устройства. Справочник препаратов встроен в приложение и работает без интернета.',
    },
    syncEnabled
      ? {
          title: 'Аккаунт по желанию',
          text: 'Если вы сами включите синхронизацию, копия курсов и истории хранится на сервере «Пора» и передается по защищенному соединению. Аккаунт и копию можно удалить в настройках.',
        }
      : {
          title: 'Без аккаунта и интернета',
          text: 'Регистрация не нужна. Приложение само ничего не отправляет в сеть: нет рекламы, аналитики и сторонних трекеров. Файл истории уходит из телефона, только если вы сами его отправите.',
        },
    {
      title: 'Экспорт только по вашей команде',
      text: 'Файл CSV создается, когда вы нажимаете «Экспорт», и уходит туда, куда вы его отправите сами. Отправленные копии приложение уже не контролирует.',
    },
    {
      title: 'Удаление',
      text: 'Если удалить курс в аптечке, исчезнут его расписание, напоминания и остаток, а записи о приемах останутся в истории. Если удалить приложение, с телефона исчезнут все записи.',
    },
  ];

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Pressable
          accessibilityLabel="Назад"
          accessibilityRole="button"
          onPress={onBack}
          style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}
        >
          <PoraIcon color={theme.ink} name="arrow-left" size={22} />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={styles.eyebrow}>ДАННЫЕ</Text>
          <Text accessibilityRole="header" style={styles.title}>
            Конфиденциальность
          </Text>
        </View>
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        {points.map((point) => (
          <View key={point.title} style={styles.card}>
            <Text style={styles.cardTitle}>{point.title}</Text>
            <Text style={styles.cardText}>{point.text}</Text>
          </View>
        ))}
        <Text style={styles.note}>
          «Пора» помогает соблюдать назначение и не заменяет консультацию врача.
        </Text>
      </ScrollView>
    </View>
  );
}

const createStyles = (theme: Theme) => ({
  screen: { flex: 1, backgroundColor: theme.bg },
  header: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 10,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 12,
  },
  backButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.line,
  },
  headerCopy: { flex: 1 },
  eyebrow: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '700' as const,
    letterSpacing: 1,
  },
  title: {
    marginTop: 1,
    color: theme.ink,
    fontFamily: font,
    fontSize: 24,
    lineHeight: 29,
    fontWeight: '800' as const,
    letterSpacing: -0.5,
  },
  content: { padding: 16, paddingBottom: 40, gap: 10 },
  card: {
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: theme.line,
    backgroundColor: theme.surface,
    padding: 16,
  },
  cardTitle: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '700' as const,
  },
  cardText: {
    marginTop: 6,
    color: theme.muted,
    fontFamily: font,
    fontSize: 15,
    lineHeight: 21,
  },
  note: {
    marginTop: 8,
    color: theme.muted,
    fontFamily: font,
    fontSize: 13,
    lineHeight: 18,
  },
  pressed: { opacity: 0.78 },
});
