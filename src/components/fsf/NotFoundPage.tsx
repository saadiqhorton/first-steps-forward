import { useEffect } from "react";
import { Link } from "@tanstack/react-router";

export function NotFoundPage() {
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
