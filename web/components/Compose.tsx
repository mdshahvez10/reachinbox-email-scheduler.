import {
  ArrowLeft,
  Clock,
  Paperclip,
  Upload,
  X,
  CalendarDays,
  AlertCircle,
  Check,
  FileText,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Attachment, ImportResult, Sender } from "../../shared/contracts";
import { api } from "../api";
import { Spinner } from "./ui";
import { lazy, Suspense } from "react";
const RichEditor = lazy(() =>
  import("./RichEditor").then((module) => ({ default: module.RichEditor })),
);
import type { Session } from "../types";
import { localFuture, date } from "../utils";
export function Compose({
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
  const [sender, setSender] = useState(
    senders.find((s) => !s.paused)?.id || "",
  );
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [html, setHtml] = useState("");
  const [start, setStart] = useState(localFuture);
  const [draftStart, setDraftStart] = useState(start);
  const [picker, setPicker] = useState(false);
  const [delay, setDelay] = useState(config.minDelayMs / 1000);
  const [limit, setLimit] = useState(config.maxHourlyLimit);
  const [lead, setLead] = useState<ImportResult | null>(null);
  const [manual, setManual] = useState("");
  const [filename, setFilename] = useState("");
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [accept, setAccept] = useState(false);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [attaching, setAttaching] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const attachInput = useRef<HTMLInputElement>(null);
  const request = useRef({ fingerprint: "", key: "" });
  const manualImport = useRef<{ text: string; result: ImportResult } | null>(
    null,
  );
  const pickerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!picker) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPicker(false);
    };
    document.addEventListener("keydown", handler);
    pickerRef.current?.querySelector("input")?.focus();
    return () => document.removeEventListener("keydown", handler);
  }, [picker]);
  async function upload(file?: File) {
    if (!file) return;
    setError("");
    if (file.size > 2000000) {
      setError("Choose a lead file smaller than 2 MB.");
      return;
    }
    setUploading(true);
    try {
      const result = await api<ImportResult>("/api/imports", {
        method: "POST",
        body: JSON.stringify({
          filename: file.name,
          content: await file.text(),
        }),
      });
      setLead(result);
      setFilename(file.name);
      setManual("");
      setAccept(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }
  async function attach(file?: File) {
    if (!file) return;
    setError("");
    if (attachments.length >= 3) {
      setError("You can attach up to 3 files per email.");
      return;
    }
    if (file.size > 5242880) {
      setError(
        `"${file.name}" is too large. Each attachment must be at most 5 MB.`,
      );
      return;
    }
    setAttaching(true);
    try {
      // Use ArrayBuffer → Uint8Array → btoa for reliable base64 (no data-URL prefix issues)
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      let binary = "";
      for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
      const base64 = btoa(binary);
      const a = await api<Attachment>("/api/attachments", {
        method: "POST",
        body: JSON.stringify({ filename: file.name, base64 }),
      });
      setAttachments((v) => [...v, a]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setAttaching(false);
      if (attachInput.current) attachInput.current.value = "";
    }
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (!body.trim()) {
      setError("Write a message before scheduling.");
      return;
    }
    if (!lead && !manual.trim()) {
      setError("Enter a recipient or upload a list.");
      return;
    }
    setBusy(true);
    try {
      let imported = lead;
      if (!imported) {
        if (manualImport.current?.text === manual)
          imported = manualImport.current.result;
        else {
          imported = await api<ImportResult>("/api/imports", {
            method: "POST",
            body: JSON.stringify({
              filename: "recipients.txt",
              content: manual.split(/[;,\n]+/).join("\n"),
            }),
          });
          manualImport.current = { text: manual, result: imported };
        }
        if (imported.invalidCount) {
          setLead(imported);
          setFilename("Entered recipients");
          setManual("");
          throw new Error(
            "Some addresses are invalid. Review the count and confirm valid addresses only.",
          );
        }
      }
      const payload = {
        senderId: sender,
        importId: imported.id,
        acceptValidOnly: accept,
        subject,
        body,
        bodyHtml: html,
        attachmentIds: attachments.map((a) => a.id),
        startAt: new Date(start).toISOString(),
        delayMs: Math.round(delay * 1000),
        hourlyLimit: limit,
      };
      const fingerprint = JSON.stringify(payload);
      if (request.current.fingerprint !== fingerprint)
        request.current = { fingerprint, key: crypto.randomUUID() };
      await api("/api/campaigns", {
        method: "POST",
        headers: { "Idempotency-Key": request.current.key },
        body: fingerprint,
      });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function tomorrow(hour: number) {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(hour, 0, 0, 0);
    setDraftStart(
      new Date(d.getTime() - d.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16),
    );
  }
  return (
    <section className="full-page compose-page">
      <form onSubmit={submit}>
        <header className="mail-page-header">
          <div>
            <button
              type="button"
              className="icon-btn"
              aria-label="Back to inbox"
              onClick={onClose}
            >
              <ArrowLeft size={25} />
            </button>
            <h1>Compose New Email</h1>
          </div>
          <div className="compose-actions">
            <button
              type="button"
              className="icon-btn attachment-trigger"
              aria-label="Add attachment"
              title="Attach images, PDFs, Word, Excel, PowerPoint, or text files (max 5 MB)"
              disabled={attaching || attachments.length >= 3}
              onClick={() => attachInput.current?.click()}
            >
              {attaching ? <Spinner /> : <Paperclip size={22} />}{" "}
              {!!attachments.length && <span>{attachments.length}</span>}
            </button>
            <button
              type="button"
              className="icon-btn clock-trigger"
              aria-label="Choose send time"
              aria-expanded={picker}
              onClick={() => {
                setDraftStart(start);
                setPicker((v) => !v);
              }}
            >
              <Clock size={22} />
            </button>
            <button
              className="btn btn-outline"
              disabled={
                busy ||
                uploading ||
                attaching ||
                !sender ||
                (!!lead?.invalidCount && !accept)
              }
            >
              {busy ? <Spinner /> : null}Send Later
            </button>
          </div>
        </header>
        <input
          ref={fileInput}
          hidden
          type="file"
          accept=".csv,.txt"
          onChange={(e) => void upload(e.target.files?.[0])}
        />
        <input
          ref={attachInput}
          hidden
          type="file"
          accept=".png,.jpg,.jpeg,.gif,.webp,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.zip"
          onChange={(e) => void attach(e.target.files?.[0])}
        />
        {picker && (
          <div
            ref={pickerRef}
            className="send-picker"
            role="dialog"
            aria-label="Send Later"
          >
            <h2>Send Later</h2>
            <label className="date-picker-label">
              <span>Pick date & time</span>
              <CalendarDays size={17} />
              <input
                type="datetime-local"
                aria-label="Send date and time"
                value={draftStart}
                onChange={(e) => setDraftStart(e.target.value)}
              />
            </label>
            <span className="picker-subtitle">Tomorrow</span>
            {[10, 11, 15].map((h) => (
              <button
                type="button"
                className="time-option"
                key={h}
                onClick={() => tomorrow(h)}
              >
                Tomorrow, {h > 12 ? h - 12 : h}:00 {h >= 12 ? "PM" : "AM"}
              </button>
            ))}
            <small>{Intl.DateTimeFormat().resolvedOptions().timeZone}</small>
            <footer>
              <button type="button" onClick={() => setPicker(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-outline"
                disabled={
                  !draftStart || new Date(draftStart).getTime() <= Date.now()
                }
                onClick={() => {
                  setStart(draftStart);
                  setPicker(false);
                }}
              >
                Done
              </button>
            </footer>
          </div>
        )}
        <div className="compose-sheet">
          <div className="mail-field from-field">
            <label htmlFor="sender">From</label>
            <select
              id="sender"
              required
              value={sender}
              onChange={(e) => setSender(e.target.value)}
            >
              {senders
                .filter((s) => !s.paused)
                .map((s) => (
                  <option value={s.id} key={s.id}>
                    {s.email}
                  </option>
                ))}
            </select>
          </div>
          <div className="mail-field">
            <label htmlFor="recipients">To</label>
            <div className="recipient-line">
              {lead ? (
                <div className="recipient-chips">
                  {lead.recipientsPreview.map((r) => (
                    <span key={r}>{r}</span>
                  ))}
                  {lead.validCount > 3 && (
                    <button
                      type="button"
                      onClick={() => setShowAll((v) => !v)}
                      aria-expanded={showAll}
                    >
                      +{lead.validCount - 3}
                    </button>
                  )}
                  <button
                    type="button"
                    className="clear-recipients"
                    aria-label="Remove recipient list"
                    onClick={() => {
                      setLead(null);
                      setFilename("");
                      setAccept(false);
                    }}
                  >
                    <X size={14} />
                  </button>
                </div>
              ) : (
                <input
                  id="recipients"
                  aria-label="Recipients"
                  placeholder="recipient@example.com"
                  value={manual}
                  onChange={(e) => setManual(e.target.value)}
                  autoComplete="off"
                />
              )}
              <button
                type="button"
                className="upload-list"
                disabled={uploading}
                onClick={() => fileInput.current?.click()}
              >
                {uploading ? <Spinner /> : <Upload size={17} />}Upload List
              </button>
            </div>
          </div>
          {lead && (
            <div className="lead-summary" role="status">
              <Check size={14} />
              {lead.validCount.toLocaleString()} addresses ·{" "}
              {lead.duplicateCount} duplicates removed · {lead.invalidCount}{" "}
              invalid
              {showAll && (
                <span>
                  Imported from {filename}. {lead.validCount - 3} additional
                  recipients will be included.
                </span>
              )}
            </div>
          )}
          {!!lead?.invalidCount && (
            <label className="check-label imported-confirm">
              <input
                type="checkbox"
                checked={accept}
                onChange={(e) => setAccept(e.target.checked)}
              />
              Schedule only valid addresses ({lead.validCount})
            </label>
          )}
          <div className="mail-field">
            <label htmlFor="subject">Subject</label>
            <input
              id="subject"
              required
              maxLength={200}
              placeholder="Subject"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
            />
          </div>
          <div className="pacing-fields">
            <label htmlFor="delay">Delay between 2 emails</label>
            <input
              id="delay"
              type="number"
              required
              min={config.minDelayMs / 1000}
              max={3600}
              step={0.1}
              value={delay}
              onChange={(e) => setDelay(Number(e.target.value))}
            />
            <small>sec</small>
            <label htmlFor="hourly">Hourly Limit</label>
            <input
              id="hourly"
              type="number"
              required
              min={1}
              max={config.maxHourlyLimit}
              value={limit}
              onChange={(e) => setLimit(Number(e.target.value))}
            />
          </div>
          <Suspense
            fallback={
              <div className="rich-editor" aria-label="Loading editor">
                <Spinner />
              </div>
            }
          >
            <RichEditor
              onChange={(text, markup) => {
                setBody(text);
                setHtml(markup);
              }}
            />
          </Suspense>
          <div className="attachment-grid">
            {attachments.map((a) => (
              <article className="attachment-card" key={a.id}>
                {a.content_type.startsWith("image/") ? (
                  <img src={`/api/attachments/${a.id}`} alt={a.filename} />
                ) : (
                  <div className="attachment-placeholder">
                    {a.content_type === "application/pdf" ? (
                      <Paperclip size={30} />
                    ) : (
                      <FileText size={30} />
                    )}
                  </div>
                )}
                <div>
                  <strong>{a.filename}</strong>
                  <small>{(a.size / 1048576).toFixed(2)} MB</small>
                </div>
                <button
                  type="button"
                  aria-label={`Remove ${a.filename}`}
                  onClick={() =>
                    setAttachments((v) => v.filter((x) => x.id !== a.id))
                  }
                >
                  <X size={15} />
                </button>
              </article>
            ))}
          </div>
          <div className="scheduled-summary">
            <button
              type="button"
              onClick={() => {
                setDraftStart(start);
                setPicker(true);
              }}
            >
              <Clock size={15} />
              Starts {date(new Date(start).toISOString())}
            </button>
            <small>
              {Intl.DateTimeFormat().resolvedOptions().timeZone} · Sender limits
              apply
            </small>
          </div>
          {error && (
            <div className="error" role="alert">
              <AlertCircle size={18} />
              {error}
            </div>
          )}
        </div>
      </form>
    </section>
  );
}
