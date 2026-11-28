"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  listDocuments,
  retryDocument,
  uploadDocument,
  type DocumentListItem,
} from "@/lib/api";

function formatProgress(p: DocumentListItem["progress"]) {
  const parts: string[] = [];
  if (p.pending) parts.push(`${p.pending} pending`);
  if (p.approved) parts.push(`${p.approved} approved`);
  if (p.corrected) parts.push(`${p.corrected} corrected`);
  if (p.carriedOver) parts.push(`${p.carriedOver} carried over`);
  if (p.gaps) parts.push(`${p.gaps} gaps`);
  return parts.join(" · ") || "no values yet";
}

export default function HomePage() {
  const [docs, setDocs] = useState<DocumentListItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [type, setType] = useState("invoice");

  const refresh = useCallback(async () => {
    try {
      const data = await listDocuments();
      setDocs(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const busy = docs.some(
      (d) =>
        d.currentVersion?.status === "queued" ||
        d.currentVersion?.status === "extracting",
    );
    if (!busy) return;
    const t = setInterval(() => void refresh(), 2000);
    return () => clearInterval(t);
  }, [docs, refresh]);

  async function onUpload(file: File | null) {
    if (!file) return;
    setUploading(true);
    try {
      await uploadDocument(file, type);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
    }
  }

  return (
    <main>
      <header className="topbar">
        <div>
          <div className="brand">
            Document <span>Review</span>
          </div>
          <p className="sub">
            Extracted values stay provisional until a reviewer checks the source
            quote.
          </p>
        </div>
      </header>

      <section className="upload-panel">
        <select value={type} onChange={(e) => setType(e.target.value)}>
          <option value="invoice">invoice</option>
          <option value="lease">lease</option>
          <option value="market_report">market_report</option>
        </select>
        <label className="file-btn">
          {uploading ? "Uploading…" : "Upload PDF"}
          <input
            type="file"
            accept="application/pdf,.pdf"
            hidden
            disabled={uploading}
            onChange={(e) => void onUpload(e.target.files?.[0] ?? null)}
          />
        </label>
        <span className="sub">Upload returns immediately; extraction runs in the background.</span>
      </section>

      {error && (
        <div className="banner failed">
          Could not reach the API: {error}
        </div>
      )}

      <div className="list">
        {docs.map((doc) => {
          const status = doc.currentVersion?.status ?? "queued";
          return (
            <Link key={doc.id} href={`/documents/${doc.id}`} className="doc-row">
              <div>
                <h2 className="doc-title">{doc.title}</h2>
                <div className="meta">
                  {doc.type} · v{doc.currentVersion?.number ?? "—"}{" "}
                  <span className={`status ${status}`}>{status}</span>
                </div>
                {status === "failed" && doc.currentVersion?.errorMessage && (
                  <div className="meta" style={{ marginTop: "0.35rem" }}>
                    {doc.currentVersion.errorMessage}
                    <button
                      style={{ marginLeft: "0.5rem" }}
                      onClick={(e) => {
                        e.preventDefault();
                        void retryDocument(doc.id).then(refresh);
                      }}
                    >
                      Retry
                    </button>
                  </div>
                )}
              </div>
              <div className="progress">{formatProgress(doc.progress)}</div>
            </Link>
          );
        })}
        {docs.length === 0 && !error && (
          <p className="sub">No documents yet. Seed or upload a PDF to begin.</p>
        )}
      </div>
    </main>
  );
}
