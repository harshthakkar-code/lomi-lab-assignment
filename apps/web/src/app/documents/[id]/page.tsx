"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  getDocument,
  retryDocument,
  reviewValue,
  uploadVersion,
  type DocumentDetail,
  type ExtractedValueView,
} from "@/lib/api";

function effectiveValue(v: ExtractedValueView): string {
  if (v.review?.decision === "corrected" && v.review.correctedValue) {
    return v.review.correctedValue;
  }
  if (v.isGap) return "— gap —";
  return v.normalizedValue ?? v.rawValue ?? "—";
}

function FieldCard({
  value,
  onChanged,
}: {
  value: ExtractedValueView;
  onChanged: () => void;
}) {
  const [correcting, setCorrecting] = useState(false);
  const [correction, setCorrection] = useState(
    value.normalizedValue ?? value.rawValue ?? "",
  );
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const carried = !!value.review?.carriedOver;
  const pending = !value.review;

  async function approve() {
    setBusy(true);
    try {
      await reviewValue(value.id, { decision: "approved" });
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  async function correct() {
    if (!correction.trim()) return;
    setBusy(true);
    try {
      await reviewValue(value.id, {
        decision: "corrected",
        value: correction.trim(),
        note: note.trim() || undefined,
      });
      setCorrecting(false);
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  const className = [
    "field",
    carried ? "carried" : "",
    value.isGap ? "gap" : "",
    pending ? "pending" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <article className={className}>
      <div className="field-head">
        <div className="field-key">{value.fieldKey}</div>
        <div>
          {carried && <span className="tag">carried over</span>}
          {value.isGap && !carried && (
            <span className="tag" style={{ color: "var(--gap)" }}>
              gap · {value.gapReason}
            </span>
          )}
          {value.review && !carried && (
            <span className="tag" style={{ color: "var(--accent)" }}>
              {value.review.decision}
            </span>
          )}
        </div>
      </div>
      <p className="value">{effectiveValue(value)}</p>
      {value.evidence ? (
        <div className="quote">{value.evidence}</div>
      ) : (
        <div className="quote">No source quote — {value.gapReason ?? "gap"}</div>
      )}

      {value.previous && (
        <div className="prev">
          Previous version:{" "}
          <strong>
            {value.previous.review?.decision === "corrected"
              ? value.previous.review.correctedValue
              : value.previous.normalizedValue ??
                (value.previous.isGap ? "gap" : "—")}
          </strong>
          {value.previous.review && (
            <>
              {" "}
              · reviewed as <em>{value.previous.review.decision}</em>
            </>
          )}
          {value.previous.evidence && (
            <div className="quote" style={{ marginTop: "0.5rem" }}>
              {value.previous.evidence}
            </div>
          )}
        </div>
      )}

      {!carried && (
        <div className="actions">
          {!value.isGap && (
            <button
              className="primary"
              disabled={busy || value.review?.decision === "approved"}
              onClick={() => void approve()}
            >
              Approve
            </button>
          )}
          <button disabled={busy} onClick={() => setCorrecting((c) => !c)}>
            Correct
          </button>
          {correcting && (
            <div className="correct-form">
              <input
                value={correction}
                onChange={(e) => setCorrection(e.target.value)}
                placeholder="Corrected value"
              />
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Note (optional)"
              />
              <button
                className="primary"
                disabled={busy || !correction.trim()}
                onClick={() => void correct()}
              >
                Save correction
              </button>
            </div>
          )}
        </div>
      )}
    </article>
  );
}

export default function DocumentPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const [doc, setDoc] = useState<DocumentDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const data = await getDocument(id);
      setDoc(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [id]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const status = doc?.version.status;
    if (status !== "queued" && status !== "extracting") return;
    const t = setInterval(() => void refresh(), 2000);
    return () => clearInterval(t);
  }, [doc?.version.status, refresh]);

  async function onNewVersion(file: File | null) {
    if (!file) return;
    setUploading(true);
    try {
      await uploadVersion(id, file);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
    }
  }

  if (error && !doc) {
    return (
      <main>
        <p className="banner failed">{error}</p>
        <Link href="/" className="back">
          ← Back
        </Link>
      </main>
    );
  }

  if (!doc) {
    return (
      <main>
        <p className="sub">Loading…</p>
      </main>
    );
  }

  const working =
    doc.version.status === "queued" || doc.version.status === "extracting";

  return (
    <main>
      <p>
        <Link href="/" className="back">
          ← All documents
        </Link>
      </p>
      <header className="topbar">
        <div>
          <div className="brand">{doc.title}</div>
          <p className="sub">
            {doc.type} · version {doc.version.number}{" "}
            <span className={`status ${doc.version.status}`}>
              {doc.version.status}
            </span>
          </p>
        </div>
        <div className="progress">
          {doc.progress.pending} pending · {doc.progress.approved} approved ·{" "}
          {doc.progress.corrected} corrected · {doc.progress.carriedOver}{" "}
          carried over
        </div>
      </header>

      {working && (
        <div className="banner working">
          Extraction in progress. This page refreshes every 2 seconds.
        </div>
      )}

      {doc.version.status === "failed" && (
        <div className="banner failed">
          Extraction failed: {doc.version.errorMessage ?? "unknown error"}
          <button
            style={{ marginLeft: "0.75rem" }}
            onClick={() => void retryDocument(id).then(refresh)}
          >
            Retry
          </button>
        </div>
      )}

      <section className="upload-panel">
        <label className="file-btn">
          {uploading ? "Uploading…" : "Upload new version"}
          <input
            type="file"
            accept="application/pdf,.pdf"
            hidden
            disabled={uploading}
            onChange={(e) => void onNewVersion(e.target.files?.[0] ?? null)}
          />
        </label>
        <span className="sub">
          Use fixtures/documents/invoice-001.v2.pdf on the invoice to exercise
          carry-over.
        </span>
      </section>

      {doc.version.status === "extracted" ? (
        <div className="fields">
          {doc.values.map((v) => (
            <FieldCard key={v.id} value={v} onChanged={() => void refresh()} />
          ))}
        </div>
      ) : (
        !working &&
        doc.version.status !== "failed" && (
          <p className="sub">No extracted values yet.</p>
        )
      )}
    </main>
  );
}
