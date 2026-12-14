import { createFileRoute } from "@tanstack/react-router";
import { WorkspaceProjects } from "@/components/fsf/WorkspaceHub";
export const Route = createFileRoute("/workspace/projects")({ component: WorkspaceProjects });
