import type { ButtonHTMLAttributes, ReactNode } from "react";

type Tone = "ember" | "ghost" | "quiet";

export function Button({
  tone = "ghost",
  className = "",
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone }) {
  const tones: Record<Tone, string> = {
    ember: "bg-ember text-ember-ink hover:opacity-90",
    ghost: "border border-line bg-raise text-fg hover:border-muted",
    quiet: "bg-transparent text-muted hover:text-fg",
  };
  return (
    <button
      type={type}
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition-opacity disabled:cursor-not-allowed disabled:opacity-40 ${tones[tone]} ${className}`}
      {...props}
    />
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-2 text-sm">
      <span className="font-medium text-fg">{label}</span>
      {children}
      {hint ? <span className="text-muted">{hint}</span> : null}
    </label>
  );
}

export const controlClass =
  "min-h-11 w-full rounded-2xl border border-line bg-bg px-3 py-2 text-base text-fg placeholder:text-muted";
