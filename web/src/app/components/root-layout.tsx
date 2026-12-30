import { useEffect, useState } from "react";
import { Outlet } from "react-router";

import { SERVER_STARTING_EVENT, wakeServer } from "@/lib/api";
import { SmoothScrollProvider } from "../hooks/use-smooth-scroll";

export function RootLayout() {
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    const update = (event: Event) => setStarting((event as CustomEvent<boolean>).detail);
    window.addEventListener(SERVER_STARTING_EVENT, update);
    // Start the server while the visitor is still reading the first page.
    wakeServer(true).catch(() => undefined);
    return () => window.removeEventListener(SERVER_STARTING_EVENT, update);
  }, []);

  return (
    <SmoothScrollProvider>
      <Outlet />
      {starting && (
        <p
          role="status"
          className="pointer-events-none fixed bottom-24 left-1/2 z-50 w-max max-w-[90vw] -translate-x-1/2 rounded-full border border-border bg-card px-4 py-2 text-center text-sm text-card-foreground shadow-lg"
        >
          Server is starting. This can take up to a minute.
        </p>
      )}
    </SmoothScrollProvider>
  );
}
