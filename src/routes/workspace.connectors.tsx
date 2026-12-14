import { createFileRoute } from "@tanstack/react-router";
import { ConnectorsWorkspace } from "@/components/fsf/connectors/ConnectorsWorkspace";
import { pageTitle } from "@/shared/product-name.mjs";

export const Route = createFileRoute("/workspace/connectors")({
  component: ConnectorsWorkspace,
  head: () => ({ meta: [{ title: pageTitle("Connectors") }] }),
});
