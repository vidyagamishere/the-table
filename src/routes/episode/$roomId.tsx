import { createFileRoute } from "@tanstack/react-router";
import { EpisodePage } from "@/components/studio/episode-page";

export const Route = createFileRoute("/episode/$roomId")({
  component: EpisodeRoute,
});

function EpisodeRoute() {
  const { roomId } = Route.useParams();
  return <EpisodePage roomId={roomId} />;
}
