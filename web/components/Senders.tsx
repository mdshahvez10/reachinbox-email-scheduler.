import { Plus } from "lucide-react";
import React, { useState } from "react";
import type { Sender } from "../../shared/contracts";
import { api } from "../api";
import { Modal, Spinner } from "../components/ui";
import type { Session } from "../types";
export function SenderSettings({
  senders,
  config,
  onClose,
  onDone,
}: {
  senders: Sender[];
  config: Session["config"];
  onClose: () => void;
  onDone: () => void;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [limit, setLimit] = useState(config.maxHourlyLimit);
  const [delay, setDelay] = useState(config.minDelayMs / 1000);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/api/senders", {
        method: "POST",
        body: JSON.stringify({
          name,
          email,
          password,
          hourlyLimit: limit,
          minDelayMs: delay * 1000,
        }),
      });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title="Sender accounts"
      subtitle="Connect your Ethereal test email accounts."
      onClose={onClose}
    >
      <div className="sender-list">
        {senders.map((s) => (
          <div key={s.id} className="sender-item">
            <span className="avatar">{s.name[0]}</span>
            <div>
              <strong>{s.name}</strong>
              <small>{s.email}</small>
            </div>
            <span className={`badge ${s.paused ? "unknown" : "sent"}`}>
              {s.paused ? "Review required" : "Connected"}
            </span>
          </div>
        ))}
      </div>
      <form onSubmit={submit}>
        <div className="compose-content">
          <h3>Add a sender</h3>
          <label>
            Display name
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Your name"
              maxLength={80}
            />
          </label>
          <label>
            Ethereal email
            <input
              required
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@ethereal.email"
            />
          </label>
          <label>
            SMTP password
            <input
              required
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <div className="fields-row">
            <label>
              Hourly limit
              <input
                required
                type="number"
                min={1}
                max={config.maxHourlyLimit}
                value={limit}
                onChange={(e) => setLimit(Number(e.target.value))}
              />
            </label>
            <label>
              Minimum delay (seconds)
              <input
                required
                type="number"
                min={config.minDelayMs / 1000}
                step={0.1}
                value={delay}
                onChange={(e) => setDelay(Number(e.target.value))}
              />
            </label>
          </div>
          <p className="muted">
            Ethereal captures test messages. Emails are not delivered to real
            recipient inboxes.
          </p>
          {error && (
            <div className="error" role="alert">
              {error}
            </div>
          )}
        </div>
        <footer className="modal-footer">
          <span>Credentials are stored encrypted.</span>
          <button className="btn primary" disabled={busy}>
            {busy ? <Spinner /> : <Plus size={17} />}Connect sender
          </button>
        </footer>
      </form>
    </Modal>
  );
}
