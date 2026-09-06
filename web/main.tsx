import { AlertCircle } from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { User } from "../shared/contracts";
import { api, setCsrf } from "./api";
import { Brand, Spinner } from "./components/ui";
import { Dashboard } from "./pages/Dashboard";
import { Login } from "./pages/Login";
import "./styles.css";
import type { Session } from "./types";
export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    setError("");
    api<Session>("/api/session")
      .then((s) => {
        setCsrf(s.csrfToken);
        setSession(s);
      })
      .catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);
  if (error)
    return (
      <div className="connection-error">
        <Brand />
        <AlertCircle size={32} />
        <h1>Workspace unavailable</h1>
        <p>{error}</p>
        <p>Check that the API and database are running, then try again.</p>
        <button className="btn primary" onClick={load}>
          Try again
        </button>
      </div>
    );
  if (!session)
    return (
      <div className="initial-loading">
        <Brand />
        <Spinner />
        <span>Opening your workspace…</span>
      </div>
    );
  return session.user ? (
    <Dashboard
      session={session as Session & { user: User }}
      reloadSession={load}
    />
  ) : (
    <Login session={session} />
  );
}
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
