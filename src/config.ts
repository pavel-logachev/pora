/** Server of the optional account and sync. Builds for stores that ship without sync never call it. */
export const poraApiBaseUrl = 'https://pora.194-87-101-107.sslip.io';

/**
 * Sync with an account is optional. `EXPO_PUBLIC_PORA_SYNC=off` at bundle time builds the offline edition
 * (used for RuStore): no account screens, no network calls, everything stays on the phone.
 */
export const syncEnabled = process.env.EXPO_PUBLIC_PORA_SYNC !== 'off';
