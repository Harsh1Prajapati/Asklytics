import { createBrowserRouter } from "react-router";
import { createElement } from "react";
import { RootLayout } from "./components/root-layout";
import { Landing } from "./pages/landing";
import { RouteError } from "./pages/route-error";

const basename =
  import.meta.env.BASE_URL.replace(/\/$/, "") || undefined;

export const router = createBrowserRouter(
  [
    {
      Component: RootLayout,
      errorElement: createElement(RouteError),
      HydrateFallback: () => null,
      children: [
        { path: "/", Component: Landing },
        { path: "/register", lazy: async () => ({ Component: (await import("./pages/register")).Register }) },
        { path: "/login", lazy: async () => ({ Component: (await import("./pages/login")).Login }) },
        { path: "/welcome", lazy: async () => ({ Component: (await import("./pages/welcome")).Welcome }) },
        { path: "/dashboard", lazy: async () => ({ Component: (await import("./pages/dashboard")).Dashboard }) },
        { path: "/chat", lazy: async () => ({ Component: (await import("./pages/chat")).Chat }) },
        { path: "/history", lazy: async () => ({ Component: (await import("./pages/history")).History }) },
        { path: "/analytics", lazy: async () => ({ Component: (await import("./pages/analytics")).Analytics }) },
        { path: "/settings", lazy: async () => ({ Component: (await import("./pages/settings")).Settings }) },
        { path: "*", Component: RouteError },
      ],
    },
  ],
  basename ? { basename } : undefined,
);
