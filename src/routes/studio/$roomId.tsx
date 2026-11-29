import { createFileRoute } from "@tanstack/react-router";
import { Room } from "@/components/studio/room";

type SeatSearch = { seat: "host" | "guest" };

export const Route = createFileRoute("/studio/$roomId")({
  validateSearch: (search: Record<string, unknown>): SeatSearch => ({
    seat: search.seat === "host" ? "host" : "guest",
  }),
  component: StudioRoute,
});

function StudioRoute() {
  const { roomId } = Route.useParams();
  const { seat } = Route.useSearch();
  return <Room roomId={roomId} initialSeat={seat} />;
}
