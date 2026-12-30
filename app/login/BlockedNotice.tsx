"use client";

import { useSyncExternalStore } from "react";
import { ACCESS_BLOCK_MESSAGES, blockedCodeFromSearch } from "@/src/lib/accessGuard";

const subscribe = () => () => undefined;
const readSearch = () => window.location.search;
const serverSearch = () => "";

/**
 * The role picker at /login has no error banner of its own. A forced sign-out
 * lands here (with ?blocked=<code>) only when the user's role could not be
 * read; say why at the top of the page.
 */
export default function BlockedNotice() {
  const code = blockedCodeFromSearch(useSyncExternalStore(subscribe, readSearch, serverSearch));
  if (!code) return null;

  return (
    <div
      role="alert"
      style={{
        position: "fixed",
        top: "16px",
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 1000,
        width: "min(560px, calc(100% - 32px))",
        padding: "12px 16px",
        borderRadius: "12px",
        background: "#fef2f2",
        border: "1px solid rgba(239, 68, 68, 0.3)",
        color: "#dc2626",
        fontSize: "0.92rem",
        fontWeight: 500,
        textAlign: "center",
        boxShadow: "0 12px 30px rgba(31, 42, 95, 0.12)",
      }}
    >
      {ACCESS_BLOCK_MESSAGES[code]}
    </div>
  );
}
