import { NextResponse } from "next/server";
import { setCoreReminderState, type CoreReminderAction } from "@/src/lib/coreApi";
import { getBearerToken, renderUpstreamError } from "@/src/lib/coreApiProxy";

const ACTIONS: CoreReminderAction[] = ["mark-paid", "dismiss", "reopen"];

// POST /api/reminders/{id}/{mark-paid|dismiss|reopen} — close or reopen a
// payment reminder (a transaction saved as a regular payment). mark-paid takes
// { transactionId } — the transaction that paid it.
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string; action: string }> },
) {
  const token = getBearerToken(req);
  if (!token) {
    return NextResponse.json({ error: "No token" }, { status: 401 });
  }
  const { id, action } = await params;
  if (!ACTIONS.includes(action as CoreReminderAction)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  let paymentId: string | undefined;
  if (action === "mark-paid") {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const raw = body.transactionId ?? body.transaction_id;
    paymentId = typeof raw === "string" ? raw.trim() : "";
    if (!paymentId) {
      return NextResponse.json({ error: "transactionId is required" }, { status: 400 });
    }
  }

  try {
    return NextResponse.json(
      await setCoreReminderState(token, id, action as CoreReminderAction, paymentId),
    );
  } catch (error) {
    return renderUpstreamError(`POST /api/reminders/${action}`, error);
  }
}
