import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_workspace/favorites")({
  beforeLoad: () => {
    throw redirect({ to: "/home" });
  },
});
