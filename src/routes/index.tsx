import { createFileRoute } from "@tanstack/react-router";
import { GreenRoom } from "@/components/studio/green-room";

export const Route = createFileRoute("/")({
  component: GreenRoom,
});
