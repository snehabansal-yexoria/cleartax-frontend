"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { getSession } from "@/src/lib/session";
import "./yexoria-buddy.css";
import { TRIAL_INVITE_NOTE, TRIAL_LOCKS } from "@/src/lib/appConfig";

/* ------------------------------------------------------------------ types */

type BuddyRole = "accountant" | "client";

type StepState = "pending" | "running" | "done" | "failed";

type RunStep = { label: string; state: StepState };

type RunLink = { label: string; href: string };

type Message =
  | { id: string; kind: "user"; text: string }
  | { id: string; kind: "buddy"; text: string; chips?: string[] }
  | {
      id: string;
      kind: "run";
      title: string;
      steps: RunStep[];
      startedAt: number;
      endedAt: number | null;
      result: string | null;
      link: RunLink | null;
      failed: boolean;
    };

type StepFn = (ctx: RunContext) => Promise<string | void>;

type Plan = {
  title: string;
  steps: { label: string; run: StepFn }[];
  link?: RunLink;
};

type RunContext = {
  token: () => Promise<string>;
  navigate: (href: string) => void;
  notes: string[];
  signal: AbortSignal;
};

type ClientRow = { id: string; name: string; email: string; status: string; assignedAccountantName?: string };
type EntityRow = { id: string; name: string; entityType: string };

/* --------------------------------------------------------------- helpers */

const MIN_STEP_MS = 450;
const uid = () => Math.random().toString(36).slice(2, 10);

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const t = window.setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      window.clearTimeout(t);
      reject(new DOMException("Stopped", "AbortError"));
    });
  });
}

function titleCase(value: string) {
  return value.replace(/\b\w/g, (c) => c.toUpperCase());
}

async function getJson<T>(path: string, token: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(path, { headers: { Authorization: `Bearer ${token}` }, signal });
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return (await res.json()) as T;
}

/* ----------------------------------------------------- command → plan */

// buddy-mode: the buddy runs three fixed pointers per role. Anything else gets
// a "coming soon" card (SOON_LINES below).
const SUGGESTIONS: Record<BuddyRole, string[]> = {
  accountant: TRIAL_LOCKS
    ? ["How many clients do I have?", "Find client Priya"]
    : ["How many clients do I have?", "Find client Priya", "Invite a new client"],
  client: ["List my entities", "Add a new entity", "Add a transaction"],
};

const CAPABILITIES: Record<BuddyRole, string> = {
  accountant: TRIAL_LOCKS
    ? "Right now I can summarise your clients or find a client."
    : "Right now I can summarise your clients, find a client, or start a client invite.",
  client: "Right now I can list your entities, start a new entity, or start a new transaction.",
};

function go(label: string, href: string, title: string): Plan {
  return {
    title,
    link: { label, href },
    steps: [
      { label: "Understanding your request", run: async () => undefined },
      {
        label: `Opening ${label}`,
        run: async (ctx) => {
          ctx.navigate(href);
          return `${label} is open.`;
        },
      },
    ],
  };
}

function planFor(role: BuddyRole, raw: string): Plan | null {
  const text = raw.toLowerCase().trim();
  const has = (...words: string[]) => words.some((w) => text.includes(w));

  if (role === "accountant") {
    const find = text.match(/(?:find|search|look ?up)\s+(?:for\s+)?(?:a\s+)?(?:client\s+)?(.+)/);
    if (has("how many", "count", "summary", "overview") && has("client")) {
      return {
        title: "Counting your clients",
        link: { label: "Clients", href: "/dashboard/accountant/clients" },
        steps: [
          { label: "Understanding your request", run: async () => undefined },
          {
            label: "Fetching clients from your organisation",
            run: async (ctx) => {
              const data = await getJson<{ clients?: ClientRow[] }>(
                "/api/users/me/clients",
                await ctx.token(),
                ctx.signal,
              );
              const list = data.clients || [];
              const active = list.filter((c) => /active/i.test(c.status)).length;
              ctx.notes.push(
                `You have **${list.length} clients**, ${active} active and ${list.length - active} still pending.`,
              );
            },
          },
          { label: "Preparing the summary", run: async (ctx) => ctx.notes.join(" ") },
        ],
      };
    }
    if (has("invite") && !TRIAL_LOCKS) {
      return go("the invite form", "/dashboard/accountant/clients?invite=1", "Starting a client invite");
    }
    if (find) {
      const query = find[1].replace(/[?.!]+$/, "").trim();
      return {
        title: `Looking up “${query}”`,
        link: { label: "Search results", href: `/dashboard/accountant/clients?q=${encodeURIComponent(query)}` },
        steps: [
          { label: "Understanding your request", run: async () => undefined },
          {
            label: "Searching your clients",
            run: async (ctx) => {
              const data = await getJson<{ clients?: ClientRow[] }>(
                "/api/users/me/clients",
                await ctx.token(),
                ctx.signal,
              );
              const hits = (data.clients || []).filter((c) =>
                `${c.name} ${c.email}`.toLowerCase().includes(query.toLowerCase()),
              );
              ctx.notes.push(
                hits.length
                  ? `Found **${hits.length} ${hits.length === 1 ? "match" : "matches"}**: ${hits
                      .slice(0, 4)
                      .map((c) => `${c.name}${c.assignedAccountantName ? ` (with ${c.assignedAccountantName})` : ""}`)
                      .join(", ")}.`
                  : `No client matches “${query}”.`,
              );
            },
          },
          {
            label: "Opening the client list",
            run: async (ctx) => {
              ctx.navigate(`/dashboard/accountant/clients?q=${encodeURIComponent(query)}`);
              return ctx.notes.join(" ");
            },
          },
        ],
      };
    }
    return null;
  }

  // client
  if (has("entit") && has("add", "new", "create", "register")) {
    return go("a new entity", "/dashboard/client/entities/new", "Starting a new entity");
  }
  if (has("entit", "summary", "overview", "what do i have")) {
    return {
      title: "Listing your entities",
      link: { label: "Your entities", href: "/dashboard/client/entities" },
      steps: [
        { label: "Understanding your request", run: async () => undefined },
        {
          label: "Fetching your entities",
          run: async (ctx) => {
            const data = await getJson<{ items?: EntityRow[] }>("/api/entities", await ctx.token(), ctx.signal);
            const list = data.items || [];
            ctx.notes.push(
              list.length
                ? `You have **${list.length} entities**: ${list
                    .map((e) => `${e.name} (${titleCase(e.entityType)})`)
                    .join(", ")}.`
                : "You haven't added an entity yet. Say “add a new entity” and I'll start one.",
            );
          },
        },
        { label: "Preparing the summary", run: async (ctx) => ctx.notes.join(" ") },
      ],
    };
  }
  if (has("add", "new", "create", "record") && has("transaction", "expense", "income", "invoice")) {
    return go("a new transaction", "/dashboard/client/transactions/new", "Starting a new transaction");
  }
  return null;
}

/* ---------------------------------------------------------- welcome data */

type IconName = "users" | "search" | "invite" | "receipt" | "building" | "spark" | "chart" | "upload" | "scan";

type Tone = "navy" | "sage" | "gold" | "plum";

type Chip = { icon: IconName; tone: Tone; title: string; command: string; soon?: boolean };

// Three pointers per role that really work, plus one that previews what is coming.
const CHIPS: Record<BuddyRole, Chip[]> = {
  accountant: [
    { icon: "chart", tone: "navy", title: "Client summary", command: "How many clients do I have?" },
    { icon: "search", tone: "sage", title: "Find a client", command: "Find client " },
    TRIAL_LOCKS
      ? { icon: "invite", tone: "gold", title: "Chase missing documents", command: "Remind clients about missing documents", soon: true }
      : { icon: "invite", tone: "gold", title: "Invite a client", command: "Invite a new client" },
    { icon: "spark", tone: "plum", title: "Explain a report", command: "Explain my P&L report", soon: true },
  ],
  client: [
    { icon: "building", tone: "navy", title: "My entities", command: "List my entities" },
    { icon: "spark", tone: "sage", title: "Add an entity", command: "Add a new entity" },
    { icon: "receipt", tone: "gold", title: "Add a transaction", command: "Add a transaction" },
    { icon: "chart", tone: "plum", title: "Explain my tax", command: "Explain my tax for this year", soon: true },
  ],
};

const COPY: Record<BuddyRole, { tagline: string; eyebrow: string; tryLabel: string; tryCommand: string }> = {
  accountant: {
    tagline: "Your AI practice assistant.",
    eyebrow: "Turn numbers into next steps",
    tryLabel: "Try: client summary",
    tryCommand: "How many clients do I have?",
  },
  client: {
    tagline: "Your AI money assistant.",
    eyebrow: "Your money, made simple",
    tryLabel: "Try: my entities",
    tryCommand: "List my entities",
  },
};

// Every request Buddy can't handle yet ends with the same closing line.
const SOON_LINES: { title: string; copy: string }[] = [
  { title: "Brewing in the lab", copy: "Ooh, good one. That skill is still in the lab — our team is teaching me right now, and I'm a quick learner." },
  { title: "On the coming-soon shelf", copy: "You've got great taste. This one is being polished in the workshop and lands in an upcoming update." },
  { title: "Under construction", copy: "Not yet, but soon. The engineers are wiring this up as we speak — think of it as a sneak peek." },
  { title: "Almost there", copy: "I can see where you're going with this. That feature is mid-build and I can't wait to show you." },
];
const SOON_CLOSER = "Our team is building something cool here. Tap Notify me and you'll be the first to try it.";
const NOTIFY_KEY = "yexoria.buddy.notify";

function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, React.ReactNode> = {
    users: (
      <>
        <path d="M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1" />
        <circle cx="9.5" cy="7" r="3.5" />
      </>
    ),
    chart: <path d="M5 20V11M12 20V5M19 20v-6" />,
    search: (
      <>
        <circle cx="11" cy="11" r="6.5" />
        <path d="m20 20-4.2-4.2" />
      </>
    ),
    invite: (
      <>
        <rect x="3" y="5" width="18" height="14" rx="2.5" />
        <path d="m4 7 8 6 8-6" />
      </>
    ),
    receipt: (
      <>
        <path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" />
        <path d="M9 8h6M9 12h6" />
      </>
    ),
    building: (
      <>
        <rect x="4" y="3" width="11" height="18" rx="1.5" />
        <path d="M15 9h4a1 1 0 0 1 1 1v11M8 7h3M8 11h3M8 15h3" />
      </>
    ),
    spark: <path d="M12 3l2 6.2L20 12l-6 2.8L12 21l-2-6.2L4 12l6-2.8z" />,
    upload: <path d="M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />,
    scan: (
      <>
        <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3" />
        <path d="M8 12h8" />
      </>
    ),
  };
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="yxb-ico">
      {paths[name]}
    </svg>
  );
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

function Mark({ size = 42 }: { size?: number }) {
  return (
    <span className="yxb-mark" style={{ width: size, height: size }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/yexoria-mark.png" alt="" />
    </span>
  );
}

function Rich({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("**") && p.endsWith("**") ? <strong key={i}>{p.slice(2, -2)}</strong> : <span key={i}>{p}</span>,
      )}
    </>
  );
}

function readNotified(): string[] {
  try {
    return JSON.parse(window.localStorage.getItem(NOTIFY_KEY) || "[]") as string[];
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------- speech */

type Recognition = {
  lang: string;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function getRecognition(): (new () => Recognition) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

/* ------------------------------------------------------------ component */

type SoonMessage = { id: string; kind: "soon"; ask: string; title: string; copy: string };
type ChatMessage = Message | SoonMessage;

export default function YexoriaBuddy({ role, email }: { role: BuddyRole; email?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [file, setFile] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [menuOpen, setMenuOpen] = useState(false);
  // The buddy only mounts after the client-side session check, so window is available here.
  const [canListen] = useState(() => Boolean(getRecognition()));
  const [voice, setVoice] = useState(false);
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState("");
  const [notified, setNotified] = useState<string[]>(readNotified);
  const [votes, setVotes] = useState<Record<string, "up" | "down">>({});
  const [copied, setCopied] = useState<string | null>(null);
  const [hello] = useState(greeting);
  const abortRef = useRef<AbortController | null>(null);
  const recRef = useRef<Recognition | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const soonCount = useRef(0);

  const firstName = useMemo(() => {
    const local = (email || "").split("@")[0] || "";
    const word = local.split(/[._-]/)[0] || "";
    return word ? word[0].toUpperCase() + word.slice(1) : "";
  }, [email]);

  useEffect(() => {
    if (!busy) return;
    const t = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(t);
  }, [busy]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, open]);

  useEffect(() => {
    if (open && !voice) window.setTimeout(() => inputRef.current?.focus(), 250);
  }, [open, voice]);

  const stopListening = useCallback(() => {
    recRef.current?.stop();
    setListening(false);
  }, []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        if (voice) {
          stopListening();
          setVoice(false);
          return;
        }
        setMenuOpen((m) => {
          if (!m) setOpen(false);
          return false;
        });
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((v) => !v);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [voice, stopListening]);

  useEffect(() => () => recRef.current?.stop(), []);

  const patchRun = useCallback((id: string, patch: (m: Extract<Message, { kind: "run" }>) => Partial<Message>) => {
    setMessages((list) =>
      list.map((m) => (m.id === id && m.kind === "run" ? ({ ...m, ...patch(m) } as ChatMessage) : m)),
    );
  }, []);

  const soonReply = useCallback((ask: string): SoonMessage => {
    const line = SOON_LINES[soonCount.current % SOON_LINES.length];
    soonCount.current += 1;
    return { id: uid(), kind: "soon", ask, ...line };
  }, []);

  const send = useCallback(
    async (input: string) => {
      const text = input.trim();
      const attached = file;
      if ((!text && !attached) || busy) return;
      setDraft("");
      setFile(null);
      setMenuOpen(false);
      const userMsg: Message = { id: uid(), kind: "user", text: attached ? `${text || "Can you read this file?"}\nAttached: ${attached}` : text };
      const plan = attached ? null : planFor(role, text);

      if (!plan && TRIAL_LOCKS && role === "accountant" && /\binvit/i.test(text)) {
        setMessages((l) => [
          ...l,
          userMsg,
          { id: uid(), kind: "buddy", text: `${TRIAL_INVITE_NOTE} Contact the Yexoria team and we'll add the client for you.`, chips: SUGGESTIONS[role] },
        ]);
        return;
      }

      if (!plan) {
        const greetingOnly = !attached && /^(hi|hello|hey|help)\b/i.test(text);
        setMessages((l) => [
          ...l,
          userMsg,
          greetingOnly
            ? { id: uid(), kind: "buddy", text: `Hi${firstName ? ` ${firstName}` : ""}! ${CAPABILITIES[role]}`, chips: SUGGESTIONS[role] }
            : soonReply(text || attached || ""),
        ]);
        return;
      }

      const runId = uid();
      const startedAt = Date.now();
      setNow(startedAt);
      setBusy(true);
      setMessages((l) => [
        ...l,
        userMsg,
        {
          id: runId,
          kind: "run",
          title: plan.title,
          steps: plan.steps.map((s) => ({ label: s.label, state: "pending" })),
          startedAt,
          endedAt: null,
          result: null,
          link: plan.link ?? null,
          failed: false,
        },
      ]);

      const controller = new AbortController();
      abortRef.current = controller;
      const ctx: RunContext = {
        notes: [],
        signal: controller.signal,
        navigate: (href) => router.push(href),
        token: async () => {
          const session = await getSession();
          if (!session) throw new Error("Your session has expired. Please sign in again.");
          return session.getIdToken().getJwtToken();
        },
      };

      let result = "";
      let failed = false;
      for (let i = 0; i < plan.steps.length; i += 1) {
        patchRun(runId, (m) => ({ steps: m.steps.map((s, j) => (j === i ? { ...s, state: "running" } : s)) }));
        try {
          const [out] = await Promise.all([plan.steps[i].run(ctx), wait(MIN_STEP_MS, controller.signal)]);
          if (typeof out === "string" && out) result = out;
          patchRun(runId, (m) => ({ steps: m.steps.map((s, j) => (j === i ? { ...s, state: "done" } : s)) }));
        } catch (error) {
          failed = true;
          const stopped = error instanceof DOMException && error.name === "AbortError";
          result = stopped ? "Stopped. Nothing else was changed." : `That didn't work: ${(error as Error).message}`;
          patchRun(runId, (m) => ({ steps: m.steps.map((s, j) => (j === i ? { ...s, state: "failed" } : s)) }));
          break;
        }
      }
      patchRun(runId, () => ({ endedAt: Date.now(), result: result || "Done.", failed }));
      setBusy(false);
      abortRef.current = null;
    },
    [busy, file, firstName, patchRun, role, router, soonReply],
  );

  function startVoice() {
    const Rec = getRecognition();
    if (!Rec) return;
    recRef.current?.stop();
    const rec = new Rec();
    rec.lang = "en-AU";
    rec.interimResults = true;
    rec.onresult = (event) => {
      setHeard(
        Array.from(event.results)
          .map((r) => r[0].transcript)
          .join(""),
      );
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recRef.current = rec;
    setHeard("");
    setVoice(true);
    setListening(true);
    setMenuOpen(false);
    rec.start();
  }

  function closeVoice(keepText: boolean) {
    stopListening();
    if (keepText && heard) setDraft(heard);
    setVoice(false);
    setHeard("");
  }

  function sendHeard() {
    const said = heard;
    closeVoice(false);
    send(said);
  }

  function notify(ask: string) {
    setNotified((list) => {
      const next = list.includes(ask) ? list : [...list, ask];
      try {
        window.localStorage.setItem(NOTIFY_KEY, JSON.stringify(next.slice(-50)));
      } catch {
        // Storage blocked: the button still shows the choice for this visit.
      }
      return next;
    });
  }

  async function copyText(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      window.setTimeout(() => setCopied((c) => (c === id ? null : c)), 1400);
    } catch {
      // Clipboard blocked: nothing to do, the text is still on screen.
    }
  }

  const chips = CHIPS[role];
  const copy = COPY[role];
  const empty = messages.length === 0;
  const canSend = Boolean(draft.trim() || file);

  function vote(id: string, dir: "up" | "down") {
    setVotes((v) => {
      const next = { ...v };
      if (next[id] === dir) delete next[id];
      else next[id] = dir;
      return next;
    });
  }

  function feedback(id: string, text: string) {
    return (
      <div className="yxb-actions">
        <button type="button" onClick={() => copyText(id, text)}>
          {copied === id ? "Copied" : "Copy"}
        </button>
        <button type="button" aria-label="Helpful" aria-pressed={votes[id] === "up"} className={votes[id] === "up" ? "is-up" : ""} onClick={() => vote(id, "up")}>
          <svg viewBox="0 0 24 24"><path d="M7 10v11H3V10zM7 10l4-7a2 2 0 0 1 3 2l-1 5h6a2 2 0 0 1 2 2.3l-1.4 7A2 2 0 0 1 17.6 21H7" /></svg>
        </button>
        <button type="button" aria-label="Not helpful" aria-pressed={votes[id] === "down"} className={votes[id] === "down" ? "is-down" : ""} onClick={() => vote(id, "down")}>
          <svg viewBox="0 0 24 24"><path d="M17 14V3h4v11zM17 14l-4 7a2 2 0 0 1-3-2l1-5H5a2 2 0 0 1-2-2.3l1.4-7A2 2 0 0 1 6.4 3H17" /></svg>
        </button>
      </div>
    );
  }

  return (
    <div className={`yxb is-${role} ${open ? "is-open" : ""}`}>
      <div className="yxb-scrim" aria-hidden="true" onClick={() => setOpen(false)} />
      <section className="yxb-panel" role="dialog" aria-label="Yexoria Buddy" aria-hidden={!open}>
        <header className="yxb-head">
          <Mark />
          <div className="yxb-head-id">
            <strong>YEXORIA BUDDY</strong>
            <span className={busy ? "is-busy" : ""}>{busy ? "Working on it…" : copy.tagline}</span>
          </div>
          {empty ? (
            <span className="yxb-role">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l2.2 6.6L21 11l-6.8 2.4L12 20l-2.2-6.6L3 11l6.8-2.4z" /></svg>
              {role === "accountant" ? "Accountant" : "Client"}
            </span>
          ) : (
            <button type="button" className="yxb-pill" disabled={busy} onClick={() => setMessages([])}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
              New
            </button>
          )}
          <button type="button" className="yxb-close" aria-label="Close" title="Close (Esc)" onClick={() => setOpen(false)}>
            <svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </header>

        <div className="yxb-body" ref={listRef}>
          {empty ? (
            <div className="yxb-hero">
              <p className="yxb-eyebrow">{copy.eyebrow}</p>
              <h2>
                <span>How can I help you</span>
                <em>
                  {hello === "Good evening" ? "this evening" : "today"}
                  {firstName ? `, ${firstName}` : ""}?
                </em>
              </h2>
              <div className="yxb-chips">
                {chips.map((c) => (
                  <button
                    key={c.title}
                    type="button"
                    className={`yxb-chip is-${c.tone}`}
                    onClick={() => (c.command.endsWith(" ") ? (setDraft(c.command), inputRef.current?.focus()) : send(c.command))}
                  >
                    <span className="yxb-chip-ico">
                      <Icon name={c.icon} />
                    </span>
                    <span className="yxb-chip-label">{c.title}</span>
                    {c.soon ? <i className="yxb-soon-dot" aria-label="Coming soon" /> : null}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((m) => {
              if (m.kind === "user") {
                return (
                  <div key={m.id} className="yxb-row is-user">
                    <p className="yxb-bubble">{m.text}</p>
                  </div>
                );
              }
              if (m.kind === "soon") {
                const isOn = notified.includes(m.ask);
                return (
                  <div key={m.id} className="yxb-row is-buddy">
                    <Mark size={30} />
                    <div className="yxb-stack">
                      <article className="yxb-soon">
                        <header>
                          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l2.2 6.6L21 11l-6.8 2.4L12 20l-2.2-6.6L3 11l6.8-2.4z" /></svg>
                          {m.title}
                        </header>
                        <p>{m.copy}</p>
                        <p className="yxb-soon-closer">{SOON_CLOSER}</p>
                        <div className="yxb-soon-actions">
                          <button type="button" className={`yxb-notify ${isOn ? "is-on" : ""}`} onClick={() => notify(m.ask)} disabled={isOn}>
                            {isOn ? "✓ You'll hear first" : "Notify me"}
                          </button>
                          <button type="button" className="yxb-ghost" onClick={() => send(copy.tryCommand)} disabled={busy}>
                            {copy.tryLabel}
                          </button>
                        </div>
                      </article>
                      {feedback(m.id, `${m.copy} ${SOON_CLOSER}`)}
                    </div>
                  </div>
                );
              }
              if (m.kind === "buddy") {
                return (
                  <div key={m.id} className="yxb-row is-buddy">
                    <Mark size={30} />
                    <div className="yxb-stack">
                      <p className="yxb-say">
                        <Rich text={m.text} />
                      </p>
                      {feedback(m.id, m.text)}
                    </div>
                  </div>
                );
              }
              const elapsed = (m.endedAt ?? now) - m.startedAt;
              const done = m.steps.filter((s) => s.state === "done").length;
              const running = m.endedAt === null;
              return (
                <div key={m.id} className="yxb-row is-buddy">
                  <Mark size={30} />
                  <div className="yxb-stack">
                    <article className={`yxb-run ${running ? "is-running" : m.failed ? "is-failed" : "is-done"}`}>
                      <header>
                        <span>{m.title}</span>
                        <span className="yxb-time">
                          {running ? "Working…" : `${m.failed ? "Stopped" : "Done"} in ${(elapsed / 1000).toFixed(1)}s`}
                        </span>
                      </header>
                      <div className="yxb-bar" aria-hidden="true">
                        <span style={{ width: `${(done / m.steps.length) * 100}%` }} />
                      </div>
                      <ol>
                        {m.steps.map((s, i) => (
                          <li key={i} className={`is-${s.state}`}>
                            <span className="yxb-tick" aria-hidden="true">
                              {s.state === "done" ? "✓" : s.state === "failed" ? "×" : ""}
                            </span>
                            {s.label}
                          </li>
                        ))}
                      </ol>
                      {!running && m.link && !m.failed && pathname !== m.link.href.split("?")[0] ? (
                        <button type="button" className="yxb-open" onClick={() => router.push(m.link!.href)}>
                          Open {m.link.label} →
                        </button>
                      ) : null}
                    </article>
                    {m.result ? (
                      <>
                        <p className="yxb-say">
                          <Rich text={m.result} />
                        </p>
                        {feedback(m.id, m.result.replace(/\*\*/g, ""))}
                      </>
                    ) : (
                      <p className="yxb-typing" aria-label="Buddy is working">
                        <i /> <i /> <i />
                      </p>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {!empty && !busy && !draft ? (
          <div className="yxb-suggest" aria-label="Suggestions">
            {chips.map((c) => (
              <button
                key={c.title}
                type="button"
                onClick={() => (c.command.endsWith(" ") ? (setDraft(c.command), inputRef.current?.focus()) : send(c.command))}
              >
                {c.title}
              </button>
            ))}
          </div>
        ) : null}

        <form
          className="yxb-composer"
          onSubmit={(event) => {
            event.preventDefault();
            send(draft);
          }}
        >
          {menuOpen ? (
            <div className="yxb-menu" role="menu">
              <button type="button" role="menuitem" onClick={() => fileRef.current?.click()}>
                <span className="yxb-menu-ico"><Icon name="upload" /></span>
                Upload a file
              </button>
              <button type="button" role="menuitem" onClick={() => send("Scan a receipt")}>
                <span className="yxb-menu-ico is-gold"><Icon name="scan" /></span>
                Scan a receipt
                <i className="yxb-soon-dot" aria-label="Coming soon" />
              </button>
              <p>Quick actions</p>
              {SUGGESTIONS[role].map((s) => (
                <button key={s} type="button" role="menuitem" onClick={() => send(s)}>
                  {s}
                </button>
              ))}
            </div>
          ) : null}
          <input
            ref={fileRef}
            type="file"
            hidden
            accept=".pdf,.csv,.png,.jpg,.jpeg,.xlsx"
            onChange={(event) => {
              const f = event.target.files?.[0];
              if (f) setFile(f.name);
              event.target.value = "";
              setMenuOpen(false);
            }}
          />
          {file ? (
            <div className="yxb-file">
              {file}
              <button type="button" aria-label="Remove file" onClick={() => setFile(null)}>
                ×
              </button>
            </div>
          ) : null}
          <div className="yxb-box">
            <button
              type="button"
              className={`yxb-plus ${menuOpen ? "is-on" : ""}`}
              aria-label="Add a file or quick action"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
            >
              <svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg>
            </button>
            <span className="yxb-divider" aria-hidden="true" />
            <input
              ref={inputRef}
              value={draft}
              placeholder={busy ? "Buddy is working…" : "Ask Buddy anything…"}
              onChange={(event) => setDraft(event.target.value)}
              aria-label="Message Yexoria Buddy"
              autoComplete="off"
            />
            {busy ? (
              <button type="button" className="yxb-send is-stop" aria-label="Stop" onClick={() => abortRef.current?.abort()}>
                <svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="2" /></svg>
              </button>
            ) : canSend || !canListen ? (
              <button type="submit" className="yxb-send" aria-label="Send" disabled={!canSend}>
                <svg viewBox="0 0 24 24"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
              </button>
            ) : (
              <button type="button" className="yxb-mic" aria-label="Talk to Buddy" onClick={startVoice}>
                <svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
              </button>
            )}
          </div>
        </form>

        {voice ? (
          <div className="yxb-voice" role="dialog" aria-label="Voice input">
            <button type="button" className="yxb-pill is-light" onClick={() => closeVoice(false)}>
              <span aria-hidden="true">×</span> Close voice
            </button>
            <div className="yxb-voice-main">
              <div className={`yxb-orb ${listening ? "is-listening" : ""}`} aria-hidden="true">
                <i />
              </div>
              <h3>{heard ? `“${heard}”` : "Speak your question out loud"}</h3>
              <p>
                {listening
                  ? heard
                    ? "Listening…"
                    : `I'm listening. Ask about ${role === "accountant" ? "your clients" : "your money"}.`
                  : heard
                    ? "Got it. Send it to Buddy?"
                    : "I didn't catch that. Try again?"}
              </p>
              {!listening ? (
                <div className="yxb-voice-actions">
                  {heard ? (
                    <button type="button" className="yxb-notify" onClick={sendHeard}>
                      Send
                    </button>
                  ) : null}
                  <button type="button" className="yxb-ghost" onClick={startVoice}>
                    Try again
                  </button>
                </div>
              ) : null}
            </div>
            <button type="button" className="yxb-write" onClick={() => closeVoice(true)}>
              Write instead…
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
            </button>
          </div>
        ) : null}
      </section>

      <button
        type="button"
        className="yxb-launcher"
        aria-label={open ? "Close Yexoria Buddy" : "Open Yexoria Buddy"}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="yxb-launcher-label">
          <b>Hi{firstName ? ` ${firstName}` : ""}!</b> Ask Buddy
        </span>
        <span className={`yxb-launcher-orb ${busy ? "is-busy" : ""}`}>
          <Mark size={34} />
        </span>
      </button>
    </div>
  );
}
