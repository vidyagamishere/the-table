export type VoiceId =
  | "google:Sulafat"
  | "google:Achird"
  | "google:Callirrhoe"
  | "google:Algenib"
  | "xai:ursa";

export const VOICES: { id: VoiceId; label: string; detail: string }[] = [
  { id: "google:Sulafat", label: "Sulafat", detail: "Google · warm" },
  { id: "google:Achird", label: "Achird", detail: "Google · friendly" },
  { id: "google:Callirrhoe", label: "Callirrhoe", detail: "Google · easy-going" },
  { id: "google:Algenib", label: "Algenib", detail: "Google · gravelly" },
  { id: "xai:ursa", label: "Ursa", detail: "Built-in stand-in" },
];

export type Line = {
  id: string;
  name: string;
  text: string;
  at: number;
  role: "human" | "cohost";
};

export type Mark = {
  id: string;
  at: number;
  label: string;
};

export type Episode = {
  id: string;
  title: string;
  topic: string;
  hostName: string;
  cohostName: string;
  chatty: number;
  voice: VoiceId;
  createdAt: number;
  lines: Line[];
  marks: Mark[];
  endedAt?: number;
};

export type SessionKeys = {
  livekitUrl: string;
  livekitKey: string;
  livekitSecret: string;
  googleKey: string;
};

export const EMPTY_KEYS: SessionKeys = {
  livekitUrl: "",
  livekitKey: "",
  livekitSecret: "",
  googleKey: "",
};

export function isVoiceId(value: string): value is VoiceId {
  return VOICES.some((voice) => voice.id === value);
}
