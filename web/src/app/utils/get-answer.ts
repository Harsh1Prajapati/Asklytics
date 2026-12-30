import { ask, HttpApiError } from "@/lib/api";
import { getToken, setToken } from "@/lib/auth";
import type { Answer, UploadedData } from "../types/data";
import { answerQuestion } from "./answer-engine";

/**
 * Spreadsheets are answered in the browser. PDFs and images are answered by the server,
 * and by the browser when the server no longer has the file or cannot be reached.
 */
export async function getAnswer(question: string, data: UploadedData | null): Promise<Answer> {
  const token = getToken();
  if (data && !(data.onServer && token)) return answerQuestion(question, data);
  if (!token) throw new Error("Upload a file, try the sample data, or log in first.");

  try {
    const res = await ask(question, token, data?.fileName);
    return {
      message: res.answer_text,
      sql: res.sql,
      table: res.table ?? undefined,
      kpis: res.kpis ?? undefined,
      visualizations: res.visualizations ?? undefined,
      insights: res.insights ?? undefined,
      currency: res.currency,
      limitations: res.limitations ?? undefined,
      suggestions: res.follow_up_suggestions ?? undefined,
    };
  } catch (error) {
    if (error instanceof HttpApiError && error.status === 401) {
      setToken(null);
      if (!data) throw new Error("Your session has ended. Please log in again.");
    }
    if (data) return answerQuestion(question, data);
    throw error;
  }
}
