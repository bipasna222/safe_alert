import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { fail, ok } from '@/test/fakeFetch';
import { profile } from '@/test/fixtures';
import { renderApp } from '@/test/renderApp';

describe('profile workflows', () => {
  it('shows the anonymous ID officials see, and edits the display name', async () => {
    const user = profile({ pseudonym: 'Citizen-ABCDE' });
    const { fake } = await renderApp({ signedIn: true, user, routes: (f) => f.set('PATCH', '/me', ok({ ...user, displayName: 'Sita K. Sharma' })) });
    await fireEvent.press(await screen.findByTestId('tab-profile'));
    expect(await screen.findByText('Citizen-ABCDE')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('profile-edit'));
    await fireEvent.changeText(await screen.findByTestId('edit-profile-name'), 'Sita K. Sharma');
    await fireEvent.press(screen.getByTestId('edit-profile-save'));
    await screen.findByTestId('profile-screen');
    expect(fake.callsTo('PATCH', '/me')[0]!.body).toEqual({ displayName: 'Sita K. Sharma' });
  });

  it('change password: a wrong current password is shown on that field', async () => {
    await renderApp({
      signedIn: true,
      routes: (f) =>
        f.set('POST', '/auth/password/change', fail(400, 'VALIDATION_FAILED', [{ location: 'body', path: 'currentPassword', message: 'Incorrect', code: 'CURRENT_PASSWORD_INCORRECT' }])),
    });
    await fireEvent.press(await screen.findByTestId('tab-profile'));
    await fireEvent.press(await screen.findByTestId('profile-change-password'));
    await fireEvent.changeText(await screen.findByTestId('current-password'), 'not-it-123');
    await fireEvent.changeText(screen.getByTestId('new-password'), 'brand-new-pass');
    await fireEvent.changeText(screen.getByTestId('confirm-password'), 'brand-new-pass');
    await fireEvent.press(screen.getByTestId('change-password-submit'));
    expect(await screen.findByText('Your current password is not correct.')).toBeOnTheScreen();
  });

  it('switching to Nepali saves the preference and translates the app', async () => {
    const user = profile();
    const { fake } = await renderApp({ signedIn: true, user, routes: (f) => f.set('PATCH', '/me', ok({ ...user, language: 'ne' })) });
    await fireEvent.press(await screen.findByTestId('tab-profile'));
    await fireEvent.press(await screen.findByText('नेपाली'));
    await waitFor(() => expect(fake.callsTo('PATCH', '/me')[0]?.body).toEqual({ language: 'ne' }));
    expect(await screen.findByText('साइन आउट')).toBeOnTheScreen();
  });
});
