import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_workspace/recent")({
  beforeLoad: () => {
    throw redirect({ to: "/files" });
  },
  component: () => null,
});
