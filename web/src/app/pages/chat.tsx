import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { ArrowRight, Check, Copy, Download, FileText, Send, Sparkles, Upload, User, X } from "lucide-react";

import { getToken } from "@/lib/auth";
import { CHAT_KEY, readJson, writeJson } from "@/lib/storage";
import { EnhancedChart } from "../components/enhanced-chart";
import { InsightPanel } from "../components/insight-panel";
import { KPICard } from "../components/kpi-card";
import { Navbar } from "../components/navbar";
import { ResultTable } from "../components/result-table";
import { useData } from "../contexts/data-context";
import { useHistory } from "../contexts/history-context";
import type { Answer, UploadedData } from "../types/data";
import { suggestions as suggestFor } from "../utils/answer-engine";
import { downloadCsv } from "../utils/download-csv";
import { getAnswer } from "../utils/get-answer";
import { buildModel } from "../utils/table-model";
import { ACCEPTED_FILES, loadFile, sampleData } from "../utils/upload-file";

interface Message {
  id: string;
  role: "user" | "ai";
  text: string;
  answer?: Answer;
  failed?: boolean;
}

const message = (role: Message["role"], text: string, extra?: Partial<Message>): Message => ({
  id: crypto.randomUUID(),
  role,
  text,
  ...extra,
});

function describe(data: UploadedData): string {
  const rows = data.sheets.reduce((sum, sheet) => sum + sheet.rows.length, 0);
  const columns = data.sheets[0]?.columns.length ?? 0;
  const sheets = data.sheets.length > 1 ? `${data.sheets.length} sheets, ` : "";
  return data.onServer
    ? `${data.fileName} is ready. I found ${rows} figures in it. Ask me anything about them.`
    : `${data.fileName} is ready: ${sheets}${rows} rows and ${columns} columns. Ask me anything about it.`;
}

function startersFor(data: UploadedData | null): string[] {
  if (!data) return getToken() ? ["Show revenue trend", "Which year had the highest revenue?", "Compare revenue and expenses"] : [];
  const model = data.sheets.map(buildModel).find((m) => m.measures.length);
  return model ? suggestFor(model) : [];
}

export function Chat() {
  const { data, setData } = useData();
  const { addToHistory } = useHistory();
  const [messages, setMessages] = useState<Message[]>(() => readJson<Message[]>(CHAT_KEY, []));
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState<"asking" | "uploading" | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const canAsk = Boolean(data) || Boolean(getToken());

  useEffect(() => writeJson(CHAT_KEY, messages.slice(-60)), [messages]);

  useEffect(() => {
    const thread = threadRef.current;
    if (!thread) return;
    // Show the start of a new answer, not its end.
    const last = thread.querySelector<HTMLElement>("[data-last-question]");
    thread.scrollTo({ top: last ? last.offsetTop - 12 : thread.scrollHeight, behavior: "smooth" });
  }, [messages.length, busy]);

  const say = (...added: Message[]) => setMessages((prev) => [...prev, ...added]);

  const send = async (text: string) => {
    const question = text.trim();
    if (!question || !canAsk || busy) return;
    setInput("");
    say(message("user", question));
    setBusy("asking");
    try {
      const answer = await getAnswer(question, data);
      say(message("ai", answer.message, { answer }));
      if (answer.table?.length) addToHistory({ question, fileName: data?.fileName ?? null, answer });
    } catch (error) {
      say(message("ai", error instanceof Error ? error.message : "Something went wrong. Please try again.", { failed: true }));
    } finally {
      setBusy(null);
      inputRef.current?.focus();
    }
  };

  const openFile = (next: UploadedData) => {
    setData(next);
    setMessages([message("ai", describe(next))]);
  };

  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setBusy("uploading");
    try {
      openFile(await loadFile(file));
    } catch (error) {
      say(message("ai", error instanceof Error ? error.message : "The file could not be read.", { failed: true }));
    } finally {
      setBusy(null);
    }
  };

  const copy = async (id: string, sql: string) => {
    await navigator.clipboard.writeText(sql);
    setCopied(id);
    window.setTimeout(() => setCopied(null), 2000);
  };

  const starters = startersFor(data);
  const lastQuestion = [...messages].reverse().find((m) => m.role === "user")?.id;

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-background">
      <Navbar />

      <main className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col px-4 pt-5">
        <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="mb-1">Chat</h1>
            {data ? (
              <p className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
                <FileText className="h-4 w-4 shrink-0" />
                <span className="truncate">{data.fileName}</span>
                <button
                  type="button"
                  onClick={() => {
                    setData(null);
                    setMessages([]);
                  }}
                  className="rounded p-1 hover:bg-muted"
                  aria-label={`Remove ${data.fileName}`}
                >
                  <X className="h-4 w-4" />
                </button>
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">Ask questions about your financial data in plain English</p>
            )}
          </div>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => setMessages([])}
              className="shrink-0 rounded-lg border border-border bg-card px-4 py-2 text-sm hover:bg-muted/50"
            >
              Clear chat
            </button>
          )}
        </div>

        <div ref={threadRef} data-lenis-prevent className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
          <div className="space-y-6 py-2 pr-1" aria-live="polite">
            {messages.length === 0 && (
              <section className="rounded-2xl border border-border bg-card p-8 text-center sm:p-12">
                <Sparkles className="mx-auto mb-4 h-10 w-10 text-primary" />
                <h2 className="mb-2">{data ? `Ask about ${data.fileName}` : "Start with a file"}</h2>
                <p className="mx-auto mb-6 max-w-lg text-muted-foreground">
                  {data
                    ? "Pick a question below or type your own."
                    : getToken()
                      ? "Upload a CSV, Excel, JSON, PDF or image. Without a file, questions use the demo company or your last PDF."
                      : "Upload a CSV, Excel or JSON file, or try the sample data. No account needed."}
                </p>
                {!data && (
                  <button
                    type="button"
                    onClick={() => openFile(sampleData())}
                    className="rounded-lg border border-border px-5 py-2.5 hover:bg-muted/60"
                  >
                    Try sample data
                  </button>
                )}
              </section>
            )}

            {messages.map((m) =>
              m.role === "user" ? (
                <div key={m.id} data-last-question={m.id === lastQuestion ? "" : undefined} className="flex justify-end gap-4">
                  <p className="max-w-2xl break-words rounded-2xl bg-primary px-5 py-3 text-primary-foreground">{m.text}</p>
                  <span className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-muted sm:flex">
                    <User className="h-5 w-5" />
                  </span>
                </div>
              ) : (
                <div key={m.id} className="flex gap-4">
                  <span className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary sm:flex">
                    <Sparkles className="h-5 w-5 text-primary-foreground" />
                  </span>
                  <div className="min-w-0 flex-1 space-y-4">
                    <p
                      className={`break-words rounded-xl border px-5 py-4 ${
                        m.failed ? "border-destructive/40 bg-destructive/5" : "border-border bg-card"
                      }`}
                    >
                      {m.text}
                    </p>
                    {m.answer && (
                      <AnswerDetails
                        answer={m.answer}
                        copied={copied === m.id}
                        onCopy={() => void copy(m.id, m.answer!.sql ?? "")}
                      />
                    )}
                  </div>
                </div>
              ),
            )}

            {busy && (
              <p role="status" className="flex items-center gap-3 text-muted-foreground">
                <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-primary" />
                {busy === "uploading" ? "Reading the file. PDFs and images can take a minute." : "Working on it…"}
              </p>
            )}
          </div>
        </div>
      </main>

      <div className="shrink-0 border-t border-border bg-background pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto w-full max-w-5xl px-4 pt-3">
          {canAsk && !busy && (
            <Suggestions
              items={[...messages].reverse().find((m) => m.answer?.suggestions?.length)?.answer?.suggestions ?? starters}
              onPick={(q) => void send(q)}
            />
          )}
          <form
            className="flex gap-3"
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              void send(input);
            }}
          >
            <label
              className={`flex shrink-0 cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-4 py-3 hover:bg-muted/60 focus-within:ring-2 focus-within:ring-ring ${
                busy ? "pointer-events-none opacity-50" : ""
              }`}
            >
              <input type="file" accept={ACCEPTED_FILES} onChange={(e) => void upload(e)} className="sr-only" disabled={Boolean(busy)} />
              <Upload className="h-5 w-5" />
              <span className="sr-only sm:not-sr-only">Upload</span>
            </label>
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={canAsk ? "Ask a question about your data" : "Upload a file first"}
              aria-label="Question"
              disabled={!canAsk}
              className="min-w-0 flex-1 rounded-lg border border-input bg-input-background px-4 py-3 text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
            />
            <button
              type="submit"
              aria-label="Send"
              disabled={!canAsk || Boolean(busy) || !input.trim()}
              className="shrink-0 rounded-lg bg-primary px-5 py-3 text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Send className="h-5 w-5" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

function Suggestions({ items, onPick }: { items: string[]; onPick: (question: string) => void }) {
  if (!items.length) return null;
  return (
    <div className="mb-3 flex gap-2 overflow-x-auto [scrollbar-width:none]">
      {items.map((item) => (
        <button
          key={item}
          type="button"
          onClick={() => onPick(item)}
          className="flex shrink-0 items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-sm hover:bg-muted"
        >
          <ArrowRight className="h-3 w-3" />
          {item}
        </button>
      ))}
    </div>
  );
}

function AnswerDetails({ answer, copied, onCopy }: { answer: Answer; copied: boolean; onCopy: () => void }) {
  const { table, visualizations, kpis, insights, sql, currency, limitations } = answer;
  const panel = "min-w-0 overflow-hidden rounded-xl border border-border bg-card";
  return (
    <>
      {limitations?.map((text) => (
        <p key={text} className="text-sm text-muted-foreground">
          {text}
        </p>
      ))}
      {kpis && kpis.length > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {kpis.map((kpi) => (
            <KPICard key={kpi.label} kpi={kpi} currency={currency} />
          ))}
        </div>
      )}
      {visualizations?.map((viz, index) => (
        <div key={index} className={`${panel} p-4 sm:p-6`}>
          <EnhancedChart visualization={viz} currency={currency} />
        </div>
      ))}
      {insights && insights.length > 0 && <InsightPanel insights={insights} />}
      {table && table.length > 0 && (
        <div className={panel}>
          <div className="flex items-center justify-between border-b border-border px-4 py-2">
            <span className="text-sm font-medium">Results</span>
            <button
              type="button"
              onClick={() => downloadCsv("asklytics-answer.csv", table)}
              className="flex items-center gap-2 rounded px-2 py-1 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <Download className="h-4 w-4" />
              CSV
            </button>
          </div>
          <ResultTable rows={table} currency={currency} />
        </div>
      )}
      {sql && (
        <details className={panel}>
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium">SQL query</summary>
          <div className="border-t border-border p-4">
            <pre className="mb-3 whitespace-pre-wrap break-words text-sm text-muted-foreground">
              <code>{sql}</code>
            </pre>
            <button type="button" onClick={onCopy} className="flex items-center gap-2 text-sm text-primary">
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </details>
      )}
    </>
  );
}
