import { Link, createFileRoute } from "@tanstack/react-router";
import { useFsfState } from "@/lib/fsf/store";
import { WorkspaceOverview } from "@/components/fsf/WorkspaceHub";
import { pageTitle } from "@/shared/product-name.mjs";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: pageTitle("Project home") },
      {
        name: "description",
        content:
          "See your preview, active agent sessions, and recent changes for the current project in one calm workspace.",
      },
      { property: "og:title", content: pageTitle("Project home") },
      {
        property: "og:description",
        content: "A free, local-first workspace for building software with AI coding agents.",
      },
    ],
  }),
  component: ProjectHome,
});

function ProjectHome() {
  const state = useFsfState((state) => ({ hydrated: state.hydrated, projects: state.projects }));
  if (!state.hydrated) return <main className="flex-1" />;

  if (!state.projects.length)
    return (
      <main className="flex min-w-0 flex-1 flex-col items-center justify-center px-8 text-center">
        <h1 className="heading-display text-4xl">A quieter place to build</h1>
        <p className="mt-3 max-w-md text-sm leading-relaxed text-muted-foreground">
          Add a local folder to see its Git status, start a real coding-agent CLI, review the
          working-tree diff, and run its development server.
        </p>
        <Link to="/projects/add" className="btn-amber btn-md mt-6 px-5">
          + Add your first project
        </Link>
        <p className="mt-4 font-mono text-2xs text-muted-foreground">
          Everything stays on this machine. No FSF account or hosted relay.
        </p>
      </main>
    );

  return <WorkspaceOverview />;
}
