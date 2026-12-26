"use client";

import { Notice } from "../../_console/components/ui";
import { errorText } from "../_lib/reportData";

/** Error banner (with retry) for report pages; renders nothing when fine. */
export default function ReportStatus({ error, onRetry }: { error?: unknown; onRetry?: () => void }) {
  if (!error) return null;
  return (
    <Notice
      tone="red"
      title="Couldn't load this report"
      action={
        onRetry ? (
          <button type="button" className="cpc-btn cpc-btn-sm" onClick={onRetry}>
            Retry
          </button>
        ) : undefined
      }
    >
      {errorText(error)}
    </Notice>
  );
}
