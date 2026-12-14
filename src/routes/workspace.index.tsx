import { createFileRoute } from "@tanstack/react-router";
import { WorkspaceOverview } from "@/components/fsf/WorkspaceHub";

export const Route = createFileRoute("/workspace/")({ component: WorkspaceOverview });
