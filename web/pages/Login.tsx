import { AlertCircle } from "lucide-react";
import { useState } from "react";
import "@fontsource/inter/400.css";
import "@fontsource/inter/600.css";
import type { Session } from "../types";
export function Login({ session }: { session: Session }) {
  const [passwordNotice, setPasswordNotice] = useState(false);
  return (
    <main className="login">
      <section className="login-card">
        <div className="login-box">
          <h1>Login</h1>
          <a
            className={`google-btn ${!session.config.googleConfigured ? "disabled" : ""}`}
            href={session.config.googleConfigured ? "/auth/google" : undefined}
            aria-disabled={!session.config.googleConfigured}
          >
            <span className="google-g" aria-hidden="true">
              <svg width="16" height="21" viewBox="0 0 48 48">
                <path
                  fill="#4285F4"
                  d="M43.6 24.5c0-1.4-.1-2.8-.4-4.1H24v7.8h11a9.4 9.4 0 0 1-4.1 6.2v5h6.6c3.9-3.6 6.1-8.8 6.1-14.9Z"
                />
                <path
                  fill="#34A853"
                  d="M24 44c5.5 0 10.1-1.8 13.5-4.9l-6.6-5c-1.8 1.2-4.1 1.9-6.9 1.9-5.3 0-9.8-3.6-11.4-8.4H5.8v5.2A20.4 20.4 0 0 0 24 44Z"
                />
                <path
                  fill="#FBBC05"
                  d="M12.6 27.6a12 12 0 0 1 0-7.2v-5.2H5.8a20 20 0 0 0 0 17.6Z"
                />
                <path
                  fill="#EA4335"
                  d="M24 12c3 0 5.6 1 7.7 3l5.8-5.8A19.4 19.4 0 0 0 24 4 20.4 20.4 0 0 0 5.8 15.2l6.8 5.2C14.2 15.6 18.7 12 24 12Z"
                />
              </svg>
            </span>
            Login with Google
          </a>
          <div className="login-divider">
            <span>or sign up through email</span>
          </div>
          <form
            className="password-login"
            onSubmit={(event) => {
              event.preventDefault();
              setPasswordNotice(true);
            }}
          >
            <div className="login-inputs">
              <input
                type="email"
                aria-label="Email ID"
                placeholder="Email ID"
                autoComplete="username"
              />
              <input
                type="password"
                aria-label="Password"
                placeholder="Password"
                autoComplete="current-password"
              />
            </div>
            <button className="login-submit" type="submit">
              Login
            </button>
          </form>
          {passwordNotice && (
            <p className="login-status" role="status">
              Email and password login is not available yet. Please use Login
              with Google.
            </p>
          )}
          {!session.config.googleConfigured && (
            <div className="notice">
              <AlertCircle size={18} />
              Google sign-in needs to be configured by the workspace
              administrator.
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
