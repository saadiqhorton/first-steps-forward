import { useEffect } from "react";
import { Link, Outlet, createFileRoute } from "@tanstack/react-router";
import { writeLastProject } from "@/lib/fsf/navigation";
import { useFsf, useFsfState } from "@/lib/fsf/store";

export const Route = createFileRoute("/p/$projectId")({
  component: ProjectLayout,
});

function ProjectLayout() {
  const { projectId } = Route.useParams();
  const { selectProject } = useFsf();
  const state = useFsfState((state) => ({
    projects: state.projects,
    activeProjectId: state.activeProjectId,
    hydrated: state.hydrated,
  }));
  const known = state.projects.some((p) => p.id === projectId);

  useEffect(() => {
    if (!state.hydrated || !known) return;
    if (state.activeProjectId !== projectId) selectProject(projectId);
    writeLastProject(projectId);
  }, [state.hydrated, known, projectId, state.activeProjectId, selectProject]);

  if (state.hydrated && !known) {
    return (
      <main className="grid flex-1 place-items-center">
        <div className="text-center">
          <h1 className="text-xl font-medium">Project not found</h1>
          <Link to="/" className="btn-quiet btn-sm mt-3">
            Back home
          </Link>
        </div>
      </main>
    );
  }

  return <Outlet />;
}
