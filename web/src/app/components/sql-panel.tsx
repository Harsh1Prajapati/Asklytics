import { useState } from "react";
import { Check, Copy, Play } from "lucide-react";

import { runSql } from "../engine";
import type { UploadedData } from "../types/data";
import { ResultTable } from "./result-table";

/** The query behind an answer. With a file open it can be changed and run again. */
export function SqlPanel({ sql, data, currency }: { sql: string; data: UploadedData | null; currency?: string | null }) {
  const first = sql.split(";\n\n")[0];
  const [text, setText] = useState(first);
  const [copied, setCopied] = useState(false);
  const [result, setResult] = useState<Array<Record<string, unknown>> | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };
  const run = async () => {
    if (!data) return;
    try {
      setResult(await runSql(text, data));
      setProblem(null);
    } catch (error) {
      setResult(null);
      setProblem(error instanceof Error ? error.message : "The query could not be run.");
    }
  };

  return (
    <details className="min-w-0 overflow-hidden rounded-xl border border-border bg-card">
      <summary className="cursor-pointer px-4 py-3 text-sm font-medium">See the SQL</summary>
      <div className="space-y-3 border-t border-border p-4">
        {data ? (
          <textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            spellCheck={false}
            aria-label="SQL query"
            rows={Math.min(16, text.split("\n").length + 1)}
            className="w-full resize-y rounded-lg border border-input bg-input-background p-3 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-ring"
          />
        ) : (
          <pre className="whitespace-pre-wrap break-words text-sm text-muted-foreground">
            <code>{text}</code>
          </pre>
        )}
        <div className="flex flex-wrap items-center gap-4 text-sm">
          {data && (
            <button type="button" onClick={() => void run()} className="flex items-center gap-2 rounded-lg bg-primary px-3 py-1.5 text-primary-foreground hover:bg-primary/90">
              <Play className="h-4 w-4" />
              Run
            </button>
          )}
          <button type="button" onClick={() => void copy()} className="flex items-center gap-2 text-primary">
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            {copied ? "Copied" : "Copy"}
          </button>
          {data && <span className="text-muted-foreground">Change it and run it. Your file is a SQLite table in this browser.</span>}
        </div>
        {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
        {result && (result.length ? <ResultTable rows={result} currency={currency} /> : <p className="text-sm text-muted-foreground">The query ran and returned no rows.</p>)}
      </div>
    </details>
  );
}
