"use client";

import { useEffect, useState } from "react";

/**
 * Frontend-only progress card for bank statement extraction.
 *
 * The backend stream often sends no progress events, so the bar would sit at 0%.
 * This card shows real upload progress, then an *estimated* reading progress
 * based on the page count (≈15 s + 5 s per page), capped at 90% until the
 * backend says it is done. Real page progress from the stream wins whenever
 * it is ahead of the estimate.
 */

export type ProgressPhase = "uploading" | "reading" | "checking" | "ready" | "error";

export interface StatementUploadProgressProps {
  phase: ProgressPhase;
  fileName: string;
  /** 0–100, real upload progress of the file to storage */
  uploadPct: number;
  /** Page count (from the stream, or counted from the PDF); 0 if unknown */
  pages: number;
  /** Real pages done from the stream, if any */
  pagesDone: number;
  /** Transactions found so far, if the stream reports it */
  txSoFar: number;
  /** ms timestamp when reading started */
  readingStartedAt: number | null;
  errorMessage?: string;
  onRetry?: () => void;
  onUploadCsv?: () => void;
  onDismiss?: () => void;
}

const NAVY = "#28336E";
const TEXT = "#101828";
const MUTED = "#667085";
const BLUE = "#1D6BFF";
const BORDER = "#E4E7EC";

export function estimateSeconds(pages: number): number {
  return 15 + 5 * Math.max(pages, 1);
}

const STEPS: { key: ProgressPhase; label: string }[] = [
  { key: "uploading", label: "Uploading" },
  { key: "reading", label: "Reading pages" },
  { key: "checking", label: "Checking balances" },
  { key: "ready", label: "Ready" },
];

export default function StatementUploadProgress(props: StatementUploadProgressProps) {
  const { phase, fileName, uploadPct, pages, pagesDone, txSoFar, readingStartedAt, errorMessage } = props;
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (phase === "ready" || phase === "error") return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [phase]);

  const est = estimateSeconds(pages);
  const elapsed = readingStartedAt ? (now - readingStartedAt) / 1000 : 0;

  let pct = 0;
  if (phase === "uploading") {
    pct = Math.round((uploadPct / 100) * 10);
  } else if (phase === "reading" || phase === "checking") {
    const estimated = 10 + 80 * (1 - Math.exp((-2.2 * elapsed) / est));
    const real = pages > 0 && pagesDone > 0 ? 10 + 80 * (pagesDone / pages) : 0;
    pct = Math.min(90, Math.max(estimated, real));
    if (phase === "checking") pct = Math.max(pct, 92);
  } else if (phase === "ready") {
    pct = 100;
  }

  const isSlow = (phase === "reading" || phase === "checking") && elapsed > est * 1.5;
  const remaining = Math.max(0, Math.round(est - elapsed));

  let caption = "";
  if (phase === "uploading") caption = `Uploading file… ${uploadPct}%`;
  else if (phase === "reading") {
    const pageText = pages > 0
      ? pagesDone > 0 ? `Reading page ${Math.min(pagesDone + 1, pages)} of ${pages}` : `Reading ${pages} page${pages === 1 ? "" : "s"}`
      : "Reading pages";
    const txText = txSoFar > 0 ? ` · ${txSoFar} transactions found` : "";
    const timeText = remaining > 0 ? ` · about ${remaining < 60 ? `${remaining} sec` : `${Math.ceil(remaining / 60)} min`} left` : "";
    caption = `${pageText}${txText}${timeText}`;
  } else if (phase === "checking") caption = "Checking opening and closing balances…";
  else if (phase === "ready") caption = "Statement is ready";

  const activeIndex = phase === "error" ? -1 : STEPS.findIndex((s) => s.key === phase);

  if (phase === "error") {
    return (
      <div style={{ ...card, borderColor: "#FECDCA", background: "#FFFBFA" }}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
          <div style={{ ...iconCircle, background: "#FEE4E2", color: "#D92D20" }}>!</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 600, color: TEXT, fontSize: 14 }}>We couldn&apos;t read {fileName || "this statement"}</div>
            <div style={{ color: MUTED, fontSize: 13, marginTop: 4 }}>
              {errorMessage || "Some pages could not be read. Please try again."}
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
              {props.onRetry && (
                <button type="button" onClick={props.onRetry} style={primaryBtn}>Try again</button>
              )}
              {props.onUploadCsv && (
                <button type="button" onClick={props.onUploadCsv} style={secondaryBtn}>Upload as CSV instead</button>
              )}
              {props.onDismiss && (
                <button type="button" onClick={props.onDismiss} style={linkBtn}>Dismiss</button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={card} role="status" aria-live="polite">
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <div style={{ ...iconCircle, background: "#EEF4FF", color: NAVY }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <path d="M14 2v6h6" />
          </svg>
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
            <span style={{ fontWeight: 600, color: TEXT, fontSize: 14, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {fileName || "Bank statement"}
            </span>
            <span style={{ fontWeight: 600, color: NAVY, fontSize: 13, fontVariantNumeric: "tabular-nums" }}>{Math.round(pct)}%</span>
          </div>
          <div style={{ color: MUTED, fontSize: 12.5, marginTop: 2 }}>{caption}</div>
        </div>
      </div>

      <div style={{ background: "#EAECF0", borderRadius: 999, height: 8, marginTop: 12, overflow: "hidden" }}>
        <div
          style={{
            background: phase === "ready" ? "#12B76A" : BLUE,
            height: 8,
            borderRadius: 999,
            width: `${pct}%`,
            transition: "width 0.5s ease",
          }}
        />
      </div>

      <div style={{ display: "flex", gap: 6, marginTop: 12, flexWrap: "wrap" }}>
        {STEPS.map((s, i) => {
          const done = i < activeIndex || phase === "ready";
          const active = i === activeIndex && phase !== "ready";
          return (
            <div key={s.key} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, color: done ? "#067647" : active ? NAVY : "#98A2B3", fontWeight: active ? 600 : 500 }}>
              <span
                style={{
                  width: 18, height: 18, borderRadius: 999, display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 11,
                  background: done ? "#DCFAE6" : active ? "#EEF4FF" : "#F2F4F7",
                  border: active ? `1.5px solid ${BLUE}` : "1.5px solid transparent",
                }}
              >
                {done ? "✓" : i + 1}
              </span>
              {s.label}
              {i < STEPS.length - 1 && <span style={{ color: "#D0D5DD", margin: "0 4px" }}>—</span>}
            </div>
          );
        })}
      </div>

      {isSlow && (
        <div style={{ marginTop: 12, padding: "8px 12px", background: "#FFFAEB", border: "1px solid #FEDF89", borderRadius: 8, color: "#B54708", fontSize: 12.5 }}>
          This is taking longer than usual. Large or scanned statements can take a few minutes — we&apos;re still working on it.
        </div>
      )}

      {phase !== "ready" && (
        <div style={{ marginTop: 10, color: MUTED, fontSize: 12 }}>
          You can leave this page. We&apos;ll keep reading in the background and let you know when it&apos;s ready.
        </div>
      )}
    </div>
  );
}

/** Rough page count of a PDF in the browser, no library needed. Returns 0 if unknown. */
export async function countPdfPages(file: File): Promise<number> {
  if (!/\.pdf$/i.test(file.name)) return 0;
  try {
    const buf = await file.arrayBuffer();
    const text = new TextDecoder("latin1").decode(buf);
    const counts = Array.from(text.matchAll(/\/Type\s*\/Pages[\s\S]{0,200}?\/Count\s+(\d+)/g)).map((m) => Number(m[1]));
    if (counts.length) return Math.max(...counts);
    const pages = text.match(/\/Type\s*\/Page(?!s)/g);
    if (pages?.length) return pages.length;
  } catch { /* fall through */ }
  // Fallback: ~80 KB per page
  return Math.max(1, Math.round(file.size / 80_000));
}

const card: React.CSSProperties = {
  margin: "12px 16px",
  padding: 16,
  border: `1px solid ${BORDER}`,
  borderRadius: 12,
  background: "#FFFFFF",
  boxShadow: "0 1px 2px rgba(16,24,40,0.05)",
  fontFamily: "inherit",
};

const iconCircle: React.CSSProperties = {
  width: 36, height: 36, borderRadius: 999, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, flexShrink: 0,
};

const primaryBtn: React.CSSProperties = {
  background: NAVY, color: "#fff", border: "none", borderRadius: 8, padding: "8px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer",
};

const secondaryBtn: React.CSSProperties = {
  background: "#fff", color: TEXT, border: `1px solid ${BORDER}`, borderRadius: 8, padding: "8px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer",
};

const linkBtn: React.CSSProperties = {
  background: "none", color: MUTED, border: "none", padding: "8px 6px", fontSize: 13, cursor: "pointer",
};
