"use client";

import { useFeatureSettings } from "@/app/dashboard/_console/lib/platformSettings";

/**
 * Super admin "maintenance banner" (System settings). Renders nothing until
 * the setting is non-empty, and nothing if the settings API is unavailable.
 */
export default function MaintenanceBanner() {
  const message = useFeatureSettings().data?.maintenance_banner?.trim();
  if (!message) return null;
  return (
    <div
      role="status"
      style={{
        background: "#fff4e0",
        color: "#6b3f00",
        borderBottom: "1px solid #f0d29c",
        padding: "8px 16px",
        fontSize: 14,
        textAlign: "center",
      }}
    >
      {message}
    </div>
  );
}
