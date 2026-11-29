const BACKCHANNEL = new Set([
  "yeah",
  "ya",
  "yep",
  "yup",
  "mm",
  "mmm",
  "mhm",
  "uh-huh",
  "uhhuh",
  "right",
  "totally",
  "exactly",
  "okay",
  "ok",
  "wow",
  "hmm",
  "hm",
  "sure",
  "true",
  "nice",
  "cool",
  "got",
  "it",
  "for",
  "on",
]);

const OPINION =
  /\b(what do you think|what's your take|whats your take|your take|weigh in|jump in|do you agree|your opinion)\b/i;

export type SpeakInput = {
  text: string;
  cohostName: string;
  chatty: number;
  jumpIn: boolean;
  held: boolean;
  msSinceCohostSpoke: number | null;
};

export type SpeakDecision = {
  speak: boolean;
  reason:
    | "held"
    | "jump-in"
    | "empty"
    | "backchannel"
    | "addressed"
    | "quiet-setting"
    | "cooldown"
    | "hanging-question"
    | "listening";
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function isBackchannel(text: string): boolean {
  const cleaned = text
    .trim()
    .toLowerCase()
    .replace(/[.!?,]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return false;
  const parts = cleaned.split(" ");
  if (parts.length > 4) return false;
  return parts.every((part) => BACKCHANNEL.has(part));
}

export function isAddressed(text: string, cohostName: string): boolean {
  const name = cohostName.trim();
  const aliases = new Set<string>();
  if (name) aliases.add(name);
  if (/^chitt/i.test(name)) {
    for (const alias of ["chitti", "chitto", "chiti", "chitty", "chito"]) aliases.add(alias);
  }
  for (const alias of aliases) {
    const named = new RegExp(`\\b${escapeRegExp(alias)}\\b`, "i");
    if (named.test(text)) return true;
  }
  return OPINION.test(text);
}

export function decideSpeech(input: SpeakInput): SpeakDecision {
  const text = input.text.trim();
  if (input.held && !input.jumpIn) return { speak: false, reason: "held" };
  if (input.jumpIn) return { speak: true, reason: "jump-in" };
  if (!text) return { speak: false, reason: "empty" };

  const addressed = isAddressed(text, input.cohostName);
  if (isBackchannel(text) && !addressed) return { speak: false, reason: "backchannel" };
  if (addressed) return { speak: true, reason: "addressed" };
  if (input.chatty <= 2) return { speak: false, reason: "quiet-setting" };

  const recent = input.msSinceCohostSpoke !== null && input.msSinceCohostSpoke < 25_000;
  if (recent) return { speak: false, reason: "cooldown" };
  if (input.chatty >= 3 && /\?\s*$/.test(text)) {
    return { speak: true, reason: "hanging-question" };
  }
  return { speak: false, reason: "listening" };
}

export function silenceDelayMs(chatty: number): number | null {
  if (chatty >= 5) return 5_000;
  if (chatty >= 4) return 8_000;
  return null;
}
