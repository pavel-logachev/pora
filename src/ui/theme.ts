import React, { createContext, useContext, useEffect, useMemo } from 'react';
import { Appearance, Platform, StyleSheet, useColorScheme } from 'react-native';

export type ThemePreference = 'system' | 'light' | 'dark';

export function parseThemePreference(value: string | null | undefined): ThemePreference {
  if (value === 'light' || value === 'dark' || value === 'system') return value;
  return 'system';
}

const ThemePreferenceContext = createContext<ThemePreference>('system');

export function ThemeProvider({
  preference,
  children,
}: {
  preference: ThemePreference;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (Platform.OS === 'web') return;
    if (typeof Appearance.setColorScheme === 'function') {
      try {
        Appearance.setColorScheme(preference === 'system' ? 'unspecified' : preference);
      } catch {
        // Ignore on platforms/environments where native appearance override is unavailable.
      }
    }
  }, [preference]);

  return React.createElement(ThemePreferenceContext.Provider, { value: preference }, children);
}

/**
 * Swiss Precision Instrument palette: neutral architectural monochrome base (warm limestone in light mode,
 * true OLED obsidian in dark mode) with surgical semantic signal colors (emerald, amber, vermilion) used
 * strictly for status and meaning rather than decorative chrome.
 */
export interface Theme {
  scheme: 'light' | 'dark';
  /** App background. */
  bg: string;
  /** Elevated cards and sheets. */
  surface: string;
  /** Quiet recessed fills and inputs inside a card. */
  surfaceAlt: string;
  ink: string;
  muted: string;
  line: string;
  /** Primary high-contrast CTA & active control surface. */
  primary: string;
  /** Text and icons placed on `primary`. */
  onPrimary: string;
  /** Quiet architectural neutral pill / chip fill. */
  primarySoft: string;
  /** High-contrast ink on neutral surfaces. */
  primaryInk: string;
  /** The active next-dose hero card. */
  hero: string;
  /** Crisp border around the hero card (hairline in dark mode). */
  heroBorder: string;
  onHero: string;
  onHeroMuted: string;
  heroLine: string;
  /** Secondary matte button fill inside the hero card. */
  heroSurface: string;
  amber: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  danger: string;
  dangerSoft: string;
  /** Docked bottom navigation bar background. */
  floating: string;
  /** Toasts: high-contrast inverse bar. */
  inverse: string;
  onInverse: string;
  inverseAccent: string;
  shadow: string;
  placeholder: string;
  /** Border of text fields and emphasized dividers. */
  inputLine: string;
}

export const lightTheme: Theme = {
  scheme: 'light',
  bg: '#F6F5F1',
  surface: '#FFFFFF',
  surfaceAlt: '#ECEAE3',
  ink: '#111316',
  muted: '#666D78',
  line: '#E4E2DA',
  primary: '#111316',
  onPrimary: '#FFFFFF',
  primarySoft: '#EAE8E1',
  primaryInk: '#111316',
  hero: '#111316',
  heroBorder: '#111316',
  onHero: '#FFFFFF',
  onHeroMuted: 'rgba(255, 255, 255, 0.66)',
  heroLine: 'rgba(255, 255, 255, 0.14)',
  heroSurface: 'rgba(255, 255, 255, 0.10)',
  amber: '#E59400',
  success: '#0E9F6E',
  successSoft: '#E3F5EE',
  warning: '#B96B00',
  warningSoft: '#FDF2DC',
  danger: '#DC3A26',
  dangerSoft: '#FCEAE7',
  floating: '#FFFFFF',
  inverse: '#111316',
  onInverse: '#F6F5F1',
  inverseAccent: '#2DD4A8',
  shadow: 'rgba(17, 19, 22, 0.08)',
  placeholder: '#9096A0',
  inputLine: '#CFCCC2',
};

export const darkTheme: Theme = {
  scheme: 'dark',
  bg: '#08090C',
  surface: '#12141A',
  surfaceAlt: '#1B1E26',
  ink: '#F5F6F8',
  muted: '#8A909E',
  line: 'rgba(255, 255, 255, 0.08)',
  primary: '#F5F6F8',
  onPrimary: '#08090C',
  primarySoft: '#1D2029',
  primaryInk: '#F5F6F8',
  hero: '#12141A',
  heroBorder: 'rgba(255, 255, 255, 0.11)',
  onHero: '#F5F6F8',
  onHeroMuted: '#8E95A3',
  heroLine: 'rgba(255, 255, 255, 0.10)',
  heroSurface: '#1B1E26',
  amber: '#F5A524',
  success: '#2DD4A8',
  successSoft: 'rgba(45, 212, 168, 0.14)',
  warning: '#F5A524',
  warningSoft: 'rgba(245, 165, 36, 0.14)',
  danger: '#FF5A36',
  dangerSoft: 'rgba(255, 90, 54, 0.14)',
  floating: '#0D0F13',
  inverse: '#F5F6F8',
  onInverse: '#08090C',
  inverseAccent: '#0E9F6E',
  shadow: 'rgba(0, 0, 0, 0.5)',
  placeholder: '#646B78',
  inputLine: 'rgba(255, 255, 255, 0.16)',
};

export function useThemePreference(): ThemePreference {
  return useContext(ThemePreferenceContext);
}

export function useTheme(): Theme {
  const preference = useContext(ThemePreferenceContext);
  const systemScheme = useColorScheme();
  const resolved = preference === 'system' ? systemScheme : preference;
  return resolved === 'dark' ? darkTheme : lightTheme;
}

/** Builds a StyleSheet once per theme: `const styles = useStyles(createStyles)`. */
export function useStyles<T extends StyleSheet.NamedStyles<T>>(
  create: (theme: Theme) => T,
): T {
  const theme = useTheme();
  // The factory is a module-level function, so it is stable between renders.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => StyleSheet.create(create(theme)), [theme]);
}

/**
 * Onest: a Russian-made grotesque with a calm Cyrillic, bundled with the app (SIL OFL). Android resolves the weight
 * from `fontWeight` through the XML font family generated by the expo-font plugin.
 */
export const font = 'Onest';

export const radius = { sm: 12, md: 16, lg: 22, xl: 30 } as const;

/** Type scale. Nothing smaller than 12 is used for text a person has to read. */
export const type = {
  caption: { fontFamily: font, fontSize: 12, lineHeight: 16 },
  small: { fontFamily: font, fontSize: 13, lineHeight: 18 },
  body: { fontFamily: font, fontSize: 15, lineHeight: 21 },
  bodyStrong: { fontFamily: font, fontSize: 15, lineHeight: 21, fontWeight: '700' as const },
  title: { fontFamily: font, fontSize: 20, lineHeight: 26, fontWeight: '800' as const },
  display: { fontFamily: font, fontSize: 32, lineHeight: 36, fontWeight: '800' as const },
};

export const minTouchTarget = 48;
