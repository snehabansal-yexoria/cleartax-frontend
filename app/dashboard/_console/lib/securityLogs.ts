/**
 * Security logs and action timing for the admin and super admin consoles.
 *
 * The backend does not serve these yet, so the screens use the sample rows
 * below. What the backend needs to log (see SUPER_ADMIN_API_GAPS.md):
 *
 * Sign-in log, one row per attempt:
 *   time, user, role, organisation, result (success / failed),
 *   failure reason, device (from the user agent) and IP address.
 *
 * Action log, one row per request:
 *   clicked_at   - sent by the frontend in the X-Client-Time header
 *   received_at  - noted by the backend when the request arrives
 *   replied_at   - noted by the backend when it sends the reply (empty if none)
 *   user, role, organisation, action name, page, API path, status code.
 *
 * Delay = received_at − clicked_at; processing = replied_at − received_at.
 */

export type SignIn = {
  id: string;
  at: string;
  who: string;
  role: string;
  org: string;
  ok: boolean;
  reason?: string;
  device: string;
  ip: string;
};

export type ActionResult = "success" | "error" | "no-response";

export type ActionLog = {
  id: string;
  /** hh:mm:ss.mmm, today */
  clickedAt: string;
  who: string;
  role: string;
  org: string;
  action: string;
  page: string;
  api: string;
  /** Milliseconds from the click to the backend receiving it. */
  delayMs: number;
  /** Milliseconds the backend took to reply; null when it never replied. */
  processingMs: number | null;
  result: ActionResult;
};

/** Requests without a reply are shown as "No response" after this long. */
export const NO_RESPONSE_AFTER_MS = 30_000;
/** Actions slower than this count as slow. */
export const SLOW_AFTER_MS = 3_000;

export const SIGN_INS: SignIn[] = [
  { id: "s1", at: "16 Dec, 09:02", who: "Akash Sharma", role: "Accountant", org: "Sunrise Accounting Co.", ok: true, device: "Chrome · macOS", ip: "203.12.41.8" },
  { id: "s2", at: "16 Dec, 08:59", who: "Priya Kapoor", role: "Admin", org: "Sunrise Accounting Co.", ok: true, device: "Chrome · macOS", ip: "203.12.41.2" },
  { id: "s3", at: "16 Dec, 08:57", who: "Daniel Lee", role: "Client", org: "Sunrise Accounting Co.", ok: false, reason: "Wrong password", device: "Safari · iPhone", ip: "49.181.22.10" },
  { id: "s4", at: "16 Dec, 08:55", who: "Daniel Lee", role: "Client", org: "Sunrise Accounting Co.", ok: false, reason: "Wrong password", device: "Safari · iPhone", ip: "49.181.22.10" },
  { id: "s5", at: "16 Dec, 08:44", who: "Oliver Brooks", role: "Admin", org: "Swan River Advisory", ok: false, reason: "Wrong MFA code", device: "Safari · macOS", ip: "49.181.30.4" },
  { id: "s6", at: "16 Dec, 08:41", who: "Priya Rajan", role: "Accountant", org: "Sunrise Accounting Co.", ok: true, device: "Edge · Windows", ip: "110.33.7.92" },
  { id: "s7", at: "16 Dec, 08:12", who: "Michael Chen", role: "Accountant", org: "Sunrise Accounting Co.", ok: true, device: "Chrome · Windows", ip: "118.189.4.33" },
  { id: "s8", at: "16 Dec, 07:10", who: "Mei Lin", role: "Admin", org: "Harbour Tax Partners", ok: true, device: "Chrome · Windows", ip: "81.2.69.142" },
  { id: "s9", at: "15 Dec, 21:40", who: "Hannah Scott", role: "Admin", org: "Coastal Ledger Group", ok: false, reason: "Wrong password", device: "Firefox · Windows", ip: "1.120.88.3" },
  { id: "s10", at: "15 Dec, 21:38", who: "Hannah Scott", role: "Admin", org: "Coastal Ledger Group", ok: false, reason: "Wrong password", device: "Firefox · Windows", ip: "1.120.88.3" },
  { id: "s11", at: "15 Dec, 19:30", who: "Linda Flores", role: "Client", org: "Sunrise Accounting Co.", ok: false, reason: "Invite link expired", device: "Chrome · Android", ip: "1.144.90.17" },
  { id: "s12", at: "15 Dec, 17:12", who: "Satnam Singh", role: "Accountant", org: "Sunrise Accounting Co.", ok: false, reason: "Wrong MFA code", device: "Chrome · macOS", ip: "203.12.41.20" },
  { id: "s13", at: "15 Dec, 11:18", who: "priya@adelaidehills.com.au", role: "Admin", org: "Adelaide Hills Accounting", ok: true, device: "Chrome · macOS", ip: "1.144.12.70" },
  { id: "s14", at: "15 Dec, 10:05", who: "Raj Patel", role: "Client", org: "Sunrise Accounting Co.", ok: false, reason: "Email not registered", device: "Safari · iPad", ip: "1.152.3.44" },
];

export const ACTIONS: ActionLog[] = [
  { id: "a1", clickedAt: "11:40:02.100", who: "Priya Kapoor", role: "Admin", org: "Sunrise Accounting Co.", action: "Export clients (Excel)", page: "Clients", api: "POST /api/reports/export", delayMs: 250, processingMs: 3850, result: "success" },
  { id: "a2", clickedAt: "11:32:14.480", who: "Mei Lin", role: "Accountant", org: "Harbour Tax Partners", action: "Run transactions report", page: "Transactions", api: "GET /api/reports/transactions", delayMs: 180, processingMs: 7320, result: "success" },
  { id: "a3", clickedAt: "11:28:51.020", who: "Oliver Brooks", role: "Admin", org: "Swan River Advisory", action: "Remove access", page: "Access control", api: "POST /api/users/remove-access", delayMs: 320, processingMs: 580, result: "success" },
  { id: "a4", clickedAt: "11:26:09.300", who: "Hannah Scott", role: "Accountant", org: "Coastal Ledger Group", action: "Save transaction", page: "Transactions", api: "PATCH /api/transactions/4821", delayMs: 1200, processingMs: null, result: "no-response" },
  { id: "a5", clickedAt: "11:21:40.115", who: "Akash Sharma", role: "Accountant", org: "Sunrise Accounting Co.", action: "Open client", page: "Clients", api: "GET /api/clients/88/portfolio", delayMs: 140, processingMs: 2260, result: "success" },
  { id: "a6", clickedAt: "11:18:03.600", who: "Mei Lin", role: "Admin", org: "Harbour Tax Partners", action: "Invite accountant", page: "Invite users", api: "POST /api/invites", delayMs: 120, processingMs: 1780, result: "success" },
  { id: "a7", clickedAt: "11:15:22.870", who: "Satnam Singh", role: "Accountant", org: "Sunrise Accounting Co.", action: "Reconcile statement", page: "Bank statements", api: "POST /api/reconciliation/run", delayMs: 210, processingMs: 1490, result: "error" },
  { id: "a8", clickedAt: "11:12:40.300", who: "Hannah Scott", role: "Admin", org: "Coastal Ledger Group", action: "Save data settings", page: "Data settings", api: "PUT /api/categories/order", delayMs: 1400, processingMs: null, result: "no-response" },
  { id: "a9", clickedAt: "11:12:05.050", who: "Daniel Lee", role: "Client", org: "Sunrise Accounting Co.", action: "Sign in", page: "Login", api: "POST /api/auth/login", delayMs: 95, processingMs: 420, result: "success" },
  { id: "a10", clickedAt: "11:10:00.430", who: "Jessica Tran", role: "Accountant", org: "Coastal Ledger Group", action: "Search clients", page: "Clients", api: "GET /api/clients?search=lee", delayMs: 110, processingMs: 260, result: "success" },
  { id: "a11", clickedAt: "11:07:18.910", who: "Michael Chen", role: "Accountant", org: "Sunrise Accounting Co.", action: "Save property", page: "Properties", api: "PUT /api/properties/12", delayMs: 130, processingMs: 470, result: "success" },
  { id: "a12", clickedAt: "11:05:11.900", who: "Priya Kapoor", role: "Admin", org: "Sunrise Accounting Co.", action: "Open accountant report", page: "Accountants", api: "GET /api/reports/accountants/7", delayMs: 150, processingMs: 2450, result: "error" },
];

/** Total time from click to reply; null when the backend never replied. */
export function totalMs(row: ActionLog) {
  return row.processingMs == null ? null : row.delayMs + row.processingMs;
}

/** The time the backend received the request, worked out from the click time. */
export function receivedAt(row: ActionLog) {
  const [h, m, s] = row.clickedAt.split(":");
  const ms = Math.round((Number(h) * 3600 + Number(m) * 60 + Number(s)) * 1000) + row.delayMs;
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}.${pad(ms % 1000, 3)}`;
}

export function formatMs(ms: number | null) {
  if (ms == null) return "No response";
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

export function speedOf(row: ActionLog): "normal" | "slow" | "failed" {
  if (row.result !== "success") return "failed";
  return (totalMs(row) ?? 0) > SLOW_AFTER_MS ? "slow" : "normal";
}

export function failureReasons(rows: SignIn[]) {
  const counts = new Map<string, number>();
  for (const row of rows) if (!row.ok && row.reason) counts.set(row.reason, (counts.get(row.reason) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}
