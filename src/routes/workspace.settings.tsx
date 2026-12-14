import { createFileRoute } from "@tanstack/react-router";
import { WorkspaceSettings } from "@/components/fsf/WorkspaceHub";
export const Route = createFileRoute("/workspace/settings")({ component: WorkspaceSettings });
