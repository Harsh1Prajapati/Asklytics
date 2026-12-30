import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";

import { savedFile } from "@/lib/storage";
import type { UploadedData } from "../types/data";

export type { DataRow, SheetData, UploadedData } from "../types/data";

interface DataContextType {
  data: UploadedData | null;
  setData: (data: UploadedData | null) => void;
  isDataLoaded: boolean;
}

const DataContext = createContext<DataContextType | undefined>(undefined);

export function DataProvider({ children }: { children: ReactNode }) {
  const [data, setState] = useState<UploadedData | null>(null);
  const [restored, setRestored] = useState(false);

  // Bring back the last file after a refresh.
  useEffect(() => {
    void savedFile.read<UploadedData>().then((saved) => {
      if (saved?.sheets) setState((current) => current ?? saved);
      setRestored(true);
    });
  }, []);

  const setData = useCallback((next: UploadedData | null) => {
    setState(next);
    void (next ? savedFile.write(next) : savedFile.clear());
  }, []);

  // One short read from disk: waiting avoids a flash of "no file uploaded".
  if (!restored) return null;

  return (
    <DataContext.Provider value={{ data, setData, isDataLoaded: data !== null }}>
      {children}
    </DataContext.Provider>
  );
}

export function useData() {
  const context = useContext(DataContext);
  if (context === undefined) {
    throw new Error("useData must be used within a DataProvider");
  }
  return context;
}
