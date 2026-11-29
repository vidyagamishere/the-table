export type VoiceId =
  | "google:Sulafat"
  | "google:Achird"
  | "google:Callirrhoe"
  | "google:Algenib"
  | "xai:ursa";

export const VOICES: { id: VoiceId; label: string; detail: string }[] = [
  { id: "google:Achird", label: "Achird", detail: "Male · matches Chitti" },
  { id: "google:Algenib", label: "Algenib", detail: "Male · lower" },
  { id: "google:Sulafat", label: "Sulafat", detail: "Female" },
  { id: "google:Callirrhoe", label: "Callirrhoe", detail: "Female" },
  { id: "xai:ursa", label: "Ursa", detail: "Female stand-in" },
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
