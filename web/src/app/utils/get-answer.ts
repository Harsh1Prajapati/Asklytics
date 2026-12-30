import { ask, HttpApiError } from "@/lib/api";
import { getToken, setToken } from "@/lib/auth";
import { answer } from "../engine";
import type { Answer, UploadedData } from "../types/data";

/** Files are answered in the browser. The server only answers when no file is open. */
export async function getAnswer(question: string, data: UploadedData | null): Promise<Answer> {
  if (data) return answer(question, data);
  const token = getToken();
  if (!token) throw new Error("Upload a file, try the sample data, or log in first.");

  try {
    const res = await ask(question, token);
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
      throw new Error("Your session has ended. Please log in again.");
    }
    throw error;
  }
}
