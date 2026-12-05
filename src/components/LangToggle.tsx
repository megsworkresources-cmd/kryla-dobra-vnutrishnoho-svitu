import { update, useStore } from "@/lib/store";
import { sfx } from "@/lib/audio";

/** Small, always-visible UA / EN language switch. */
export function LangToggle({ night }: { night?: boolean | undefined }) {
  const lang = useStore((s) => s.lang);
  // The group is labelled "Мова / Language"; each button is named by the very
  // letters it shows, so voice control and screen readers agree with the screen.
  const btn = (l: "uk" | "en", label: string) => (
    <button
      type="button"
      onClick={() => {
        if (lang !== l) {
          sfx("select");
          update((s) => ({ ...s, lang: l }));
        }
      }}
      aria-pressed={lang === l}
      className={`relative h-7 min-w-9 rounded-full px-1.5 text-[10px] font-extrabold press after:absolute after:inset-x-0 after:-inset-y-2 after:content-[''] ${lang === l ? "bg-primary text-primary-foreground" : night ? "text-moon" : "text-foreground"}`}
    >
      {label}
    </button>
  );
  return (
    <div
      role="group"
      aria-label="Мова / Language"
      className={`${night ? "night-card" : "paper-card"} flex h-8 shrink-0 items-center gap-0.5 rounded-full px-0.5`}
    >
      {btn("uk", "UA")}
      {btn("en", "EN")}
    </div>
  );
}
