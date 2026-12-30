import { useEffect } from "react";
import { format } from "date-fns";
import { X } from "lucide-react";
import type { HistoryItem } from "../contexts/history-context";
import { EnhancedChart } from "./enhanced-chart";
import { ResultTable } from "./result-table";

export function HistoryDetailModal({ item, onClose }: { item: HistoryItem; onClose: () => void }) {
  const { answer } = item;

  useEffect(() => {
    const close = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={item.question}
        data-lenis-prevent
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl bg-background shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4 border-b border-border p-6">
          <div className="min-w-0">
            <h2 className="mb-1 break-words text-xl">{item.question}</h2>
            <p className="text-sm text-muted-foreground">
              {format(new Date(item.timestamp), "d MMMM yyyy, h:mm a")}
              {item.fileName ? ` · ${item.fileName}` : ""}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-2 hover:bg-muted">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="space-y-6 overflow-y-auto p-6">
          <p>{answer.message}</p>
          {answer.visualizations?.map((viz, index) => (
            <EnhancedChart key={index} visualization={viz} currency={answer.currency} />
          ))}
          {answer.table && (
            <div className="overflow-hidden rounded-lg border border-border">
              <ResultTable rows={answer.table} currency={answer.currency} />
            </div>
          )}
          {answer.sql && (
            <pre className="whitespace-pre-wrap break-words rounded-lg bg-muted/50 p-4 text-sm">
              <code>{answer.sql}</code>
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}
