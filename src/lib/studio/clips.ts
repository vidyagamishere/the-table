const clips = new Map<string, Blob>();

export function saveClip(id: string, blob: Blob): void {
  clips.set(id, blob);
}

export function getClip(id: string): Blob | undefined {
  return clips.get(id);
}
