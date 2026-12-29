import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { fail, ok } from '@/test/fakeFetch';
import { profile, tokens } from '@/test/fixtures';
import { renderApp } from '@/test/renderApp';

/** Presses the button with the given text in the next Alert.alert dialog. */
function answerNextAlert(buttonText: string) {
  jest.spyOn(Alert, 'alert').mockImplementationOnce((_title, _message, buttons) => {
    buttons?.find((button) => button.text === buttonText)?.onPress?.();
  });
}

describe('account workflows', () => {
  it('first run: onboarding, then the sign-in screen', async () => {
    await renderApp({ onboarded: false });
    expect(await screen.findByTestId('onboarding-screen')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('onboarding-skip'));
    expect(await screen.findByTestId('login-screen')).toBeOnTheScreen();
  });

  it('sign in: a wrong password shows a clear error, the right one opens Home', async () => {
    const { fake, user } = await renderApp();
    fake.set('POST', '/auth/login', fail(401, 'AUTH_INVALID_CREDENTIALS'), ok({ user, tokens: tokens(2) }));

    await screen.findByTestId('login-screen');
    await fireEvent.changeText(screen.getByTestId('login-identifier'), '9841234567');
    await fireEvent.changeText(screen.getByTestId('login-password'), 'wrong-pass');
    await fireEvent.press(screen.getByTestId('login-submit'));
    expect(await screen.findByText('The phone/email or password is not correct.')).toBeOnTheScreen();

    await fireEvent.changeText(screen.getByTestId('login-password'), 'right-pass');
    await fireEvent.press(screen.getByTestId('login-submit'));
    expect(await screen.findByTestId('home-screen')).toBeOnTheScreen();
    expect(fake.callsTo('POST', '/auth/login').at(-1)!.body).toEqual({ identifier: '9841234567', password: 'right-pass' });
  });

  it('sign in: validates before calling the server', async () => {
    const { fake } = await renderApp();
    await screen.findByTestId('login-screen');
    await fireEvent.press(screen.getByTestId('login-submit'));
    expect(await screen.findByText('Enter your phone number or email.')).toBeOnTheScreen();
    expect(fake.callsTo('POST', '/auth/login')).toHaveLength(0);
  });

  it('sign in while offline explains the problem', async () => {
    const { fake } = await renderApp();
    fake.set('POST', '/auth/login', new TypeError('Network request failed'));
    await screen.findByTestId('login-screen');
    await fireEvent.changeText(screen.getByTestId('login-identifier'), '9841234567');
    await fireEvent.changeText(screen.getByTestId('login-password'), 'whatever1');
    await fireEvent.press(screen.getByTestId('login-submit'));
    expect(await screen.findByText('No connection to SafeAlert. Check your internet and try again.')).toBeOnTheScreen();
  });

  it('register: a taken phone number is shown on the field; success signs in', async () => {
    const { fake } = await renderApp();
    const created = profile({ displayName: 'Ram Thapa' });
    fake.set('POST', '/auth/register', fail(409, 'DUPLICATE_RESOURCE', { fields: ['phone'] }), { status: 201, body: { success: true, data: { user: created, tokens: tokens(3) } } });
    fake.set('GET', '/me', ok(created));

    await fireEvent.press(await screen.findByTestId('login-register'));
    await screen.findByTestId('register-screen');
    await fireEvent.changeText(screen.getByTestId('register-name'), 'Ram Thapa');
    await fireEvent.changeText(screen.getByTestId('register-phone'), '9801234567');
    await fireEvent.changeText(screen.getByTestId('register-password'), 'goodpassword');
    await fireEvent.changeText(screen.getByTestId('register-confirm'), 'goodpassword');
    await fireEvent.press(screen.getByTestId('register-submit'));
    expect(await screen.findByText('An account with this phone number or email already exists.')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('register-submit'));
    expect(await screen.findByTestId('home-screen')).toBeOnTheScreen();
    const body = fake.callsTo('POST', '/auth/register').at(-1)!.body as Record<string, unknown>;
    expect(body).toEqual({ displayName: 'Ram Thapa', phone: '+9779801234567', password: 'goodpassword', language: 'en' });
  });

  it('a session revoked elsewhere returns to sign-in with an explanation', async () => {
    const { fake } = await renderApp({ signedIn: true });
    fake.set('GET', '/me', fail(401, 'AUTH_SESSION_REVOKED'));
    expect(await screen.findByTestId('login-screen')).toBeOnTheScreen();
    expect(await screen.findByTestId('session-expired-banner')).toBeOnTheScreen();
  });

  it('sign out: tells the server which device, then returns to sign-in', async () => {
    const { fake } = await renderApp({ signedIn: true });
    fake.set('POST', '/auth/logout', ok({ message: 'Signed out' }));
    await fireEvent.press(await screen.findByTestId('tab-profile'));
    await screen.findByTestId('profile-screen');
    answerNextAlert('Sign out');
    await fireEvent.press(screen.getByTestId('profile-logout'));
    expect(await screen.findByTestId('login-screen')).toBeOnTheScreen();
    const body = fake.callsTo('POST', '/auth/logout')[0]!.body as { installationId?: string };
    expect(body.installationId).toEqual(expect.any(String));
  });

  it('sign out works offline (local sign-out) and says other sessions may stay active', async () => {
    const { fake } = await renderApp({ signedIn: true });
    fake.set('POST', '/auth/logout', new TypeError('Network request failed'));
    await fireEvent.press(await screen.findByTestId('tab-profile'));
    await screen.findByTestId('profile-screen');
    answerNextAlert('Sign out');
    await act(async () => {
      await fireEvent.press(screen.getByTestId('profile-logout'));
    });
    expect(await screen.findByTestId('login-screen')).toBeOnTheScreen();
    await waitFor(() => expect(screen.getByText(/other sessions may stay active/)).toBeOnTheScreen());
  });
});
