import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { Room as LiveRoom } from "livekit-client";
import chittiUrl from "@/assets/chitti.jpg";
import { cohostReply, cohostSpeak, joinTable, openTable, transcribeTurn } from "@/lib/studio/api";
import { saveClip } from "@/lib/studio/clips";
import { decideSpeech, silenceDelayMs } from "@/lib/studio/policy";
import { isHostRoom, loadEpisode, saveEpisode } from "@/lib/studio/storage";
import type { Episode, Line } from "@/lib/studio/types";
import { Button, controlClass } from "./bits";

type Phase = "boot" | "name" | "blocked" | "missing" | "live";
type RemoteTile = { id: string; name: string; track: MediaStreamTrack };

type Wire =
  | { t: "line"; id: string; name: string; text: string; at: number }
  | { t: "cohost"; id: string; name: string; text: string; at: number };

function mediaError(err: unknown, device: string): string {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return `The ${device} is blocked here. Open this app in its own browser tab, not inside the chat, and allow the ${device}.`;
  }
  if (name === "NotFoundError") return `No ${device} was found on this device.`;
  return `Couldn't start the ${device}. Open the app in its own browser tab and tap again.`;
}

function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function Clock({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, []);
  return <p className="font-display text-3xl tabular-nums">{clock(now - startedAt)}</p>;
}

function newId(): string {
  return crypto.randomUUID();
}

export function Room({ roomId, initialSeat }: { roomId: string; initialSeat: "host" | "guest" }) {
  const navigate = useNavigate();
  const host = initialSeat === "host" || isHostRoom(roomId);
  const [phase, setPhase] = useState<Phase>("boot");
  const [episode, setEpisode] = useState<Episode | null>(null);
  const [guestName, setGuestName] = useState("");
  const [myName, setMyName] = useState("");
  const [status, setStatus] = useState("");
  const [draft, setDraft] = useState("");
  const [interim, setInterim] = useState("");
  const [micOn, setMicOn] = useState(false);
  const [camOn, setCamOn] = useState(false);
  const [held, setHeld] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [recording, setRecording] = useState(false);
  const [connected, setConnected] = useState(false);
  const [localTrack, setLocalTrack] = useState<MediaStreamTrack | null>(null);
  const [remotes, setRemotes] = useState<RemoteTile[]>([]);

  const episodeRef = useRef<Episode | null>(null);
  const hostRef = useRef(host);
  const heldRef = useRef(false);
  const speakingRef = useRef(false);
  const pendingRef = useRef(false);
  const lastSpokeRef = useRef<number | null>(null);
  const liveRef = useRef<LiveRoom | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chittiImageRef = useRef<HTMLImageElement | null>(null);
  const chittiVideoRef = useRef<HTMLVideoElement | null>(null);
  const graphRef = useRef<{
    ctx: AudioContext;
    mixDest: MediaStreamAudioDestinationNode;
  } | null>(null);
  const micNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const drawRef = useRef(0);
  const recordingRef = useRef(false);
  const wantMicRef = useRef(false);
  const hearRecRef = useRef<MediaRecorder | null>(null);
  const stopTalkRef = useRef<(() => void) | null>(null);
  const talkGenRef = useRef(0);
  const hearFrameRef = useRef(0);
  const hearCtxRef = useRef<AudioContext | null>(null);
  const hearGenRef = useRef(0);
  const hearBusyRef = useRef(false);
  const nameRef = useRef("");

  hostRef.current = host;
  heldRef.current = held;
  nameRef.current = myName;
  episodeRef.current = episode;

  function commit(next: Episode) {
    episodeRef.current = next;
    setEpisode(next);
    if (hostRef.current) saveEpisode(next);
  }

  async function ensureGraph() {
    if (graphRef.current) {
      await graphRef.current.ctx.resume();
      return graphRef.current;
    }
    const el = audioRef.current;
    if (!el) throw new Error("Audio isn't ready");
    const ctx = new AudioContext();
    const source = ctx.createMediaElementSource(el);
    const mixDest = ctx.createMediaStreamDestination();
    source.connect(ctx.destination);
    source.connect(mixDest);
    graphRef.current = { ctx, mixDest };
    return graphRef.current;
  }

  function attachMic(track: MediaStreamTrack) {
    const graph = graphRef.current;
    if (!graph) return;
    micNodeRef.current?.disconnect();
    const node = graph.ctx.createMediaStreamSource(new MediaStream([track]));
    node.connect(graph.mixDest);
    micNodeRef.current = node;
  }

  async function play(mime: string, audioBase64: string) {
    const graph = await ensureGraph();
    const bytes = Uint8Array.from(atob(audioBase64), (char) => char.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
    const el = audioRef.current;
    if (!el) return;
    speakingRef.current = true;
    setSpeaking(true);
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        stopTalkRef.current = null;
        URL.revokeObjectURL(url);
        resolve();
      };
      stopTalkRef.current = () => {
        el.pause();
        done();
      };
      el.onended = done;
      el.onerror = done;
      el.src = url;
      void graph.ctx.resume().then(() => el.play().catch(done));
    });
  }

  async function broadcast(payload: Wire) {
    const room = liveRef.current;
    if (!room) return;
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    await room.localParticipant.publishData(bytes, { reliable: true });
  }

  function cutChitti() {
    talkGenRef.current += 1;
    pendingRef.current = false;
    speakingRef.current = false;
    setSpeaking(false);
    stopTalkRef.current?.();
    chittiVideoRef.current?.pause();
  }

  function setChittiOff(off: boolean) {
    heldRef.current = off;
    setHeld(off);
    if (!off) {
      setStatus(`${episodeRef.current?.cohostName ?? "Chitti"} can come back in.`);
      return;
    }
    cutChitti();
    setStatus(`${episodeRef.current?.cohostName ?? "Chitti"} is off. Mic and camera stay on.`);
  }

  async function askRook(snapshot: Episode) {
    if (!hostRef.current || pendingRef.current || heldRef.current) return;
    const generation = talkGenRef.current;
    pendingRef.current = true;
    speakingRef.current = true;
    setSpeaking(true);
    setStatus(`${snapshot.cohostName} is coming in…`);
    const stopped = () => talkGenRef.current !== generation || heldRef.current;
    try {
      const reply = await cohostReply({
        data: {
          id: snapshot.id,
          cohostName: snapshot.cohostName,
          topic: snapshot.topic,
          voice: snapshot.voice,
          lines: snapshot.lines.map((line) => ({ name: line.name, text: line.text, role: line.role })),
        },
      });
      if (stopped()) return;
      if (!reply.ok) {
        setStatus(reply.error);
        return;
      }
      const base = episodeRef.current ?? snapshot;
      const at = Date.now() - base.createdAt;
      const line: Line = { id: newId(), name: base.cohostName, text: reply.text, at, role: "cohost" };
      commit({ ...base, lines: [...base.lines, line] });
      lastSpokeRef.current = Date.now();
      void broadcast({ t: "cohost", id: line.id, name: base.cohostName, text: reply.text, at });
      const parts = reply.text
        .split(/(?<=[.!?])\s+/)
        .map((part) => part.trim())
        .filter(Boolean);
      const chunks = parts.length > 0 ? parts : [reply.text];
      const rest = reply.lead ? chunks.slice(1) : chunks;
      const upcoming = rest.map((chunk) => cohostSpeak({ data: { text: chunk, voice: snapshot.voice } }));
      if (reply.lead && !stopped()) {
        if (reply.lead.note) setStatus(reply.lead.note);
        await play(reply.lead.mime, reply.lead.audioBase64);
      }
      for (const pending of upcoming) {
        if (stopped()) return;
        const voice = await pending;
        if (stopped()) return;
        if (!voice.ok) {
          setStatus(voice.error);
          break;
        }
        if (voice.note) setStatus(voice.note);
        await play(voice.mime, voice.audioBase64);
      }
    } catch {
      if (!stopped()) setStatus("Chitti dropped out for a second.");
    } finally {
      if (talkGenRef.current === generation) {
        speakingRef.current = false;
        setSpeaking(false);
        pendingRef.current = false;
      }
    }
  }

  function pushHuman(name: string, text: string) {
    const ep = episodeRef.current;
    const said = text.trim();
    if (!ep || !said) return;
    const at = Date.now() - ep.createdAt;
    const line: Line = { id: newId(), name, text: said, at, role: "human" };
    const next = { ...ep, lines: [...ep.lines, line] };
    commit(next);
    void broadcast({ t: "line", id: line.id, name, text: said, at });
    if (!hostRef.current) return;
    consider(next, line.id);
  }

  function consider(next: Episode, lineId: string) {
    const line = next.lines.find((item) => item.id === lineId);
    if (!line) return;
    const decision = decideSpeech({
      text: line.text,
      cohostName: next.cohostName,
      chatty: next.chatty,
      jumpIn: false,
      held: heldRef.current,
      msSinceCohostSpoke: lastSpokeRef.current ? Date.now() - lastSpokeRef.current : null,
    });
    if (!decision.speak) return;
    if (decision.reason === "hanging-question") {
      window.setTimeout(() => {
        const latest = episodeRef.current;
        if (latest?.lines.at(-1)?.id === lineId) void askRook(latest);
      }, 3000);
      return;
    }
    void askRook(next);
  }

  function stopHearing() {
    hearGenRef.current += 1;
    window.cancelAnimationFrame(hearFrameRef.current);
    const rec = hearRecRef.current;
    if (rec && rec.state !== "inactive") rec.stop();
    hearRecRef.current = null;
    void hearCtxRef.current?.close();
    hearCtxRef.current = null;
  }

  async function sendClip(blob: Blob) {
    if (hearBusyRef.current || speakingRef.current || blob.size < 1500) return;
    hearBusyRef.current = true;
    try {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      const heard = await transcribeTurn({
        data: { audioBase64: btoa(binary), mime: blob.type || "audio/webm" },
      });
      if (!wantMicRef.current || speakingRef.current) return;
      if (!heard.ok) {
        setStatus(heard.error);
        return;
      }
      if (heard.text) pushHuman(nameRef.current || "Someone", heard.text);
    } catch {
      setStatus("The mic caught that, but it didn't get through. Try again.");
    } finally {
      hearBusyRef.current = false;
    }
  }

  function startHearing(stream: MediaStream) {
    stopHearing();
    const generation = hearGenRef.current;
    const audio = stream.getAudioTracks()[0];
    if (!audio) return;
    const ctx = new AudioContext();
    hearCtxRef.current = ctx;
    const source = ctx.createMediaStreamSource(new MediaStream([audio]));
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const data = new Uint8Array(analyser.fftSize);
    const mime =
      ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((type) =>
        MediaRecorder.isTypeSupported(type),
      ) ?? "";
    let utterance: MediaRecorder | null = null;
    const chunks: Blob[] = [];
    let voiced = false;
    let silence = 0;
    let last = performance.now();

    const frame = () => {
      if (hearGenRef.current !== generation || !wantMicRef.current) return;
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i += 1) {
        const v = ((data[i] ?? 128) - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / data.length);
      const now = performance.now();
      const dt = now - last;
      last = now;
      if (rms > 0.03 && !speakingRef.current) {
        silence = 0;
        if (!voiced) {
          voiced = true;
          chunks.length = 0;
          try {
            utterance = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
          } catch {
            voiced = false;
            setInterim("");
            return;
          }
          hearRecRef.current = utterance;
          utterance.ondataavailable = (event) => {
            if (event.data.size) chunks.push(event.data);
          };
          utterance.onstop = () => {
            const blob = new Blob(chunks.splice(0), { type: mime });
            void sendClip(blob);
          };
          utterance.start();
          setInterim("Listening…");
        }
      } else if (voiced) {
        silence += dt;
        if (silence > 280) {
          voiced = false;
          setInterim("");
          if (utterance && utterance.state !== "inactive") utterance.stop();
          utterance = null;
        }
      }
      hearFrameRef.current = requestAnimationFrame(frame);
    };
    void ctx.resume().then(frame);
  }

  async function publishDevices(stream: MediaStream) {
    const room = liveRef.current;
    if (!room) return;
    const { Track } = await import("livekit-client");
    const pubs = [...room.localParticipant.trackPublications.values()];
    for (const pub of pubs) {
      if ((pub.source === Track.Source.Microphone || pub.source === Track.Source.Camera) && pub.track) {
        await room.localParticipant.unpublishTrack(pub.track, false);
      }
    }
    const audio = stream.getAudioTracks()[0];
    const video = stream.getVideoTracks()[0];
    if (audio) await room.localParticipant.publishTrack(audio, { source: Track.Source.Microphone });
    if (video) await room.localParticipant.publishTrack(video, { source: Track.Source.Camera });
  }

  async function captureDevices(audio: boolean, video: boolean): Promise<MediaStream> {
    const attempts: MediaStreamConstraints[] = [
      {
        audio: audio ? { echoCancellation: true, noiseSuppression: true } : false,
        video: video ? { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } } : false,
      },
      { audio, video },
    ];
    let last: unknown;
    for (const constraints of attempts) {
      try {
        return await navigator.mediaDevices.getUserMedia(constraints);
      } catch (err) {
        last = err;
        const name = err instanceof DOMException ? err.name : "";
        if (name === "NotAllowedError" || name === "SecurityError" || name === "NotFoundError") throw err;
      }
    }
    throw last instanceof Error ? last : new Error("Couldn't open the camera or mic.");
  }

  async function openDevices(audio: boolean, video: boolean) {
    if (!audio && !video) {
      stopHearing();
      localStreamRef.current?.getTracks().forEach((track) => track.stop());
      localStreamRef.current = null;
      setLocalTrack(null);
      const room = liveRef.current;
      if (room) {
        const { Track } = await import("livekit-client");
        const pubs = [...room.localParticipant.trackPublications.values()];
        for (const pub of pubs) {
          if ((pub.source === Track.Source.Microphone || pub.source === Track.Source.Camera) && pub.track) {
            await room.localParticipant.unpublishTrack(pub.track, true);
          }
        }
      }
      return;
    }
    const stream = await captureDevices(audio, video);
    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    localStreamRef.current = stream;
    setLocalTrack(stream.getVideoTracks()[0] ?? null);
    const mic = stream.getAudioTracks()[0];
    if (mic) {
      try {
        await ensureGraph();
        attachMic(mic);
      } catch {
        /* The recording mix can wait. The mic itself is already open. */
      }
      startHearing(stream);
    } else {
      stopHearing();
    }
    try {
      await publishDevices(stream);
    } catch {
      setStatus("Camera and mic are on here. The room didn't take the tracks.");
    }
    void liveRef.current?.startAudio();
  }

  async function connectLive(url: string, token: string) {
    const { Room: LiveKitRoom, RoomEvent } = await import("livekit-client");
    const room = new LiveKitRoom({ adaptiveStream: true, dynacast: true });
    liveRef.current = room;
    room.on(RoomEvent.TrackSubscribed, (track, _pub, participant) => {
      if (track.kind === "audio") {
        const el = track.attach();
        el.autoplay = true;
        el.dataset.livekitAudio = participant.identity;
        document.body.appendChild(el);
        void room.startAudio();
        return;
      }
      if (track.kind !== "video") return;
      setRemotes((prev) => [
        ...prev.filter((tile) => tile.id !== participant.identity),
        { id: participant.identity, name: participant.name || "Guest", track: track.mediaStreamTrack },
      ]);
    });
    room.on(RoomEvent.TrackUnsubscribed, (track, _pub, participant) => {
      track.detach().forEach((el) => el.remove());
      setRemotes((prev) => prev.filter((tile) => tile.id !== participant.identity));
    });
    room.on(RoomEvent.ParticipantDisconnected, (participant) => {
      setRemotes((prev) => prev.filter((tile) => tile.id !== participant.identity));
    });
    room.on(RoomEvent.DataReceived, (payload, participant) => {
      if (!participant || participant.identity === room.localParticipant.identity) return;
      try {
        const msg = JSON.parse(new TextDecoder().decode(payload)) as Wire;
        const ep = episodeRef.current;
        if (!ep || ep.lines.some((line) => line.id === msg.id)) return;
        const line: Line = {
          id: msg.id,
          name: msg.name,
          text: msg.text,
          at: Date.now() - ep.createdAt,
          role: msg.t === "cohost" ? "cohost" : "human",
        };
        const next = { ...ep, lines: [...ep.lines, line] };
        commit(next);
        if (hostRef.current && msg.t === "line") consider(next, line.id);
      } catch {
        /* ignore malformed packets */
      }
    });
    try {
      await room.connect(url, token);
      setConnected(true);
      setStatus("Tap Mic, then Camera. Allow both when the browser asks.");
    } catch {
      liveRef.current = null;
      room.disconnect();
      setConnected(false);
      setStatus("The LiveKit room didn't connect. Mic and camera still work on this page.");
    }
  }

  useEffect(() => {
    const image = new Image();
    image.src = chittiUrl;
    image.onload = () => {
      chittiImageRef.current = image;
    };
  }, []);

  useEffect(() => {
    if (!host) {
      setPhase("name");
      return;
    }
    const saved = loadEpisode(roomId);
    if (!saved) {
      setPhase("missing");
      return;
    }
    setEpisode(saved);
    setMyName(saved.hostName);
    let cancel = false;
    void (async () => {
      try {
        await openTable({
          data: {
            id: saved.id,
            title: saved.title,
            topic: saved.topic,
            hostName: saved.hostName,
            cohostName: saved.cohostName,
            chatty: saved.chatty,
          },
        });
        const joined = await joinTable({ data: { id: saved.id, name: saved.hostName } });
        if (cancel) return;
        setPhase("live");
        if (joined.ok && joined.livekit) {
          await connectLive(joined.url, joined.token);
        } else {
          setStatus("Tap Mic, then Camera, and allow them when the browser asks.");
        }
      } catch {
        if (!cancel) {
          setPhase("live");
          setStatus("The room opened on this browser only.");
        }
      }
    })();
    return () => {
      cancel = true;
    };
    // connectLive is stable enough for the mount of this room id
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [host, roomId]);

  useEffect(() => {
    if (phase !== "live" || !host) return;
    const timer = window.setInterval(() => {
      const ep = episodeRef.current;
      if (!ep || heldRef.current || speakingRef.current || pendingRef.current) return;
      const delay = silenceDelayMs(ep.chatty);
      if (!delay || ep.lines.length === 0) return;
      const last = ep.lines[ep.lines.length - 1];
      if (!last) return;
      const quietFor = Date.now() - (ep.createdAt + last.at);
      const since = lastSpokeRef.current ? Date.now() - lastSpokeRef.current : null;
      if (since !== null && since < 25_000) return;
      if (quietFor >= delay) void askRook(ep);
    }, 1000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, host]);

  function hangUp() {
    wantMicRef.current = false;
    speakingRef.current = false;
    pendingRef.current = false;
    recordingRef.current = false;
    talkGenRef.current += 1;
    stopTalkRef.current?.();
    stopHearing();
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        /* already stopped */
      }
    }
    recorderRef.current = null;
    window.cancelAnimationFrame(drawRef.current);
    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    localStreamRef.current = null;
    try {
      micNodeRef.current?.disconnect();
    } catch {
      /* already disconnected */
    }
    micNodeRef.current = null;
    const graph = graphRef.current;
    graphRef.current = null;
    void graph?.ctx.close();
    const el = audioRef.current;
    if (el) {
      el.pause();
      el.removeAttribute("src");
    }
    document.querySelectorAll("[data-livekit-audio]").forEach((node) => node.remove());
    const room = liveRef.current;
    liveRef.current = null;
    if (room) {
      for (const pub of room.localParticipant.trackPublications.values()) {
        pub.track?.stop();
      }
      void room.disconnect(true);
    }
    setMicOn(false);
    setCamOn(false);
    setLocalTrack(null);
    setConnected(false);
    setSpeaking(false);
    setRecording(false);
    setInterim("");
  }

  const hangUpRef = useRef(hangUp);
  hangUpRef.current = hangUp;

  useEffect(() => {
    const end = () => hangUpRef.current();
    window.addEventListener("pagehide", end);
    window.addEventListener("beforeunload", end);
    return () => {
      window.removeEventListener("pagehide", end);
      window.removeEventListener("beforeunload", end);
      end();
    };
  }, []);

  useEffect(() => {
    const video = chittiVideoRef.current;
    if (!video) return;
    if (speaking) {
      void video.play().catch(() => undefined);
      return;
    }
    video.pause();
  }, [speaking]);

  useEffect(() => {
    const el = localVideoRef.current;
    if (!el) return;
    if (!localTrack) {
      el.srcObject = null;
      return;
    }
    const current = el.srcObject instanceof MediaStream ? el.srcObject.getVideoTracks()[0] : null;
    if (current === localTrack) return;
    el.srcObject = new MediaStream([localTrack]);
    void el.play().catch(() => undefined);
  }, [localTrack, phase]);

  async function sitDown(event: FormEvent) {
    event.preventDefault();
    const name = guestName.trim();
    if (!name) return;
    const joined = await joinTable({ data: { id: roomId, name } });
    if (!joined.ok) {
      setStatus(joined.error);
      setPhase("blocked");
      return;
    }
    if (!joined.livekit) {
      setStatus("LiveKit isn't configured on the server, so friends can't join this invite yet.");
      setPhase("blocked");
      return;
    }
    const ep: Episode = {
      id: roomId,
      title: joined.room.title,
      topic: joined.room.topic,
      hostName: joined.room.hostName,
      cohostName: joined.room.cohostName,
      chatty: joined.room.chatty,
      voice: "google:Achird",
      createdAt: Date.now(),
      lines: [],
      marks: [],
    };
    setEpisode(ep);
    setMyName(name);
    setPhase("live");
    await connectLive(joined.url, joined.token);
  }

  async function toggleMic() {
    const next = !micOn;
    wantMicRef.current = next;
    try {
      await openDevices(next, camOn);
      setMicOn(next);
      if (!next) setInterim("");
      else setStatus("Mic is on. Speak, then pause.");
    } catch (err) {
      wantMicRef.current = micOn;
      stopHearing();
      setMicOn(micOn);
      setStatus(mediaError(err, "microphone"));
    }
  }

  async function toggleCam() {
    const next = !camOn;
    try {
      await openDevices(wantMicRef.current, next);
      setCamOn(next);
      if (next) setStatus("Camera is on.");
    } catch (err) {
      setCamOn(camOn);
      setStatus(mediaError(err, "camera"));
    }
  }

  function drawFrame() {
    const canvas = canvasRef.current;
    const g = canvas?.getContext("2d");
    const ep = episodeRef.current;
    if (!canvas || !g || !ep) return;
    g.fillStyle = "#14110e";
    g.fillRect(0, 0, canvas.width, canvas.height);
    const video = localVideoRef.current;
    if (video && video.readyState >= 2) {
      g.drawImage(video, 48, 48, 760, 428);
    } else {
      g.fillStyle = "#221c17";
      g.fillRect(48, 48, 760, 428);
    }
    const talk = chittiVideoRef.current;
    const portrait = chittiImageRef.current;
    if (speakingRef.current && talk && talk.readyState >= 2) {
      g.drawImage(talk, 860, 48, 372, 428);
    } else if (portrait) {
      g.drawImage(portrait, 860, 48, 372, 428);
    }
    g.fillStyle = "#f6f0e6";
    g.font = "600 40px Georgia, serif";
    g.fillText(ep.title.slice(0, 42), 48, 560);
    g.font = "24px sans-serif";
    g.fillStyle = "#b3a496";
    g.fillText(`${ep.cohostName} is a synthetic co-host`, 48, 610);
  }

  async function toggleRecord() {
    if (recordingRef.current) {
      recordingRef.current = false;
      setRecording(false);
      recorderRef.current?.stop();
      window.cancelAnimationFrame(drawRef.current);
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      await ensureGraph();
    } catch {
      setStatus("Tap the mic or Jump in once so the recording can hear the room.");
      return;
    }
    const graph = graphRef.current;
    if (!graph) return;
    recordingRef.current = true;
    setRecording(true);
    const paint = () => {
      drawFrame();
      if (recordingRef.current) drawRef.current = requestAnimationFrame(paint);
    };
    paint();
    const stream = canvas.captureStream(20);
    const mixed = graph.mixDest.stream.getAudioTracks()[0];
    if (mixed) stream.addTrack(mixed);
    const mime = MediaRecorder.isTypeSupported("video/webm;codecs=vp8,opus")
      ? "video/webm;codecs=vp8,opus"
      : "video/webm";
    const rec = new MediaRecorder(stream, { mimeType: mime });
    const chunks: Blob[] = [];
    rec.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data);
    };
    rec.onstop = () => {
      saveClip(roomId, new Blob(chunks, { type: "video/webm" }));
      setStatus("Recording is ready on the episode page.");
    };
    rec.start(1000);
    recorderRef.current = rec;
  }

  function markMoment() {
    const ep = episodeRef.current;
    if (!ep) return;
    const at = Date.now() - ep.createdAt;
    const label = ep.lines.at(-1)?.text.slice(0, 80) || "Marked moment";
    commit({ ...ep, marks: [...ep.marks, { id: newId(), at, label }] });
  }

  function endShow() {
    const ep = episodeRef.current;
    if (recordingRef.current) {
      recordingRef.current = false;
      recorderRef.current?.stop();
    }
    liveRef.current?.disconnect();
    if (ep && hostRef.current) {
      const done = { ...ep, endedAt: Date.now() };
      saveEpisode(done);
    }
    void navigate({ to: "/episode/$roomId", params: { roomId } });
  }

  if (phase === "boot") {
    return (
      <main className="grid min-h-screen place-items-center px-6">
        <p className="text-muted">Opening the table…</p>
      </main>
    );
  }

  if (phase === "missing") {
    return (
      <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center gap-4 px-6">
        <h1 className="font-display text-4xl">This table isn't on this browser.</h1>
        <p className="text-muted">Start it from the green room on the host's machine.</p>
        <a href="/" className="text-ember">
          Back to The Table
        </a>
      </main>
    );
  }

  if (phase === "name" || phase === "blocked") {
    return (
      <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center gap-4 px-6">
        <p className="text-sm text-muted">The Table</p>
        <h1 className="font-display text-4xl">Pull up a chair.</h1>
        {phase === "blocked" ? <p className="text-ember">{status}</p> : null}
        <form onSubmit={sitDown} className="flex flex-col gap-3">
          <input
            className={controlClass}
            placeholder="Your name"
            value={guestName}
            onChange={(e) => setGuestName(e.target.value)}
            maxLength={40}
          />
          <Button tone="ember" type="submit">
            Join
          </Button>
        </form>
      </main>
    );
  }

  if (!episode) return null;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-6xl flex-col gap-4 px-4 py-4 sm:px-6">
      <audio ref={audioRef} className="hidden" />
      <canvas ref={canvasRef} width={1280} height={720} className="pointer-events-none absolute h-px w-px opacity-0" />
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-ember">{recording ? "Recording" : connected ? "LiveKit room" : "On this browser"}</p>
          <h1 className="font-display text-3xl">{episode.title}</h1>
          <p className="max-w-xl text-sm text-muted">{episode.topic}</p>
        </div>
        <Clock startedAt={episode.createdAt} />
      </header>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(16rem,0.7fr)]">
        <section className="grid gap-3 sm:grid-cols-2">
          <Tile label={myName || episode.hostName}>
            {localTrack ? (
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                className="h-full w-full object-cover"
              />
            ) : (
              <button type="button" onClick={() => void toggleCam()} className="text-sm text-muted">
                Turn the camera on
              </button>
            )}
          </Tile>
          {remotes.map((tile) => (
            <Tile key={tile.id} label={tile.name}>
              <RemoteVideo track={tile.track} />
            </Tile>
          ))}
          <Tile label={episode.cohostName} speaking={speaking}>
            <img
              src={chittiUrl}
              alt=""
              className={`absolute inset-0 h-full w-full object-cover ${speaking ? "opacity-0" : "opacity-100"}`}
            />
            <video
              ref={chittiVideoRef}
              src="/chitti.mp4"
              loop
              muted
              playsInline
              preload="auto"
              className={`absolute inset-0 h-full w-full object-cover ${speaking ? "opacity-100" : "opacity-0"}`}
            />
            <span className="absolute bottom-3 left-3 rounded-full bg-surface px-2 py-1 text-xs text-muted">
              Synthetic
            </span>
          </Tile>
        </section>

        <section className="flex max-h-[28rem] flex-col rounded-card border border-line bg-surface lg:max-h-[40rem]">
          <div className="flex-1 space-y-3 overflow-y-auto p-4">
            {episode.lines.length === 0 ? (
              <p className="text-sm text-muted">
                Say {episode.cohostName}'s name, or press Jump in. A plain "yeah" won't wake them.
              </p>
            ) : (
              episode.lines.map((line) => (
                <p key={line.id} className="text-sm">
                  <span className={line.role === "cohost" ? "text-ember" : "text-fg"}>{line.name}</span>
                  <span className="text-muted"> {clock(line.at)} </span>
                  <span className="text-fg">{line.text}</span>
                </p>
              ))
            )}
            {interim ? <p className="text-sm text-muted">{interim}</p> : null}
          </div>
          <form
            className="flex gap-2 border-t border-line p-3"
            onSubmit={(event) => {
              event.preventDefault();
              const text = draft.trim();
              if (!text) return;
              setDraft("");
              pushHuman(myName || episode.hostName, text);
            }}
          >
            <input
              className={controlClass}
              value={draft}
              placeholder={`Say something, ${myName || episode.hostName}`}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={400}
            />
            <Button tone="ember" type="submit">
              Send
            </Button>
          </form>
        </section>
      </div>

      {status ? <p className="text-sm text-muted">{status}</p> : null}

      <div className="flex flex-wrap gap-2">
        <Button tone={micOn ? "ember" : "ghost"} onClick={() => void toggleMic()}>
          {micOn ? "Mic on" : "Mic off"}
        </Button>
        <Button tone={camOn ? "ember" : "ghost"} onClick={() => void toggleCam()}>
          {camOn ? "Camera on" : "Camera off"}
        </Button>
        {host ? (
          <Button
            tone="ghost"
            onClick={() => {
              if (heldRef.current) {
                setStatus(`Turn ${episode.cohostName} on first.`);
                return;
              }
              setHeld(false);
              const ep = episodeRef.current;
              if (ep) void askRook(ep);
            }}
          >
            Jump in
          </Button>
        ) : null}
        {host ? (
          <Button tone={held ? "ember" : "ghost"} onClick={() => setChittiOff(!held)}>
            {held ? `Wake ${episode.cohostName}` : `Turn ${episode.cohostName} off`}
          </Button>
        ) : null}
        {host ? (
          <Button tone="ghost" onClick={markMoment}>
            Mark moment
          </Button>
        ) : null}
        {host ? (
          <Button tone={recording ? "ember" : "ghost"} onClick={() => void toggleRecord()}>
            {recording ? "Stop recording" : "Record"}
          </Button>
        ) : null}
        <Button
          tone="quiet"
          onClick={() => {
            const path = `${window.location.origin}/studio/${roomId}`;
            void navigator.clipboard?.writeText(path);
            setStatus(connected ? "Invite link copied." : "Invite works after LiveKit is connected. Link copied anyway.");
          }}
        >
          Copy invite
        </Button>
        <Button tone="quiet" onClick={endShow}>
          {host ? "End" : "Leave"}
        </Button>
      </div>
    </main>
  );
}

function Tile({ label, children, speaking = false }: { label: string; children: ReactNode; speaking?: boolean }) {
  return (
    <div
      className={`relative flex min-h-52 items-center justify-center overflow-hidden rounded-card border bg-raise ${speaking ? "border-ember" : "border-line"}`}
    >
      {children}
      <span className="absolute left-3 top-3 rounded-full bg-surface px-2 py-1 text-xs text-fg">{label}</span>
    </div>
  );
}

function RemoteVideo({ track }: { track: MediaStreamTrack }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = new MediaStream([track]);
    void el.play().catch(() => undefined);
    return () => {
      el.srcObject = null;
    };
  }, [track]);
  return <video ref={ref} autoPlay playsInline muted className="h-full w-full object-cover" />;
}
