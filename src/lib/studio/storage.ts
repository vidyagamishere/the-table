import { EMPTY_KEYS, isVoiceId, type Episode, type SessionKeys, type VoiceId } from "./types";

const EPISODES = "table.episodes";
const KEYS = "table.session-keys";
const HOSTS = "table.host-rooms";

function readJson<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function listEpisodes(): Episode[] {
  const rows = readJson<Episode[]>(EPISODES, []);
  return Array.isArray(rows) ? rows : [];
}

export function loadEpisode(id: string): Episode | null {
  return listEpisodes().find((episode) => episode.id === id) ?? null;
}

export function saveEpisode(episode: Episode): void {
  if (typeof window === "undefined") return;
  const rows = listEpisodes().filter((row) => row.id !== episode.id);
  rows.unshift(episode);
  window.localStorage.setItem(EPISODES, JSON.stringify(rows.slice(0, 24)));
}

export function deleteEpisode(id: string): void {
  if (typeof window === "undefined") return;
  const rows = listEpisodes().filter((row) => row.id !== id);
  window.localStorage.setItem(EPISODES, JSON.stringify(rows));
}

export function loadKeys(): SessionKeys {
  if (typeof window === "undefined") return EMPTY_KEYS;
  try {
    const raw = window.sessionStorage.getItem(KEYS);
    if (!raw) return EMPTY_KEYS;
    const parsed = JSON.parse(raw) as Partial<SessionKeys>;
    return {
      livekitUrl: String(parsed.livekitUrl ?? ""),
      livekitKey: String(parsed.livekitKey ?? ""),
      livekitSecret: String(parsed.livekitSecret ?? ""),
      googleKey: String(parsed.googleKey ?? ""),
    };
  } catch {
    return EMPTY_KEYS;
  }
}

export function saveKeys(keys: SessionKeys): void {
  if (typeof window === "undefined") return;
  window.sessionStorage.setItem(KEYS, JSON.stringify(keys));
}

export function rememberHost(roomId: string): void {
  if (typeof window === "undefined") return;
  const ids = new Set(readSessionList(HOSTS));
  ids.add(roomId);
  window.sessionStorage.setItem(HOSTS, JSON.stringify([...ids]));
}

export function isHostRoom(roomId: string): boolean {
  return readSessionList(HOSTS).includes(roomId);
}

function readSessionList(key: string): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.sessionStorage.getItem(key);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export function voiceOrDefault(value: string | undefined): VoiceId {
  if (value && isVoiceId(value)) return value;
  return "google:Sulafat";
}
