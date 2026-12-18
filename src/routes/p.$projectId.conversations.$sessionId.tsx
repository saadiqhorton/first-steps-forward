import { useEffect } from "react";
import { Link, createFileRoute, notFound, useNavigate } from "@tanstack/react-router";
import { SessionView } from "@/components/fsf/SessionView";
import { useFsfState } from "@/lib/fsf/store";
import { markViewed } from "@/lib/fsf/viewed";
import { pageTitle } from "@/shared/product-name.mjs";

export const Route = createFileRoute("/p/$projectId/conversations/$sessionId")({
  head: () => ({ meta: [{ title: pageTitle("Work session") }] }),
  component: ProjectSessionPage,
  notFoundComponent: () => (
    <main className="grid flex-1 place-items-center">
      <div className="text-center">
        <h1 className="text-xl font-medium">Session not found</h1>
        <Link to="/" className="btn-quiet btn-sm mt-3">
          Back home
        </Link>
      </div>
    </main>
  ),
});

function ProjectSessionPage() {
  const { projectId, sessionId } = Route.useParams();
  const state = useFsfState((state) => ({ hydrated: state.hydrated, sessions: state.sessions }));
  const navigate = useNavigate();
  const session = state.sessions.find((s) => s.id === sessionId);

  useEffect(() => {
    if (!state.hydrated || !session) return;
    if (session.projectId === projectId) return;
    void navigate({
      to: "/p/$projectId/conversations/$sessionId",
      params: { projectId: session.projectId, sessionId },
      replace: true,
    });
  }, [state.hydrated, session, projectId, sessionId, navigate]);

  const viewedSessionId = session?.id;
  const viewedUpdatedAt = session?.updatedAt;
  useEffect(() => {
    if (viewedSessionId == null || viewedUpdatedAt == null) return;
    markViewed(viewedSessionId, viewedUpdatedAt);
  }, [viewedSessionId, viewedUpdatedAt]);

  if (state.hydrated && !session) throw notFound();
  if (session && session.projectId !== projectId) return <main className="flex-1" />;

  return <SessionView sessionId={sessionId} />;
}
