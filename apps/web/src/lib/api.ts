const API_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") || "http://localhost:3001";

export type Progress = {
  pending: number;
  approved: number;
  corrected: number;
  carriedOver: number;
  gaps: number;
};

export type DocumentListItem = {
  id: string;
  type: string;
  title: string;
  currentVersion: {
    id: string;
    number: number;
    status: string;
    errorMessage: string | null;
  } | null;
  progress: Progress;
};

export type Review = {
  id?: string;
  decision: "approved" | "corrected";
  correctedValue: string | null;
  note: string | null;
  carriedOver?: boolean;
};

export type ExtractedValueView = {
  id: string;
  fieldKey: string;
  fieldType: string;
  rawValue: string | null;
  normalizedValue: string | null;
  evidence: string | null;
  evidenceStart: number | null;
  evidenceEnd: number | null;
  evidenceLine: string | null;
  isGap: boolean;
  gapReason: string | null;
  review: Review | null;
  previous: {
    rawValue: string | null;
    normalizedValue: string | null;
    evidence: string | null;
    isGap: boolean;
    gapReason: string | null;
    evidenceLine?: string | null;
    review: Review | null;
  } | null;
};

export type DocumentVersionSummary = {
  id: string;
  number: number;
  status: string;
};

export type DocumentDetail = {
  id: string;
  type: string;
  title: string;
  versions: DocumentVersionSummary[];
  version: {
    id: string;
    number: number;
    status: string;
    errorMessage: string | null;
    parsedText: string | null;
  };
  values: ExtractedValueView[];
  progress: Progress;
};

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
    cache: "no-store",
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`${res.status}: ${body}`);
  }
  return res.json() as Promise<T>;
}

export function listDocuments() {
  return api<DocumentListItem[]>("/documents");
}

export function getDocument(id: string, version?: number) {
  const q = version != null ? `?version=${version}` : "";
  return api<DocumentDetail>(`/documents/${id}${q}`);
}

export function reviewValue(
  valueId: string,
  body:
    | { decision: "approved" }
    | { decision: "corrected"; value: string; note?: string },
) {
  return api(`/values/${valueId}/review`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function retryDocument(id: string, version?: number) {
  const q = version != null ? `?version=${version}` : "";
  return api(`/documents/${id}/retry${q}`, { method: "POST" });
}

export async function uploadDocument(file: File, type: string, title?: string) {
  const form = new FormData();
  form.append("file", file);
  form.append("type", type);
  if (title) form.append("title", title);
  const res = await fetch(`${API_URL}/documents`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function uploadVersion(documentId: string, file: File) {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`${API_URL}/documents/${documentId}/versions`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json() as Promise<{
    id: string;
    version: { id: string; number: number; status: string };
  }>;
}

export { API_URL };
