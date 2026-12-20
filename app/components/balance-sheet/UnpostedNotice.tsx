"use client";

import type { CoreBalanceSheetUnposted } from "@/src/lib/coreApi";
import { formatDateAU } from "@/src/lib/dates";

const money = new Intl.NumberFormat("en-AU", {
  style: "currency",
  currency: "AUD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Safety check: transactions that reach neither the P&L nor the balance sheet.
 *
 * 1071 Clearing makes the sheet balance whatever is missing, so the balance
 * check alone reads 0 even when a transaction has dropped out of both sides.
 * The server lists those rows; this makes them impossible to miss.
 */
export default function UnpostedNotice({
  unposted,
  audience,
}: {
  unposted: CoreBalanceSheetUnposted | undefined;
  audience: "accountant" | "client";
}) {
  if (!unposted || unposted.count === 0) return null;
  const { count, total, items } = unposted;
  const noun = count === 1 ? "transaction is" : "transactions are";

  if (audience === "client") {
    return (
      <div className="bs-notice is-sample cp-noprint">
        <span>
          {count} {noun} not included in this balance sheet or in your profit and loss ({money.format(total)}). Your
          accountant needs to file {count === 1 ? "it" : "them"} under an account.
        </span>
      </div>
    );
  }

  return (
    <div className="bs-notice is-sample" role="alert">
      <div style={{ display: "flex", flexDirection: "column", gap: 8, width: "100%" }}>
        <span>
          <b>
            {count} {noun} not in the P&amp;L or the balance sheet ({money.format(total)}).
          </b>{" "}
          The sheet still balances because 1071 Clearing absorbs the difference, so fix these before relying on it.
        </span>
        <details>
          <summary style={{ cursor: "pointer", fontWeight: 600 }}>
            Show {items.length < count ? `the latest ${items.length}` : count === 1 ? "it" : `all ${count}`}
          </summary>
          <table style={{ width: "100%", marginTop: 8, fontSize: 13, borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ textAlign: "left" }}>
                <th style={{ padding: "4px 8px" }}>Date</th>
                <th style={{ padding: "4px 8px" }}>Category</th>
                <th style={{ padding: "4px 8px" }}>Description</th>
                <th style={{ padding: "4px 8px", textAlign: "right" }}>Amount</th>
                <th style={{ padding: "4px 8px" }}>Why it is left out</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td style={{ padding: "4px 8px", whiteSpace: "nowrap" }}>{formatDateAU(item.date)}</td>
                  <td style={{ padding: "4px 8px" }}>{item.category || "—"}</td>
                  <td style={{ padding: "4px 8px" }}>{item.description || "—"}</td>
                  <td style={{ padding: "4px 8px", textAlign: "right", whiteSpace: "nowrap" }}>
                    {money.format(item.amount)}
                  </td>
                  <td style={{ padding: "4px 8px" }}>{item.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </div>
    </div>
  );
}
