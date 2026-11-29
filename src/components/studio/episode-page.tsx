import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { getClip } from "@/lib/studio/clips";
import { deleteEpisode, loadEpisode } from "@/lib/studio/storage";
import type { Episode, Line, Mark } from "@/lib/studio/types";
import { Button } from "./bits";

function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function srtStamp(ms: number): string {
  const safe = Math.max(0, ms);
  const h = Math.floor(safe / 3_600_000);
  const m = Math.floor((safe % 3_600_000) / 60_000);
  const s = Math.floor((safe % 60_000) / 1000);
  const milli = safe % 1000;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(milli).padStart(3, "0")}`;
}

function transcriptText(lines: Line[]): string {
  return lines.map((line) => `[${clock(line.at)}] ${line.name}: ${line.text}`).join("\n");
}

function srtText(lines: Line[]): string {
  return lines
    .map((line, index) => {
      const end = lines[index + 1]?.at ?? line.at + 4000;
      return `${index + 1}\n${srtStamp(line.at)} --> ${srtStamp(Math.max(end, line.at + 800))}\n${line.name}: ${line.text}\n`;
    })
    .join("\n");
}

function download(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function EpisodePage({ roomId }: { roomId: string }) {
  const [episode, setEpisode] = useState<Episode | null | undefined>(undefined);
  const [clipUrl, setClipUrl] = useState<string | null>(null);

  useEffect(() => {
    setEpisode(loadEpisode(roomId));
    const clip = getClip(roomId);
    if (!clip) return;
    const url = URL.createObjectURL(clip);
    setClipUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [roomId]);

  if (episode === undefined) {
    return (
      <main className="grid min-h-screen place-items-center">
        <p className="text-muted">Looking up the episode…</p>
      </main>
    );
  }

  if (!episode) {
    return (
      <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center gap-4 px-6">
        <h1 className="font-display text-4xl">No episode on this browser.</h1>
        <Link to="/" className="text-ember">
          Back to The Table
        </Link>
      </main>
    );
  }

  const slug = episode.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "episode";

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col gap-6 px-5 py-8 sm:px-8">
      <header>
        <p className="text-sm text-muted">The Table</p>
        <h1 className="mt-2 font-display text-4xl">{episode.title}</h1>
        <p className="mt-2 text-muted">{episode.topic}</p>
        <p className="mt-3 text-sm text-ember">Includes a synthetic co-host voice and face.</p>
      </header>

      {clipUrl ? (
        <video src={clipUrl} controls className="w-full rounded-card bg-surface" />
      ) : (
        <p className="rounded-card border border-line bg-surface p-4 text-sm text-muted">
          No video file for this sitting. Record inside the room and end it on the same browser to keep the
          WebM. A LiveKit composite file needs storage on your LiveKit project, which this room does not upload.
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          tone="ember"
          onClick={() => download(`${slug}.txt`, new Blob([transcriptText(episode.lines)], { type: "text/plain" }))}
        >
          Transcript
        </Button>
        <Button
          tone="ghost"
          onClick={() => download(`${slug}.srt`, new Blob([srtText(episode.lines)], { type: "application/x-subrip" }))}
        >
          Captions
        </Button>
        {clipUrl ? (
          <Button
            tone="ghost"
            onClick={() => {
              const clip = getClip(roomId);
              if (clip) download(`${slug}.webm`, clip);
            }}
          >
            Video
          </Button>
        ) : null}
        <Link to="/" className="inline-flex min-h-11 items-center px-3 text-sm text-muted">
          New episode
        </Link>
      </div>

      {episode.marks.length > 0 ? (
        <section>
          <h2 className="font-display text-2xl">Moments</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {episode.marks.map((mark: Mark) => (
              <li key={mark.id}>
                <span className="text-muted">{clock(mark.at)} </span>
                {mark.label}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section>
        <h2 className="font-display text-2xl">Transcript</h2>
        <ol className="mt-3 space-y-3">
          {episode.lines.length === 0 ? <li className="text-sm text-muted">Nobody spoke.</li> : null}
          {episode.lines.map((line) => (
            <li key={line.id} className="text-sm">
              <span className={line.role === "cohost" ? "text-ember" : "text-fg"}>{line.name}</span>
              <span className="text-muted"> {clock(line.at)} </span>
              {line.text}
            </li>
          ))}
        </ol>
      </section>

      <Button
        tone="quiet"
        className="self-start"
        onClick={() => {
          deleteEpisode(roomId);
          setEpisode(null);
        }}
      >
        Delete from this browser
      </Button>
    </main>
  );
}
