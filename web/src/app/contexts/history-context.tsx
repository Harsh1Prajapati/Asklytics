import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";

import { HISTORY_KEY, readJson, writeJson } from "@/lib/storage";
import type { Answer } from "../types/data";

export interface HistoryItem {
  id: string;
  /** ISO time. */
  timestamp: string;
  question: string;
  fileName: string | null;
  answer: Answer;
}

interface HistoryContextType {
  /** Newest first. */
  history: HistoryItem[];
  addToHistory: (item: Omit<HistoryItem, "id" | "timestamp">) => void;
  clearHistory: () => void;
}

const LIMIT = 100;
const HistoryContext = createContext<HistoryContextType | undefined>(undefined);

export function HistoryProvider({ children }: { children: ReactNode }) {
  const [history, setHistory] = useState<HistoryItem[]>(() => readJson<HistoryItem[]>(HISTORY_KEY, []));

  useEffect(() => writeJson(HISTORY_KEY, history), [history]);

  const addToHistory = useCallback((item: Omit<HistoryItem, "id" | "timestamp">) => {
    setHistory((prev) =>
      [{ ...item, id: crypto.randomUUID(), timestamp: new Date().toISOString() }, ...prev].slice(0, LIMIT),
    );
  }, []);

  const clearHistory = useCallback(() => setHistory([]), []);

  return (
    <HistoryContext.Provider value={{ history, addToHistory, clearHistory }}>
      {children}
    </HistoryContext.Provider>
  );
}

export function useHistory() {
  const context = useContext(HistoryContext);
  if (context === undefined) {
    throw new Error("useHistory must be used within a HistoryProvider");
  }
  return context;
}
