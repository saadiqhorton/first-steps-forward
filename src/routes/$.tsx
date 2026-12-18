import { createFileRoute } from "@tanstack/react-router";
import { NotFoundPage } from "@/components/ade/NotFoundPage";

export const Route = createFileRoute("/$")({
  ssr: false,
  component: NotFoundPage,
});
