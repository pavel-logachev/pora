import { Linking } from 'react-native';

import { openStorePage, storeAppUrl, storeWebUrl } from './storePage';
import appConfig from '../../../app.json';

afterEach(() => jest.restoreAllMocks());

it('leads to the page of this very app', () => {
  expect(storeAppUrl).toBe(`rustore://apps.rustore.ru/app/${appConfig.expo.android.package}`);
  expect(storeWebUrl).toBe(`https://www.rustore.ru/catalog/app/${appConfig.expo.android.package}`);
});

it('opens RuStore, and the browser only on a phone without it', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  await openStorePage();
  expect(open.mock.calls).toEqual([[storeAppUrl]]);

  open.mockClear().mockRejectedValueOnce(new Error('No Activity found to handle Intent'));
  await openStorePage();
  expect(open.mock.calls).toEqual([[storeAppUrl], [storeWebUrl]]);
});
