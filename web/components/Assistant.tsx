"use client";
import { useEffect, useRef, useState } from "react";
import { localTimeZone } from "@/lib/time";

interface Turn {
  role: "user" | "assistant";
  content: string;
}

const SUGGESTIONS = [
  "Am I busy right now?",
  "Am I free tomorrow at 3pm?",
  "What's on my calendar this weekend?",
  "Add lunch with Sam Friday at noon to my primary calendar",
];

export default function Assistant({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => end.current?.scrollIntoView({ behavior: "smooth" }), [turns, busy]);

  const send = async (text: string) => {
    const q = text.trim();
    if (!q || busy) return;
    const next = [...turns, { role: "user" as const, content: q }];
    setTurns(next);
    setInput("");
    setBusy(true);
    try {
      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ timeZone: localTimeZone(), messages: next.slice(-20) }),
      });
      const j = await res.json();
      setTurns([...next, { role: "assistant", content: res.ok ? j.reply : `⚠ ${j.error ?? "Request failed"}` }]);
      if (j.changed) onChanged();
    } catch {
      setTurns([...next, { role: "assistant", content: "⚠ Network error" }]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="absolute inset-0 z-40 flex flex-col border-l border-line bg-panel md:static md:w-96">
      <div className="flex items-center justify-between border-b border-line px-4 py-2">
        <h2 className="font-semibold">✦ Assistant</h2>
        <button onClick={onClose} className="rounded-lg px-2 py-1 hover:bg-line" aria-label="Close">✕</button>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {turns.length === 0 && (
          <div className="space-y-2">
            <p className="text-sm text-muted">Ask whether you&apos;re free, or tell me what to add and to which calendar.</p>
            {SUGGESTIONS.map((s) => (
              <button key={s} onClick={() => send(s)} className="block w-full rounded-xl border border-line px-3 py-2 text-left text-sm hover:bg-line">
                {s}
              </button>
            ))}
          </div>
        )}
        {turns.map((t, i) => (
          <div key={i} className={`flex ${t.role === "user" ? "justify-end" : ""}`}>
            <div
              className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm ${t.role === "user" ? "bg-accent text-white" : "bg-line/60"}`}
            >
              {t.content}
            </div>
          </div>
        ))}
        {busy && <div className="text-sm text-muted">Thinking…</div>}
        <div ref={end} />
      </div>
      <form
        className="flex gap-2 border-t border-line p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
      >
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Am I free Thursday afternoon?" disabled={busy} />
        <button disabled={busy || !input.trim()} className="rounded-lg bg-accent px-4 text-sm font-medium text-white disabled:opacity-50">Send</button>
      </form>
    </aside>
  );
}
