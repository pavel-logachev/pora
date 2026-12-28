import { Linking } from 'react-native';

/** The page of the app in RuStore: https://www.rustore.ru/help/sdk/rustore-deeplinks */
export const storeAppUrl = 'rustore://apps.rustore.ru/app/net.logachev.pora';
export const storeWebUrl = 'https://www.rustore.ru/catalog/app/net.logachev.pora';

/** Opens RuStore itself, or its web page on a phone without it. The app sends nothing on its own. */
export async function openStorePage(): Promise<void> {
  try {
    await Linking.openURL(storeAppUrl);
  } catch {
    await Linking.openURL(storeWebUrl);
  }
}
