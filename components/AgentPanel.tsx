"use client";
import { useEffect, useRef, useState } from "react";

type Msg = { from: "me" | "bot"; text: string };

const CHIPS = ["Open lead Sarah Mitchell", "Show hot leads", "Create a case", "Today's sales report", "Forecast"];

/**
 * Nuraxo chat + call agent. English-only: speech recognition and spoken
 * replies are fixed to en-US with English voices. CRM actions execute
 * server-side against PostgreSQL via /api/command.
 */
export default function AgentPanel({ onChanged }: { onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"chat" | "call">("chat");
  const [msgs, setMsgs] = useState<Msg[]>([
    { from: "bot", text: "Hi, I'm Nuraxo. Ask me to open records, create tasks or cases, run reports, or delegate work to an agent." },
  ]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: "smooth" });
  }, [msgs, open]);

  function speak(text: string) {
    try {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "en-US";
      const voices = window.speechSynthesis.getVoices().filter((v) => v.lang.startsWith("en"));
      const preferred = voices.find((v) => v.lang === "en-US") ?? voices[0];
      if (preferred) u.voice = preferred;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(u);
    } catch {
      /* voice is best-effort */
    }
  }

  async function send(text: string, voice = false) {
    const prompt = text.trim();
    if (!prompt || busy) return;
    setMsgs((m) => [...m, { from: "me", text: prompt }]);
    setInput("");
    setBusy(true);
    try {
      // "Open lead <name>" / "open <name>" -> resolve via search, answer with the record.
      const openMatch = prompt.match(/^open\s+(?:lead\s+|account\s+|contact\s+|case\s+)?(.+)$/i);
      let reply: string;
      if (openMatch && !/report|forecast|hot/i.test(prompt)) {
        const res = await fetch(`/api/search?q=${encodeURIComponent(openMatch[1])}`);
        const json = await res.json();
        const hit = json.data?.[0];
        reply = hit ? `Opened ${hit.code ?? ""} ${hit.label} (${hit.type}).` : `I could not find a record matching "${openMatch[1]}".`;
        if (hit) window.dispatchEvent(new CustomEvent("nuraxo:open", { detail: hit }));
      } else {
        // Optional Gemini key lives only in this browser; sent as a header, never stored server-side.
        const geminiKey = localStorage.getItem("nuraxo_gemini_key") ?? localStorage.getItem("nuraxo-gemini-key") ?? "";
        const res = await fetch("/api/command", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(geminiKey ? { "x-gemini-key": geminiKey } : {}) },
          body: JSON.stringify({ prompt: /hot leads/i.test(prompt) ? "Qualify hot leads" : /sales report|forecast/i.test(prompt) ? "Forecast the pipeline" : prompt }),
        });
        const json = await res.json();
        reply = json.result ?? json.error ?? "Done.";
        // Pre-trained model insight line (intent + sentiment models).
        if (json.models?.intent) {
          reply += `\n[Models: intent ${json.models.intent.intent} ${json.models.intent.confidence}% · sentiment ${json.models.sentiment?.label ?? "Neutral"}]`;
        }
        onChanged();
      }
      setMsgs((m) => [...m, { from: "bot", text: reply }]);
      if (voice || tab === "call") speak(reply);
    } catch {
      setMsgs((m) => [...m, { from: "bot", text: "Something went wrong reaching the CRM database. Please try again." }]);
    } finally {
      setBusy(false);
    }
  }

  function listen() {
    const w = window as unknown as { SpeechRecognition?: new () => any; webkitSpeechRecognition?: new () => any };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) {
      setMsgs((m) => [...m, { from: "bot", text: "Voice input is not supported in this browser. Please type your command." }]);
      return;
    }
    const rec = new Ctor();
    rec.lang = "en-US";
    rec.interimResults = false;
    setListening(true);
    rec.onresult = (e: any) => {
      const text = e.results?.[0]?.[0]?.transcript ?? "";
      setListening(false);
      if (text) void send(text, true);
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    rec.start();
  }

  return (
    <>
      <button className="fab" onClick={() => setOpen((o) => !o)} aria-label="Open Nuraxo Agent — chat or call">
        <img className="fabimg" src="/icons/nuraxo-circle-192.png" alt="" width={30} height={30} /> Nuraxo Agent
      </button>
      {open && (
        <div className="agentpanel" role="dialog" aria-label="Nuraxo Agent">
          <div className="chead">
            <img className="oiimg lg" src="/icons/nuraxo-circle-192.png" alt="Nuraxo" width={40} height={40} />
            <h2>Nuraxo Agent</h2>
            <span className="pill">Auto voice (English)</span>
            <span className="spacer" />
            <button className="btn sm" onClick={() => setTab("chat")} disabled={tab === "chat"}>Chat</button>
            <button className="btn sm" onClick={() => setTab("call")} disabled={tab === "call"}>Call</button>
            <button className="btn sm" onClick={() => setOpen(false)} aria-label="Close">✕</button>
          </div>
          <div className="chatlog" ref={logRef}>
            {msgs.map((m, i) => (
              <div key={i} className={`msg ${m.from}`}>{m.text}</div>
            ))}
            {busy && <div className="msg bot">Working…</div>}
          </div>
          <div className="chips">
            {CHIPS.map((c) => (
              <button key={c} className="chip" onClick={() => void send(c)}>{c}</button>
            ))}
          </div>
          <form
            className="chatform"
            onSubmit={(e) => {
              e.preventDefault();
              void send(input);
            }}
          >
            {tab === "call" && (
              <button type="button" className="btn primary" onClick={listen} disabled={listening}>
                {listening ? "Listening…" : "🎙 Talk"}
              </button>
            )}
            <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask Nuraxo anything…" aria-label="Message Nuraxo" />
            <button className="btn primary" type="submit" disabled={busy}>Send</button>
          </form>
        </div>
      )}
    </>
  );
}
