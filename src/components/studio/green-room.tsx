import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import chittiUrl from "@/assets/chitti.jpg";
import { openTable } from "@/lib/studio/api";
import { listEpisodes, rememberHost, saveEpisode } from "@/lib/studio/storage";
import { VOICES, type Episode, type VoiceId } from "@/lib/studio/types";
import { Button, Field, controlClass } from "./bits";

const CHATTY = [
  "Only when someone says the name",
  "When asked directly",
  "Also answers a question left hanging",
  "Steps into a long pause",
  "Steps into a short pause",
];

export function GreenRoom() {
  const navigate = useNavigate();
  const [title, setTitle] = useState("Pilot");
  const [topic, setTopic] = useState("");
  const [hostName, setHostName] = useState("");
  const [cohostName, setCohostName] = useState("Chitti");
  const [chatty, setChatty] = useState(3);
  const [voice, setVoice] = useState<VoiceId>("google:Sulafat");
  const [past, setPast] = useState<Episode[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setPast(listEpisodes());
  }, []);

  async function open(event: FormEvent) {
    event.preventDefault();
    if (!hostName.trim() || !topic.trim()) {
      setError("Add your name and a topic so Chitti knows what the hour is about.");
      return;
    }
    setBusy(true);
    setError("");
    const episode: Episode = {
      id: crypto.randomUUID(),
      title: title.trim() || "Untitled episode",
      topic: topic.trim(),
      hostName: hostName.trim(),
      cohostName: cohostName.trim() || "Chitti",
      chatty,
      voice,
      createdAt: Date.now(),
      lines: [],
      marks: [],
    };
    saveEpisode(episode);
    rememberHost(episode.id);
    try {
      await openTable({
        data: {
          id: episode.id,
          title: episode.title,
          topic: episode.topic,
          hostName: episode.hostName,
          cohostName: episode.cohostName,
          chatty: episode.chatty,
        },
      });
      await navigate({
        to: "/studio/$roomId",
        params: { roomId: episode.id },
        search: { seat: "host" },
      });
    } catch {
      setError("The room didn't open. Try again.");
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-5xl flex-col px-5 py-8 sm:px-8 sm:py-12">
      <header className="flex items-center justify-between gap-4">
        <p className="font-display text-2xl text-fg">The Table</p>
        <p className="text-sm text-muted">One show. No audience.</p>
      </header>

      <div className="mt-10 grid items-start gap-8 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
        <section>
          <img
            src={chittiUrl}
            alt="Chitti, illustrated co-host"
            className="h-36 w-36 rounded-card object-cover"
          />
          <h1 className="mt-6 max-w-xl font-display text-5xl leading-tight text-fg">
            Sit down. Leave the last chair for Chitti.
          </h1>
          <p className="mt-4 max-w-lg text-lg text-muted">
            You and your friends on camera. Chitti listens to the talk, then takes a side. Tap Mic and
            Camera in the room and allow them in the browser. The voice and the room come from the server.
            Nothing here is a real person.
          </p>
        </section>

        <form onSubmit={open} className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5">
          <Field label="Episode title">
            <input className={controlClass} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
          </Field>
          <Field label="Topic" hint="Two or three sentences. Chitti stays inside this unless you wander off.">
            <textarea
              className={`${controlClass} min-h-28 resize-y`}
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              maxLength={800}
              required
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Your name">
              <input className={controlClass} value={hostName} onChange={(e) => setHostName(e.target.value)} maxLength={40} required />
            </Field>
            <Field label="Co-host">
              <input className={controlClass} value={cohostName} onChange={(e) => setCohostName(e.target.value)} maxLength={40} />
            </Field>
          </div>
          <Field label={`How chatty · ${chatty}`} hint={CHATTY[chatty - 1]}>
            <input
              type="range"
              min={1}
              max={5}
              step={1}
              value={chatty}
              onChange={(e) => setChatty(Number(e.target.value))}
              className="accent-ember"
            />
          </Field>
          <Field label="Voice">
            <select
              className={controlClass}
              value={voice}
              onChange={(e) => setVoice(e.target.value as VoiceId)}
            >
              {VOICES.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label} — {item.detail}
                </option>
              ))}
            </select>
          </Field>

          {error ? <p className="text-sm text-ember">{error}</p> : null}
          <Button tone="ember" type="submit" disabled={busy} className="w-full">
            {busy ? "Opening…" : "Open the room"}
          </Button>
        </form>
      </div>

      {past.length > 0 ? (
        <section className="mt-12">
          <h2 className="font-display text-2xl">Earlier episodes</h2>
          <ul className="mt-4 divide-y divide-line border-y border-line">
            {past.map((episode) => (
              <li key={episode.id} className="flex items-center justify-between gap-4 py-3">
                <div>
                  <p className="font-medium">{episode.title}</p>
                  <p className="text-sm text-muted">{episode.topic}</p>
                </div>
                <a className="text-sm text-ember" href={`/episode/${episode.id}`}>
                  Open
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  );
}
