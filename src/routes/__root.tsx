import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  type ErrorComponentProps,
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { FsfHosts } from "@/components/fsf/FsfHosts";
import { Shell } from "@/components/fsf/Shell";
import { FsfProvider } from "@/lib/fsf/store";
import { PRODUCT_NAME } from "@/shared/product-name.mjs";
import { shellInitScript, themeInitScript } from "@/lib/theme";

function NotFoundComponent() {
  useEffect(() => {
    document.documentElement.setAttribute("data-shell-boot", "full");
    return () => {
      document.documentElement.removeAttribute("data-shell-boot");
    };
  }, []);
  return (
    <div className="fixed inset-0 z-[var(--z-veil)] flex items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="heading-display text-5xl tabular-nums text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-medium text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          This path is not a project, session, or workspace page.
        </p>
        <div className="mt-6">
          <Link to="/" className="btn-amber btn-md px-4">
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  return (
    <div className="flex items-center justify-center bg-background px-4 py-16">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-medium text-foreground">This page didn't load</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong in this local workspace. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="btn-amber btn-md px-4"
          >
            Try again
          </button>
          <a href="/" className="btn-quiet btn-md px-4 font-medium">
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "robots", content: "noindex" },
      { name: "author", content: PRODUCT_NAME },
      { name: "application-name", content: PRODUCT_NAME },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: "/favicon.ico", sizes: "48x48" },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  // Even as a SPA the build prerenders this shell and React hydrates it, and
  // themeInitScript sets data-theme on <html> before that happens.
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
        <script dangerouslySetInnerHTML={{ __html: shellInitScript }} />
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  return (
    <QueryClientProvider client={queryClient}>
      <FsfProvider>
        <FsfHosts>
          <Shell>
            {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
            <Outlet />
          </Shell>
        </FsfHosts>
      </FsfProvider>
    </QueryClientProvider>
  );
}
