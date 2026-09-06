import {
  Filter,
  Star,
  AlertCircle,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  LayoutGrid,
  Link2,
  LogOut,
  Mail,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShieldCheck,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type {
  EmailRow,
  Sender,
  SlackState,
  User,
} from "../../shared/contracts";
import { api } from "../api";
import { Compose } from "../components/Compose";
import { EmailDetails } from "../components/EmailDetails";
import { SenderSettings } from "../components/Senders";
import { Brand, Spinner } from "../components/ui";
import type { Session, View } from "../types";
import { date } from "../utils";
export function Dashboard({
  session,
  reloadSession,
}: {
  session: Session & { user: User };
  reloadSession: () => void;
}) {
  const [view, setView] = useState<View>("scheduled");
  const [statusFilter, setStatusFilter] = useState("");
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<EmailRow[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<Record<string, number>>({});
  const [senders, setSenders] = useState<Sender[]>([]);
  const [slack, setSlack] = useState<SlackState>({ connected: false });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [compose, setCompose] = useState(false);
  const [settings, setSettings] = useState(false);
  const [details, setDetails] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [slackBusy, setSlackBusy] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => {
      setDebounced(query);
      setPage(1);
    }, 300);
    return () => clearTimeout(id);
  }, [query]);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(""), 5000);
    return () => clearTimeout(id);
  }, [toast]);
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    let active = true;
    async function load(initial = false) {
      if (initial) setLoading(true);
      try {
        const [emails, count, s, connection] = await Promise.all([
          api<{ items: EmailRow[]; total: number }>(
            `/api/emails?view=${view}&q=${encodeURIComponent(debounced)}&page=${page}&status=${statusFilter}`,
          ),
          api<Record<string, number>>("/api/stats"),
          api<{ items: Sender[] }>("/api/senders"),
          api<SlackState>("/api/slack"),
        ]);
        if (active) {
          setRows(emails.items);
          setTotal(emails.total);
          setStats(count);
          setSenders(s.items);
          setSlack(connection);
          setError("");
        }
      } catch (e) {
        if (active) setError((e as Error).message);
      } finally {
        if (active) setLoading(false);
      }
    }
    void load(true);
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 10000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [view, debounced, page, tick, statusFilter]);
  function selectView(v: View) {
    setView(v);
    setStatusFilter("");
    setPage(1);
  }
  async function disconnectSlack() {
    setSlackBusy(true);
    try {
      await api("/api/slack", { method: "DELETE" });
      setSlack({ connected: false });
      setToast("Slack disconnected.");
    } catch (e) {
      setToast((e as Error).message);
    } finally {
      setSlackBusy(false);
    }
  }
  async function logout() {
    try {
      await api("/auth/logout", { method: "POST" });
      reloadSession();
    } catch (e) {
      setToast((e as Error).message);
    }
  }
  const scheduled = ["scheduled", "deferred", "sending", "retrying"].reduce(
    (n, k) => n + (stats[k] || 0),
    0,
  );
  const sent = (stats.sent || 0) + (stats.failed || 0);
  async function toggleStar(row: EmailRow) {
    try {
      await api(`/api/emails/${row.id}/star`, {
        method: "PATCH",
        body: JSON.stringify({ starred: !row.starred }),
      });
      setRows((current) =>
        current.map((e) =>
          e.id === row.id ? { ...e, starred: !e.starred } : e,
        ),
      );
    } catch (e) {
      setToast((e as Error).message);
    }
  }
  const openCompose = () =>
    senders.some((s) => !s.paused) ? setCompose(true) : setSettings(true);
  if (compose)
    return (
      <Compose
        senders={senders}
        config={session.config}
        onClose={() => setCompose(false)}
        onDone={() => {
          setCompose(false);
          selectView("scheduled");
          setQuery("");
          refresh();
          setToast("Emails scheduled successfully.");
        }}
      />
    );
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Brand />
        <details className="account-menu">
          <summary>
            <span className="avatar">
              {session.user.avatar_url ? (
                <img
                  src={session.user.avatar_url}
                  referrerPolicy="no-referrer"
                  alt=""
                />
              ) : (
                session.user.name[0]
              )}
            </span>
            <span className="account-text">
              <strong>{session.user.name}</strong>
              <small>{session.user.email}</small>
            </span>
            <ChevronDown size={15} />
          </summary>
          <div className="account-options">
            <button onClick={() => setSettings(true)}>
              <Settings size={16} />
              Sender accounts
            </button>
            <button onClick={() => void logout()}>
              <LogOut size={16} />
              Logout
            </button>
          </div>
        </details>
        <button
          className="btn btn-outline sidebar-compose"
          onClick={openCompose}
        >
          Compose
        </button>
        <div className="nav-label">CORE</div>
        <nav aria-label="Email folders">
          <button
            className={view === "scheduled" ? "active" : ""}
            onClick={() => selectView("scheduled")}
          >
            <Clock size={19} />
            Scheduled<span>{scheduled}</span>
          </button>
          <button
            className={view === "sent" ? "active" : ""}
            onClick={() => selectView("sent")}
          >
            <Send size={19} />
            Sent<span>{sent}</span>
          </button>
          {!!stats.unknown && (
            <button
              className={view === "review" ? "active" : ""}
              onClick={() => selectView("review")}
            >
              <AlertCircle size={19} />
              Needs review<span>{stats.unknown}</span>
            </button>
          )}
        </nav>
        <div className="sidebar-bottom">
          <button className="settings-link" onClick={() => setSettings(true)}>
            <Settings size={16} />
            Sender accounts
          </button>
          {session.user.admin && (
            <a
              className="settings-link"
              href="/admin/queues"
              target="_blank"
              rel="noreferrer"
            >
              <LayoutGrid size={16} />
              Queue dashboard
              <ArrowUpRight size={14} />
            </a>
          )}
          {slack.connected ? (
            <>
              <small className="slack-context">
                {slack.team_name} · {slack.channel_name}
              </small>
              <button
                className="settings-link"
                onClick={() => void disconnectSlack()}
                disabled={slackBusy}
              >
                {slackBusy ? <Spinner /> : <Link2 size={16} />}Disconnect Slack
              </button>
            </>
          ) : (
            <a
              className={`settings-link ${!session.config.slackConfigured ? "disabled" : ""}`}
              href={session.config.slackConfigured ? "/auth/slack" : undefined}
            >
              <Link2 size={16} />
              Connect Slack
            </a>
          )}
        </div>
      </aside>
      <main className="inbox-main">
        <header className="inbox-toolbar">
          <label className="search-field">
            <Search size={18} />
            <input
              aria-label="Search emails"
              placeholder="Search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button aria-label="Clear search" onClick={() => setQuery("")}>
                <X size={15} />
              </button>
            )}
          </label>
          <details className="filter-menu">
            <summary aria-label="Filter emails" title="Filter emails">
              <Filter size={18} />
            </summary>
            <div>
              <label>
                Status
                <select
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value);
                    setPage(1);
                  }}
                >
                  <option value="">All statuses</option>
                  {(view === "scheduled"
                    ? ["scheduled", "deferred", "sending", "retrying"]
                    : view === "sent"
                      ? ["sent", "failed"]
                      : ["unknown"]
                  ).map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </details>
          <button
            className="icon-btn"
            aria-label="Refresh emails"
            onClick={refresh}
          >
            <RefreshCw size={18} />
          </button>
          <div
            className="header-profile"
            title={`${session.user.name} · ${session.user.email}`}
          >
            <span>{session.user.name}</span>
            <button
              className="icon-btn"
              aria-label="Logout"
              onClick={() => void logout()}
            >
              <LogOut size={16} />
            </button>
          </div>
        </header>
        <h1 className="sr-only">
          {view === "scheduled"
            ? "Scheduled emails"
            : view === "sent"
              ? "Sent emails"
              : "Needs review"}
        </h1>
        {error ? (
          <div className="empty-state" role="alert">
            <AlertCircle size={27} />
            <h2>Couldn’t load your emails</h2>
            <p>{error}</p>
            <button className="btn btn-outline" onClick={refresh}>
              Try again
            </button>
          </div>
        ) : loading ? (
          <div className="skeleton-table" aria-label="Loading emails">
            {[0, 1, 2].map((i) => (
              <div className="skeleton-row" key={i}>
                <span />
                <span />
                <span />
              </div>
            ))}
          </div>
        ) : !rows.length ? (
          <div className="empty-state">
            <Mail size={30} />
            <h2>
              {query
                ? "No matching emails"
                : view === "scheduled"
                  ? "No scheduled emails"
                  : view === "sent"
                    ? "No sent emails yet"
                    : "Nothing needs review"}
            </h2>
            <p>
              {query
                ? "Try another subject or email address."
                : view === "scheduled"
                  ? "Compose an email and choose when to send it."
                  : view === "sent"
                    ? "Completed sending attempts will appear here."
                    : "Your delivery outcomes are up to date."}
            </p>
            {view === "scheduled" && !query && (
              <button className="btn btn-outline" onClick={openCompose}>
                Compose
              </button>
            )}
          </div>
        ) : (
          <div className="email-list" role="list" aria-label="Emails">
            {rows.map((row) => (
              <article className="email-row" role="listitem" key={row.id}>
                <button
                  className="email-open"
                  onClick={() => setDetails(row.id)}
                >
                  <strong className="email-recipient">
                    To: {row.recipient}
                  </strong>
                  <span className={`badge ${row.status}`}>
                    {view === "scheduled" ? (
                      <>
                        <Clock size={13} />
                        {date(row.next_attempt_at)}
                      </>
                    ) : row.status === "sent" ? (
                      "Sent"
                    ) : row.status === "unknown" ? (
                      "Needs review"
                    ) : (
                      "Failed"
                    )}
                  </span>
                  <span className="email-excerpt">
                    <strong>{row.subject}</strong>
                    <span> - {row.body_preview}</span>
                  </span>
                  {view !== "scheduled" && (
                    <time
                      className="row-completed"
                      dateTime={row.finished_at || undefined}
                    >
                      {date(row.finished_at)}
                    </time>
                  )}
                  {view === "scheduled" && row.status !== "scheduled" && (
                    <span
                      className="row-state"
                      title={row.defer_reason || row.status}
                    >
                      {row.status}
                    </span>
                  )}
                </button>
                <button
                  className={`icon-btn star-button ${row.starred ? "starred" : ""}`}
                  aria-label={row.starred ? "Unstar email" : "Star email"}
                  aria-pressed={row.starred}
                  onClick={() => void toggleStar(row)}
                >
                  <Star
                    size={18}
                    fill={row.starred ? "currentColor" : "none"}
                  />
                </button>
              </article>
            ))}
          </div>
        )}
        <footer className="inbox-footer">
          <span>
            {total
              ? `${(page - 1) * 25 + 1}–${Math.min(page * 25, total)} of ${total.toLocaleString()}`
              : "0 emails"}{" "}
            · {Intl.DateTimeFormat().resolvedOptions().timeZone}
          </span>
          <div>
            <button
              className="icon-btn"
              disabled={page === 1}
              aria-label="Previous page"
              onClick={() => setPage((p) => p - 1)}
            >
              <ChevronLeft size={18} />
            </button>
            <button
              className="icon-btn"
              disabled={page * 25 >= total}
              aria-label="Next page"
              onClick={() => setPage((p) => p + 1)}
            >
              <ChevronRight size={18} />
            </button>
          </div>
        </footer>
      </main>
      {settings && (
        <SenderSettings
          senders={senders}
          config={session.config}
          onClose={() => setSettings(false)}
          onDone={() => {
            setSettings(false);
            refresh();
            setToast("Sender connected.");
          }}
        />
      )}
      {details && (
        <EmailDetails
          user={session.user}
          id={details}
          onClose={() => {
            setDetails(null);
            refresh();
          }}
        />
      )}
      {toast && (
        <div className="toast" role="status">
          <Check size={17} />
          {toast}
          <button
            aria-label="Dismiss notification"
            onClick={() => setToast("")}
          >
            <X size={16} />
          </button>
        </div>
      )}
    </div>
  );
}
