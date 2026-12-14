import { createFileRoute } from "@tanstack/react-router";
import { SkillsWorkspace } from "@/components/ade/skills/SkillsWorkspace";
import { pageTitle } from "@/shared/product-name.mjs";

export const Route = createFileRoute("/p/$projectId/skills")({
  head: () => ({ meta: [{ title: pageTitle("Skills") }] }),
  component: SkillsPage,
});

function SkillsPage() {
  const { projectId } = Route.useParams();
  return <SkillsWorkspace projectId={projectId} />;
}
