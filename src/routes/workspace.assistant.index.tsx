import { createFileRoute } from "@tanstack/react-router";
import { WorkspaceChat } from "@/components/fsf/WorkspaceChat";

export const Route = createFileRoute("/workspace/assistant/")({
  component: () => <WorkspaceChat />,
});
