import { createServerFn } from "@tanstack/react-start";
import type { VoiceId } from "./types";

type PublicRoom = {
  id: string;
  title: string;
  topic: string;
  hostName: string;
  cohostName: string;
  chatty: number;
};

type SecretRoom = PublicRoom & {
  livekit?: { url: string; apiKey: string; apiSecret: string };
};

const rooms = new Map<string, SecretRoom>();
const recentReplies: number[] = [];

const GOOGLE_VOICES = new Set(["Sulafat", "Achird", "Callirrhoe", "Algenib"]);

function text(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}

function clampChatty(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return 3;
  return Math.min(5, Math.max(1, Math.round(n)));
}

function asRecord(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object") throw new Error("Bad request");
  return input as Record<string, unknown>;
}

function roomId(value: unknown): string {
  const id = text(value, 80);
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("Bad room");
  return id;
}

function allowReply(): boolean {
  const now = Date.now();
  while (recentReplies.length && now - recentReplies[0]! > 60_000) recentReplies.shift();
  if (recentReplies.length >= 12) return false;
  recentReplies.push(now);
  return true;
}

const CHAT_MODEL = "grok-4.20-0309-non-reasoning";

function splitSentences(raw: string): string[] {
  const clean = raw.replace(/^["']|["']$/g, "").replace(/^\w+:\s*/, "").trim();
  const parts = clean
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(0, 5);
  return parts.length > 0 ? parts : clean ? [clean.slice(0, 900)] : [];
}

async function streamChat(
  apiKey: string,
  messages: { role: string; content: string }[],
  onText?: (full: string) => void,
): Promise<string> {
  const res = await fetch("https://api.x.ai/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: CHAT_MODEL,
      max_tokens: 280,
      temperature: 0.4,
      stream: true,
      messages,
    }),
  });
  if (!res.ok || !res.body) return "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let carry = "";
  let full = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    carry += decoder.decode(value, { stream: true });
    const lines = carry.split("\n");
    carry = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        const json = JSON.parse(payload) as {
          choices?: { delta?: { content?: string } }[];
        };
        full += json.choices?.[0]?.delta?.content ?? "";
        onText?.(full);
      } catch {
        /* keep reading */
      }
    }
  }
  return full;
}

type Spoken = { ok: true; mime: string; audioBase64: string; note: string } | { ok: false; error: string };

async function synthesize(spoken: string, voice: VoiceId): Promise<Spoken> {
  if (!spoken) return { ok: false, error: "Nothing to say." };
  const googleName = voice.startsWith("google:") ? voice.slice("google:".length) : "Achird";
  const voiceName = GOOGLE_VOICES.has(googleName) ? googleName : "Achird";
  const googleKey = process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY || "";
  const wantsGoogle = voice.startsWith("google:");
  const male = voiceName === "Achird" || voiceName === "Algenib";
  const standInId = wantsGoogle && !male ? "ursa" : voice === "xai:ursa" ? "ursa" : "leo";

  if (wantsGoogle && googleKey) {
    const google = await googleTts(googleKey, voiceName, spoken);
    if (google) return { ok: true, ...google, note: "" };
  }

  const standIn = await xaiTts(spoken, standInId);
  if (!standIn) {
    return {
      ok: false,
      error: wantsGoogle
        ? "Google voice didn't answer, and the stand-in voice is unavailable."
        : "The stand-in voice is unavailable.",
    };
  }
  const note =
    wantsGoogle && !googleKey
      ? "Google voice isn't set on the server. Chitti is using the built-in voice for now."
      : wantsGoogle
        ? "Google voice didn't answer. Chitti used the built-in voice."
        : "";
  return { ok: true, ...standIn, note };
}

function pcmToWav(pcm: Buffer, sampleRate = 24000): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function packageAudio(bytes: Buffer, hintedMime: string): { mime: string; audioBase64: string } | null {
  if (bytes.length < 80 || bytes.length > 2_500_000) return null;
  const head = bytes.subarray(0, 4).toString("ascii");
  if (head === "RIFF") return { mime: "audio/wav", audioBase64: bytes.toString("base64") };
  if (head.startsWith("ID3") || bytes[0] === 0xff) {
    return { mime: "audio/mpeg", audioBase64: bytes.toString("base64") };
  }
  if (hintedMime.includes("mpeg") || hintedMime.includes("mp3")) {
    return { mime: "audio/mpeg", audioBase64: bytes.toString("base64") };
  }
  const wav = pcmToWav(bytes);
  return { mime: "audio/wav", audioBase64: wav.toString("base64") };
}

async function googleInteractions(
  apiKey: string,
  voiceName: string,
  spoken: string,
): Promise<{ mime: string; audioBase64: string } | null> {
  const res = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({
      model: "gemini-3.8-flash-tts",
      input: [
        {
          type: "user_input",
          content: [
            {
              type: "text",
              text: spoken,
              annotations: [
                {
                  type: "speech_metadata",
                  style: "Warm dry podcast co-host. Conversational, close to the mic, not an announcer.",
                },
              ],
            },
          ],
        },
      ],
      response_format: { type: "audio" },
      generation_config: { speech_config: [{ voice: voiceName }] },
    }),
  });
  if (!res.ok) return null;
  const body = (await res.json()) as {
    steps?: { content?: { type?: string; data?: string }[] }[];
  };
  for (const step of body.steps ?? []) {
    for (const part of step.content ?? []) {
      if (part.type === "audio" && part.data) {
        return packageAudio(Buffer.from(part.data, "base64"), "audio/wav");
      }
    }
  }
  return null;
}

async function googleGenerate(
  apiKey: string,
  voiceName: string,
  spoken: string,
): Promise<{ mime: string; audioBase64: string } | null> {
  const res = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ parts: [{ text: spoken }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName } },
          },
        },
      }),
    },
  );
  if (!res.ok) return null;
  const body = (await res.json()) as {
    candidates?: {
      content?: { parts?: { inlineData?: { data?: string; mimeType?: string } }[] };
    }[];
  };
  const inline = body.candidates?.[0]?.content?.parts?.find((part) => part.inlineData?.data)?.inlineData;
  if (!inline?.data) return null;
  return packageAudio(Buffer.from(inline.data, "base64"), inline.mimeType ?? "audio/wav");
}

async function googleTts(apiKey: string, voiceName: string, spoken: string) {
  const first = await googleInteractions(apiKey, voiceName, spoken);
  if (first) return first;
  return googleGenerate(apiKey, voiceName, spoken);
}

async function xaiTts(spoken: string, voiceId: string) {
  const apiKey = process.env.XAI_API_KEY;
  if (!apiKey) return null;
  const res = await fetch("https://api.x.ai/v1/tts", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ text: spoken, voice_id: voiceId, language: "en" }),
  });
  if (!res.ok) return null;
  const audio = Buffer.from(await res.arrayBuffer());
  const mime = res.headers.get("content-type")?.split(";")[0] || "audio/mpeg";
  return packageAudio(audio, mime);
}

function envLivekit(): { url: string; apiKey: string; apiSecret: string } | null {
  const url = (process.env.LIVEKIT_URL ?? "").trim();
  const apiKey = (process.env.LIVEKIT_API_KEY ?? "").trim();
  const apiSecret = (process.env.LIVEKIT_API_SECRET ?? "").trim();
  if (!url || !apiKey || !apiSecret) return null;
  return { url, apiKey, apiSecret };
}

export const openTable = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const raw = asRecord(input);
    return {
      id: roomId(raw.id),
      title: text(raw.title, 120) || "Untitled episode",
      topic: text(raw.topic, 800),
      hostName: text(raw.hostName, 40) || "Host",
      cohostName: text(raw.cohostName, 40) || "Chitti",
      chatty: clampChatty(raw.chatty),
    };
  })
  .handler(async ({ data }) => {
    const room: SecretRoom = {
      id: data.id,
      title: data.title,
      topic: data.topic,
      hostName: data.hostName,
      cohostName: data.cohostName,
      chatty: data.chatty,
    };
    const env = envLivekit();
    if (env) room.livekit = env;
    rooms.set(data.id, room);
    return { ok: true as const, livekit: Boolean(room.livekit) };
  });

export const joinTable = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const raw = asRecord(input);
    return { id: roomId(raw.id), name: text(raw.name, 40) || "Guest" };
  })
  .handler(async ({ data }) => {
    const stored = rooms.get(data.id);
    const livekit = stored?.livekit ?? envLivekit();
    if (!stored && !livekit) {
      return { ok: false as const, error: "This table isn't open. Ask the host to start it again." };
    }
    const identity = `${data.name.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 16) || "guest"}-${Math.random().toString(36).slice(2, 6)}`;
    const pub: PublicRoom = stored
      ? {
          id: stored.id,
          title: stored.title,
          topic: stored.topic,
          hostName: stored.hostName,
          cohostName: stored.cohostName,
          chatty: stored.chatty,
        }
      : {
          id: data.id,
          title: "The Table",
          topic: "",
          hostName: "Host",
          cohostName: "Chitti",
          chatty: 2,
        };
    if (!livekit) {
      return { ok: true as const, livekit: false as const, identity, room: pub };
    }
    const { AccessToken } = await import("livekit-server-sdk");
    const token = new AccessToken(livekit.apiKey, livekit.apiSecret, {
      identity,
      name: data.name,
      ttl: "4h",
    });
    token.addGrant({
      roomJoin: true,
      room: data.id,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    });
    return {
      ok: true as const,
      livekit: true as const,
      identity,
      url: livekit.url,
      token: await token.toJwt(),
      room: pub,
    };
  });

type TranscriptLine = { name: string; text: string; role: "human" | "cohost" };

export const cohostReply = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const raw = asRecord(input);
    const linesRaw = Array.isArray(raw.lines) ? raw.lines : [];
    const lines: TranscriptLine[] = [];
    for (const line of linesRaw.slice(-80)) {
      if (!line || typeof line !== "object") continue;
      const row = line as Record<string, unknown>;
      const name = text(row.name, 40);
      const said = text(row.text, 800);
      if (!said) continue;
      lines.push({ name: name || "Someone", text: said, role: row.role === "cohost" ? "cohost" : "human" });
    }
    return {
      id: roomId(raw.id),
      cohostName: text(raw.cohostName, 40) || "Chitti",
      hostName: text(raw.hostName, 40),
      topic: text(raw.topic, 800),
      voice: (["google:Sulafat", "google:Achird", "google:Callirrhoe", "google:Algenib", "xai:ursa"].includes(
        text(raw.voice, 40),
      )
        ? text(raw.voice, 40)
        : "google:Achird") as VoiceId,
      lines,
    };
  })
  .handler(async ({ data }) => {
    if (!allowReply()) {
      return { ok: false as const, error: "Chitti is taking a breath. Give it a minute." };
    }
    const apiKey = process.env.XAI_API_KEY;
    if (!apiKey) return { ok: false as const, error: "The co-host isn't available right now." };
    const room = rooms.get(data.id);
    const people = new Set<string>();
    if (data.hostName) people.add(data.hostName);
    if (room?.hostName) people.add(room.hostName);
    for (const line of data.lines) {
      if (line.role === "human" && line.name && line.name !== "Someone") people.add(line.name);
    }
    people.delete(data.cohostName);
    const humanLines = data.lines.filter((line) => line.role === "human");
    const lastSelf = [...data.lines].reverse().find((line) => line.role === "cohost");
    const transcript = [
      ...humanLines.map((line) => `${line.name}: ${line.text}`),
      lastSelf
        ? `(Your previous line may be wrong. Do not repeat a name or a story from it unless a human said it.) ${lastSelf.text}`
        : "",
    ]
      .filter(Boolean)
      .join("\n")
      .slice(-12000);
    const messages = [
      {
        role: "system",
        content: [
          `You are ${data.cohostName}, a co-host sitting with friends. You only know what the humans actually said.`,
          data.topic
            ? `Topic: ${data.topic}. Stay on this. If they drift, follow only what a human just said, not a new scene.`
            : "No topic was set. Follow only what the humans are actually saying.",
          people.size
            ? `People in the room: ${[...people].join(", ")}. These are the only names you may use.`
            : "You do not know anyone's name. Say you. Do not invent a name.",
          "Never say a name that is not in that list and not spoken by a human in the transcript.",
          "Do not invent people, memories, or things that happened to you or them. No bar story, no elevator, no stranger, no shared past.",
          "Do not continue a story from your own earlier line. Human lines are what happened. Your earlier line is not a fact.",
          "React to the idea they raised. You may disagree. You may be funny about that idea. Then hand it back to someone who is actually here.",
          "4 or 5 short spoken sentences. No warm-up, no recap, no 'as an AI', no lists.",
          "Do not invent a sexual, violent, or shocking scene.",
          "Do not give medical, legal, or financial instructions.",
        ]
          .filter(Boolean)
          .join("\n"),
      },
      {
        role: "user",
        content:
          transcript ||
          "The room just went quiet. Say one observation about the topic, using no names you were not given, then stop.",
      },
    ];
    let leadTask: Promise<Spoken> | null = null;
    const raw = await streamChat(apiKey, messages, (full) => {
      if (leadTask) return;
      const match = full.match(/^([\s\S]{8,}?[.!?])\s+\S/);
      if (!match?.[1]) return;
      leadTask = synthesize(match[1].trim(), data.voice);
    });
    const sentences = splitSentences(raw);
    if (!sentences.length) return { ok: false as const, error: "Chitti stayed quiet." };
    const spoken = sentences.join(" ");
    const lead = await (leadTask ?? synthesize(sentences[0] ?? spoken, data.voice));
    return {
      ok: true as const,
      text: spoken,
      lead: lead.ok ? { mime: lead.mime, audioBase64: lead.audioBase64, note: lead.note } : null,
    };
  });

const recentListens: number[] = [];

function allowListen(): boolean {
  const now = Date.now();
  while (recentListens.length && now - recentListens[0]! > 60_000) recentListens.shift();
  if (recentListens.length >= 20) return false;
  recentListens.push(now);
  return true;
}

export const transcribeTurn = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const raw = asRecord(input);
    const audioBase64 = typeof raw.audioBase64 === "string" ? raw.audioBase64 : "";
    const mime = text(raw.mime, 80) || "audio/webm";
    return { audioBase64, mime };
  })
  .handler(async ({ data }) => {
    if (data.audioBase64.length < 100 || data.audioBase64.length > 2_000_000) {
      return { ok: true as const, text: "" };
    }
    if (!allowListen()) return { ok: false as const, error: "Too many listens. Pause a second." };
    const apiKey = process.env.XAI_API_KEY;
    if (!apiKey) return { ok: false as const, error: "Listening isn't available right now." };
    const bytes = Buffer.from(data.audioBase64, "base64");
    if (bytes.length < 800) return { ok: true as const, text: "" };
    const form = new FormData();
    form.append("model", "grok-voice-transcribe-2.0");
    form.append("language", "en");
    form.append("file", new Blob([bytes], { type: data.mime }), "turn.webm");
    const res = await fetch("https://api.x.ai/v1/stt", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
    });
    if (!res.ok) return { ok: false as const, error: "Couldn't hear that. Try the mic again." };
    const body = (await res.json()) as { text?: string };
    return { ok: true as const, text: (body.text ?? "").replace(/\s+/g, " ").trim() };
  });

export const cohostSpeak = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const raw = asRecord(input);
    const voice = text(raw.voice, 40);
    const allowed: VoiceId[] = [
      "google:Sulafat",
      "google:Achird",
      "google:Callirrhoe",
      "google:Algenib",
      "xai:ursa",
    ];
    return {
      text: text(raw.text, 700),
      voice: (allowed.includes(voice as VoiceId) ? voice : "google:Achird") as VoiceId,
    };
  })
  .handler(async ({ data }) => synthesize(data.text, data.voice));
