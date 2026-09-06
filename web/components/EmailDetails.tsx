import {
  ArrowUpRight,
  ArrowLeft,
  Check,
  Paperclip,
  Star,
  Archive,
  Trash2,
  ChevronDown,
} from "lucide-react";
import type { User } from "../../shared/contracts";
import { useEffect, useState } from "react";
import { api } from "../api";
import { Spinner } from "../components/ui";
import type { Details } from "../types";
import { date } from "../utils";
export function ResolveOutcome({
  id,
  onDone,
}: {
  id: string;
  onDone: () => void;
}) {
  const [outcome, setOutcome] = useState("failed");
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function resolve() {
    setBusy(true);
    try {
      await api(`/api/emails/${id}/resolve`, {
        method: "POST",
        body: JSON.stringify({ outcome }),
      });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="schedule-box">
      <label>
        Reviewed outcome
        <select value={outcome} onChange={(e) => setOutcome(e.target.value)}>
          <option value="failed">Close as failed — do not resend</option>
          <option value="sent">Confirmed sent in Ethereal</option>
        </select>
      </label>
      <label className="check-label">
        <input
          type="checkbox"
          checked={verified}
          onChange={(e) => setVerified(e.target.checked)}
        />
        I checked this attempt in Ethereal.
      </label>
      <p>
        Resolving this email releases the sender if no other attempts need
        review. No email is resent. A confirmed sent timestamp records your
        review time.
      </p>
      <button
        className="btn secondary"
        disabled={!verified || busy}
        onClick={() => void resolve()}
      >
        {busy ? <Spinner /> : <Check size={16} />}Save reviewed outcome
      </button>
      {error && <div className="error">{error}</div>}
    </div>
  );
}

export function EmailDetails({
  id,
  onClose,
  user,
}: {
  id: string;
  onClose: () => void;
  user: User;
}) {
  const [data, setData] = useState<Details | null>(null);
  const [error, setError] = useState("");
  const [starBusy, setStarBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  async function toggleStar() {
    if (!data || starBusy) return;
    setStarBusy(true);
    setActionError("");
    try {
      await api(`/api/emails/${id}/star`, {
        method: "PATCH",
        body: JSON.stringify({ starred: !data.starred }),
      });
      setData({ ...data, starred: !data.starred });
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setStarBusy(false);
    }
  }
  useEffect(() => {
    let active = true;
    api<Details>(`/api/emails/${id}`)
      .then((d) => {
        if (active) setData(d);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [id]);
  return (
    <section className="full-page detail-page">
      <header className="mail-page-header">
        <div>
          <button
            className="icon-btn"
            aria-label="Back to inbox"
            onClick={onClose}
          >
            <ArrowLeft size={24} />
          </button>
          <h1>{data?.subject || "Email details"}</h1>
        </div>
        <div className="detail-actions">
          <button
            className="icon-btn"
            aria-label={data?.starred ? "Unstar email" : "Star email"}
            aria-pressed={!!data?.starred}
            disabled={!data || starBusy}
            onClick={() => void toggleStar()}
          >
            <Star size={20} fill={data?.starred ? "currentColor" : "none"} />
          </button>
          <button
            className="icon-btn"
            disabled
            aria-label="Archive unavailable"
            title="Archiving is not available yet"
          >
            <Archive size={20} />
          </button>
          <button
            className="icon-btn"
            disabled
            aria-label="Delete unavailable"
            title="Deleting is not available yet"
          >
            <Trash2 size={20} />
          </button>
          <span className="detail-profile" title={user.name}>
            {user.avatar_url ? (
              <img src={user.avatar_url} alt={user.name} />
            ) : (
              user.name[0]
            )}
          </span>
        </div>
      </header>
      <div className="detail-sheet">
        {error ? (
          <div className="error">{error}</div>
        ) : !data ? (
          <Spinner />
        ) : (
          <>
            <div className="message-sender">
              <span className="sender-initial">
                {data.sender_name?.[0] || "S"}
              </span>
              <div>
                <strong>{data.sender_name}</strong>{" "}
                <span>&lt;{data.sender_email}&gt;</span>
                <details className="recipient-details">
                  <summary>
                    to {data.recipient === user.email ? "me" : data.recipient}
                    <ChevronDown size={12} />
                  </summary>
                  <div>
                    From: {data.sender_email}
                    <br />
                    To: {data.recipient}
                  </div>
                </details>
              </div>
              <time
                dateTime={data.sent_at || data.next_attempt_at}
                title={date(data.sent_at || data.next_attempt_at)}
              >
                {new Date(data.sent_at || data.next_attempt_at).toLocaleString(
                  "en-US",
                  {
                    month: "short",
                    day: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                  },
                )}
              </time>
            </div>
            <div className="message-content">
              {data.body_html ? (
                <div
                  className="rendered-email"
                  dangerouslySetInnerHTML={{ __html: data.body_html }}
                />
              ) : (
                <p className="plain-message">{data.body}</p>
              )}
            </div>
            <div className="attachment-grid">
              {data.attachments.map((a) => (
                <a
                  className="attachment-card"
                  key={a.id}
                  href={`/api/attachments/${a.id}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {a.content_type.startsWith("image/") ? (
                    <img src={`/api/attachments/${a.id}`} alt={a.filename} />
                  ) : (
                    <div className="attachment-placeholder">
                      <Paperclip size={30} />
                    </div>
                  )}
                  <div>
                    <strong>{a.filename}</strong>
                    <small>{(a.size / 1048576).toFixed(2)} MB</small>
                  </div>
                </a>
              ))}
            </div>
            {actionError && (
              <p className="error" role="alert">
                {actionError}
              </p>
            )}
            <details
              className="delivery-details"
              open={data.status === "unknown" || data.status === "failed"}
            >
              <summary>Sending details · {data.status}</summary>
              {!data.attempts.length ? (
                <p className="muted">
                  No sending attempts yet. Eligible {date(data.next_attempt_at)}
                  .
                </p>
              ) : (
                data.attempts.map((a) => (
                  <div className="attempt" key={a.number}>
                    <div>
                      <strong>
                        Attempt {a.number} · {a.status}
                      </strong>
                      <small>
                        {date(a.started_at)}
                        {a.error_code ? ` · ${a.error_code}` : ""}
                      </small>
                    </div>
                    {a.preview_url && (
                      <a
                        href={a.preview_url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-link"
                      >
                        View in Ethereal <ArrowUpRight size={14} />
                      </a>
                    )}
                  </div>
                ))
              )}
            </details>
            {data.status === "unknown" && (
              <>
                <div className="notice">
                  Delivery could not be confirmed. This sender is paused for
                  review to prevent a duplicate email.
                </div>
                <ResolveOutcome id={id} onDone={onClose} />
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
}
