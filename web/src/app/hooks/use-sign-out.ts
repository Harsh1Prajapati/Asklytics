import { useNavigate } from "react-router";

import { setToken } from "@/lib/auth";
import { CHAT_KEY } from "@/lib/storage";
import { useData } from "../contexts/data-context";
import { useHistory } from "../contexts/history-context";

/** Signs out and removes the file, chat and history from this browser. */
export function useSignOut() {
  const navigate = useNavigate();
  const { setData } = useData();
  const { clearHistory } = useHistory();
  return () => {
    setToken(null);
    setData(null);
    clearHistory();
    localStorage.removeItem(CHAT_KEY);
    localStorage.removeItem("asklytics_company");
    navigate("/login", { replace: true });
  };
}
