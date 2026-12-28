import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { SettingsScreen } from './SettingsScreen';

describe('SettingsScreen', () => {
  it('shows guest and notification status and exposes setup actions', async () => {
    const onOpenAccount = jest.fn();
    const onConfigureNotifications = jest.fn();
    const view = await render(
      <SettingsScreen
        accountEmail={null}
        notificationStatus="not-determined"
        onBack={jest.fn()}
        onConfigureNotifications={onConfigureNotifications}
        onExport={jest.fn()}
        onOpenAccount={onOpenAccount}
        onOpenPrivacy={jest.fn()}
        onOpenTerms={jest.fn()}
      />,
    );

    expect(view.getByText('Без аккаунта')).toBeTruthy();
    expect(view.getByText('Нужно разрешение')).toBeTruthy();

    await fireEvent.press(
      view.getByRole('button', { name: 'Настроить аккаунт и синхронизацию' }),
    );
    await fireEvent.press(
      view.getByRole('button', { name: 'Настроить уведомления' }),
    );

    expect(onOpenAccount).toHaveBeenCalledTimes(1);
    expect(onConfigureNotifications).toHaveBeenCalledTimes(1);
  });

  it('offers the widget only where the phone can add one', async () => {
    const onAddWidget = jest.fn();
    const screen = (addWidget?: () => void) => (
      <SettingsScreen
        accountEmail={null}
        notificationStatus="granted"
        onAddWidget={addWidget}
        onBack={jest.fn()}
        onConfigureNotifications={jest.fn()}
        onExport={jest.fn()}
        onOpenPrivacy={jest.fn()}
      />
    );
    const view = await render(screen());
    expect(view.queryByText('Виджет на главном экране')).toBeNull();

    await view.rerender(screen(onAddWidget));
    await fireEvent.press(
      view.getByRole('button', { name: 'Добавить виджет на главный экран' }),
    );
    expect(onAddWidget).toHaveBeenCalledTimes(1);
  });

  it('lets the user switch theme between system, light and dark', async () => {
    const onChangeThemePreference = jest.fn();
    const view = await render(
      <SettingsScreen
        accountEmail={null}
        notificationStatus="granted"
        onBack={jest.fn()}
        onChangeThemePreference={onChangeThemePreference}
        onConfigureNotifications={jest.fn()}
        onExport={jest.fn()}
        onOpenPrivacy={jest.fn()}
        themePreference="system"
      />,
    );

    expect(view.getByText('Подстраивается под настройки телефона')).toBeTruthy();

    await fireEvent.press(view.getByRole('radio', { name: 'Тема: Светлая' }));
    await fireEvent.press(view.getByRole('radio', { name: 'Тема: Темная' }));

    expect(onChangeThemePreference).toHaveBeenNthCalledWith(1, 'light');
    expect(onChangeThemePreference).toHaveBeenNthCalledWith(2, 'dark');
  });
});
