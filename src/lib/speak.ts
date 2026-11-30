import { getState } from "./store";
import type { CharId } from "@/content/characters";
import { duckMusic, isAudioUnlocked } from "./audio";
import { whenTouched, type GestureType } from "./media-unlock";
import { useSyncExternalStore } from "react";

/**
 * Character voices and narration. "natural" uses Lovable AI voices with a warm Ukrainian delivery
 * (only app-written lines are sent, never anything the child types); "device" uses built-in speech.
 * Falls back to device speech if a natural voice can't be fetched. Obeys sound settings.
 */
type Voice = { voice: string; pitch: number };
const CAST: Record<CharId, Voice> = {
  solomiya: { voice: "Leda", pitch: 1.15 },
  olenka: { voice: "Aoede", pitch: 1.15 },
  daryna: { voice: "Zephyr", pitch: 1.15 },
  taras: { voice: "Puck", pitch: 0.95 },
  marko: { voice: "Orus", pitch: 0.95 },
  lihtaryk: { voice: "Fenrir", pitch: 1.4 },
};
export const characterVoice = (who: CharId) => CAST[who];

export function voices(): SpeechSynthesisVoice[] {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return [];
  const all = window.speechSynthesis.getVoices();
  const uk = all.filter((v) => v.lang.startsWith("uk"));
  return uk.length ? uk : all.filter((v) => /^(ru|pl|en)/.test(v.lang)).slice(0, 6);
}

const cache = new Map<string, string>(); // in-memory only; values are audio data URIs
let audio: HTMLAudioElement | null = null;
let primedPlayer: HTMLAudioElement | null = null;
let naturalPaused = false;
/** The line currently starting or playing, so an identical request does not restart it. */
let speakingLine: string | null = null;
/** Reuse the element unlocked synchronously by a real gesture, including on Safari. */
let synthPrimed = false;
let deferredDevice: (() => void) | null = null;
/** Safari only counts these as activation for speech; pointerdown is too early. */
const SPEECH_GESTURES: GestureType[] = ["touchend", "click", "keydown"];
/** The line kept for the next touch after Safari accepted it but never started it. */
let cancelStartRetry: (() => void) | null = null;
let startWatchdog: ReturnType<typeof setTimeout> | null = null;
function clearStartRetry() {
  cancelStartRetry?.();
  cancelStartRetry = null;
  if (startWatchdog) clearTimeout(startWatchdog);
  startWatchdog = null;
}
// 0.1 s of real silence: iOS refuses to "play" a one-sample clip, which left no gesture-primed player.
const SILENT_WAV =
  "data:audio/wav;base64,UklGRkQDAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YSADAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==";

export function unlockSpeech() {
  if (typeof window === "undefined" || !getState().sound) return;
  // iOS keeps device speech silent until speak() is first called inside a real gesture.
  if (!synthPrimed && "speechSynthesis" in window && "SpeechSynthesisUtterance" in window) {
    try {
      const u = new SpeechSynthesisUtterance(" ");
      u.volume = 0;
      window.speechSynthesis.speak(u);
      synthPrimed = true;
    } catch {
      // device speech unavailable
    }
  }
  if (primedPlayer) return;
  const player = new Audio(SILENT_WAV);
  primedPlayer = player;
  player.volume = 0;
  void player
    .play()
    .then(() => {
      if (audio !== player) player.pause();
    })
    .catch(() => {
      if (primedPlayer === player && audio !== player) primedPlayer = null;
    });
}
let token = 0;
type SpeechState = "idle" | "loading" | "playing" | "paused" | "unavailable";
let speechState: SpeechState = "idle";
const listeners = new Set<() => void>();
export const getSpeechState = () => speechState;
function setSpeechState(state: SpeechState) {
  speechState = state;
  listeners.forEach((l) => l());
}
export function useSpeechState() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getSpeechState,
    () => "idle" as SpeechState,
  );
}

/**
 * True once natural voices have failed terminally (missing key, no credits, a
 * refusal), so settings can say that the device voice is what is playing
 * instead of silently leaving "natural" selected.
 */
let naturalDown = false;
const naturalListeners = new Set<() => void>();
export function markNaturalDown() {
  if (naturalDown) return;
  naturalDown = true;
  naturalListeners.forEach((l) => l());
}
export function useNaturalVoiceDown() {
  return useSyncExternalStore(
    (l) => {
      naturalListeners.add(l);
      return () => naturalListeners.delete(l);
    },
    () => naturalDown,
    () => false,
  );
}

/** Whether the device can speak Ukrainian at all; without it the fallback mispronounces it. */
export function hasUkrainianVoice() {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return false;
  return window.speechSynthesis
    .getVoices()
    .some((voice) => voice.lang.toLowerCase().replace("_", "-").startsWith("uk"));
}

function deviceSpeak(text: string, pitch: number, attempt = 0) {
  if (
    typeof window === "undefined" ||
    !("speechSynthesis" in window) ||
    !("SpeechSynthesisUtterance" in window)
  ) {
    setSpeechState("unavailable");
    return;
  }
  const s = getState();
  if (!s.sound || s.volume === 0 || s.voiceVolume === 0) return;
  // Cancelling an idle synthesiser immediately before speak() makes iPhone Safari drop
  // the new line, which is why a character's first line went missing.
  const synth = window.speechSynthesis;
  if (synth.speaking || synth.pending || synth.paused) synth.cancel();
  clearStartRetry();
  const mine = token;
  let started = false;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = s.lang === "uk" ? "uk-UA" : "en-US";
  u.rate = 0.85;
  u.pitch = pitch;
  u.volume = s.volume * s.voiceVolume;
  const all = window.speechSynthesis.getVoices();
  const sameLang = all.filter((x) => x.lang.toLowerCase().replace("_", "-").startsWith(s.lang));
  const v = (s.voiceURI && sameLang.find((x) => x.voiceURI === s.voiceURI)) ?? sameLang[0];
  if (v) u.voice = v;
  u.onstart = () => {
    started = true;
    clearStartRetry();
    if (mine === token) setSpeechState("playing");
  };
  u.onresume = () => {
    if (mine !== token) return;
    setSpeechState("playing");
    duckMusic(true);
  };
  u.onpause = () => {
    if (mine !== token) return;
    setSpeechState("paused");
    duckMusic(false);
  };
  u.onend = () => {
    if (mine !== token) return;
    clearStartRetry();
    setSpeechState("idle");
    duckMusic(false);
  };
  u.onerror = () => {
    if (mine !== token) return;
    clearStartRetry();
    setSpeechState("unavailable");
    duckMusic(false);
  };
  setSpeechState("loading");
  duckMusic(true);
  try {
    synth.resume();
    synth.speak(u);
  } catch {
    setSpeechState("unavailable");
    duckMusic(false);
    return;
  }
  // A line the phone never starts must not keep the controls on "Stop" while it is silent;
  // it stays kept for the next touch, and starting it later reports itself again.
  startWatchdog = setTimeout(() => {
    startWatchdog = null;
    if (started || mine !== token) return;
    setSpeechState("idle");
    duckMusic(false);
  }, 1200);
  // A line requested from an effect (a character's greeting) is queued outside the touch
  // itself, and Safari can then leave it silent forever. Keep it for the next real touch
  // and speak it from inside that gesture, exactly once.
  if (started || attempt > 0 || mine !== token) return;
  cancelStartRetry = whenTouched(() => {
    cancelStartRetry = null;
    if (started || mine !== token) return;
    const live = window.speechSynthesis;
    if (live.speaking || live.pending) return;
    deviceSpeak(text, pitch, attempt + 1);
  }, SPEECH_GESTURES);
}

export function speak(
  text: string,
  opts: { force?: boolean; pitch?: number; who?: CharId; voice?: string; localOnly?: boolean } = {},
) {
  if (typeof window === "undefined") return;
  const s = getState();
  if (
    !s.sound ||
    s.volume === 0 ||
    s.voiceVolume === 0 ||
    !isAudioUnlocked() ||
    (!s.voice && !opts.force)
  )
    return;
  // The same line asked for again while it is still starting or playing is the line the
  // child is already hearing (the greeting effect and the speaker button can overlap).
  // Restarting it there cut the voice off and made narration sound doubled on a phone.
  const line = `${opts.who ?? "narrator"}|${s.lang}|${text}`;
  if (line === speakingLine && (speechState === "loading" || speechState === "playing")) return;
  stopSpeaking();
  speakingLine = line;
  const c = opts.who ? CAST[opts.who] : null;
  const pitch = opts.pitch ?? c?.pitch ?? 1.05;
  if (opts.localOnly || s.voiceEngine !== "natural") return deviceSpeak(text, pitch);
  if (opts.force) naturalPaused = false;
  if (naturalPaused) return deviceSpeak(text, pitch);
  const voice = opts.voice ?? c?.voice ?? s.narrator ?? "Leda";
  const style = opts.who ?? "narrator";
  const key = `${s.lang}|${voice}|${style}|${text}`;
  const my = ++token;
  setSpeechState("loading");
  const play = (audioData: string) => {
    if (my !== token) return;
    // voice.server returns a complete data URI with the gateway's actual MIME type.
    // Retain a compatibility path for older server responses that returned bare base64.
    const source = audioData.startsWith("data:audio/")
      ? audioData
      : `data:audio/ogg;codecs=opus;base64,${audioData}`;
    const player = primedPlayer ?? new Audio();
    player.src = source;
    audio = player;
    const current = getState();
    if (!current.sound || current.volume === 0 || current.voiceVolume === 0) {
      stopSpeaking();
      return;
    }
    player.volume = current.volume * current.voiceVolume;
    player.onplaying = () => {
      if (my !== token) return;
      setSpeechState("playing");
      duckMusic(true);
    };
    player.onended = () => {
      if (my !== token) return;
      setSpeechState("idle");
      duckMusic(false);
    };
    let fellBack = false;
    const fallback = () => {
      if (my !== token || fellBack || speechState === "paused") return;
      fellBack = true;
      player.onplaying = null;
      player.onended = null;
      player.onerror = null;
      player.pause();
      audio = null;
      duckMusic(false);
      deviceSpeak(text, pitch);
    };
    player.onerror = fallback;
    if (speechState === "paused") return;
    duckMusic(true);
    void player
      .play()
      .then(() => {
        if (my !== token || speechState === "paused") player.pause();
      })
      .catch(() => {
        fallback();
      });
  };
  const hit = cache.get(key);
  if (hit) return play(hit);
  // Natural voices need a signed-in grown-up on this device; otherwise use device speech.
  void import("@/integrations/supabase/client")
    .then(({ supabase }) => supabase.auth.getSession())
    .then(async ({ data }) => {
      if (!data.session) return { ok: false as const, error: "signed_out" };
      const { speakNatural } = await import("./voice.functions");
      return speakNatural({ data: { text, voice: voice as never, lang: s.lang, style } });
    })
    .then((r) => {
      if (r.ok) {
        cache.set(key, r.audio);
        if (cache.size > 24) {
          const oldest = cache.keys().next().value;
          if (oldest) cache.delete(oldest);
        }
        play(r.audio);
      } else if (my === token) {
        if (["402", "403", "401", "404", "config"].includes(r.error)) {
          naturalPaused = true;
          markNaturalDown();
        }
        if (speechState !== "paused") deviceSpeak(text, pitch);
        else deferredDevice = () => deviceSpeak(text, pitch);
      }
    })
    .catch(() => {
      if (my !== token) return;
      if (speechState !== "paused") deviceSpeak(text, pitch);
      else deferredDevice = () => deviceSpeak(text, pitch);
    });
}

export function pauseSpeaking() {
  if (speechState === "idle" || speechState === "unavailable") return;
  setSpeechState("paused");
  duckMusic(false);
  audio?.pause();
  if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.pause();
}
export function resumeSpeaking() {
  const s = getState();
  if (!s.sound || s.volume === 0 || s.voiceVolume === 0 || !isAudioUnlocked()) return;
  if (speechState !== "paused") return;
  if (deferredDevice) {
    const resume = deferredDevice;
    deferredDevice = null;
    resume();
    return;
  }
  const player = audio;
  // Device speech has no media element: Safari may never fire onresume, so a
  // "loading" state here would leave a false Stop button forever.
  if (!player) {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.resume();
      setSpeechState("playing");
      duckMusic(true);
    } else setSpeechState("idle");
    return;
  }
  setSpeechState("loading");
  const mine = token;
  void player
    .play()
    .then(() => {
      if (mine !== token) player.pause();
      else setSpeechState("playing");
    })
    .catch(() => {
      if (mine === token) {
        setSpeechState("unavailable");
        duckMusic(false);
      }
    });
}
export function stopSpeaking() {
  token++;
  deferredDevice = null;
  clearStartRetry();
  speakingLine = null;
  setSpeechState("idle");
  duckMusic(false);
  if (audio) {
    audio.onplaying = null;
    audio.onended = null;
    audio.onerror = null;
    audio.pause();
    audio = null;
  }
  // Only interrupt a synthesiser that really has a line: an unconditional cancel()
  // right before the next speak() makes iPhone Safari drop that next line.
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  const synth = window.speechSynthesis;
  if (synth.speaking || synth.pending || synth.paused) synth.cancel();
}

export function syncSpeechVolume() {
  const s = getState();
  if (!s.sound || !s.voice || s.volume === 0 || s.voiceVolume === 0) {
    stopSpeaking();
    return;
  }
  if (audio) audio.volume = s.volume * s.voiceVolume;
}
