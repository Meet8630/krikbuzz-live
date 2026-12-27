import { useState } from 'react';
import type { FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import {
  authResponseSchema,
  loginSchema,
  signupSchema,
} from '@krikbuzz/shared';
import type { AuthResponse } from '@krikbuzz/shared';
import './styles.css';

function App() {
  const [signup, setSignup] = useState(false);
  const [session, setSession] = useState<AuthResponse>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const parsed = (signup ? signupSchema : loginSchema).safeParse(fields);
    if (!parsed.success) {
      setError('Check your email, password and name fields.');
      return;
    }

    setPending(true);
    setError('');
    try {
      const response = await fetch(
        signup ? '/api/auth/signup' : '/api/auth/login',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(parsed.data),
        },
      );
      if (response.ok) {
        setSession(authResponseSchema.parse(await response.json()));
        setSignup(false);
      } else {
        const messages: Record<number, string> = {
          400: 'Check the information you entered.',
          401: 'Email or password is incorrect.',
          403: 'This account is disabled.',
          409: 'This email is already registered.',
          429: 'Too many attempts. Try again in a minute.',
        };
        setError(
          messages[response.status] ??
            'The account service is unavailable. Try again.',
        );
      }
    } catch {
      setError('The account service is unavailable. Try again.');
    } finally {
      setPending(false);
    }
  }

  return (
    <main>
      <h1>Krikbuzz Live</h1>
      {session ? (
        <>
          <p>Signed in as {session.user.name}.</p>
          <button type="button" onClick={() => setSession(undefined)}>
            Sign out
          </button>
        </>
      ) : (
        <>
          <h2>{signup ? 'Create an account' : 'Sign in'}</h2>
          <form key={String(signup)} onSubmit={submit}>
            {signup && (
              <label>
                Name
                <input
                  name="name"
                  autoComplete="name"
                  required
                  maxLength={60}
                />
              </label>
            )}
            <label>
              Email
              <input
                type="email"
                name="email"
                autoComplete="email"
                required
                maxLength={254}
              />
            </label>
            <label>
              Password
              <input
                type="password"
                name="password"
                autoComplete={signup ? 'new-password' : 'current-password'}
                required
                minLength={8}
                maxLength={128}
              />
            </label>
            <button disabled={pending}>
              {pending ? 'Please wait…' : signup ? 'Create account' : 'Sign in'}
            </button>
          </form>
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              setSignup(!signup);
              setError('');
            }}
          >
            {signup ? 'I already have an account' : 'Create an account'}
          </button>
          {error && <p role="alert">{error}</p>}
        </>
      )}
    </main>
  );
}

const root = document.getElementById('root');
if (root) createRoot(root).render(<App />);
