"use client";

import type { ReactNode } from "react";
import "../../_console/console.css";

/**
 * Wraps an admin report page in the shared console styles (the same type,
 * cards, tables and filters as the dashboard, data settings and super admin),
 * scoped so nothing leaks into the other admin pages.
 */
export default function ConsoleScope({ children }: { children: ReactNode }) {
  return (
    <div className="cpc cpc-embed">
      <div className="cpc-content">{children}</div>
    </div>
  );
}
