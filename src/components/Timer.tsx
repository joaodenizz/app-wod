"use client";

import { useEffect, useRef, useState } from "react";

type TimerMode = "fortime" | "amrap" | "emom" | "tabata";
type Phase = "idle" | "prep" | "run" | "paused" | "done";

export interface TimerResult {
  elapsedSec: number;
  rounds: number;
  reps: number;
  mode: TimerMode;
}

function beep(freq = 880, ms = 160) {
  try {
    const AC =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    const ctx = new AC();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = freq;
    gain.gain.value = 0.15;
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + ms / 1000);
  } catch {
    /* sem áudio */
  }
}

const MODES: [TimerMode, string][] = [
  ["fortime", "For Time"],
  ["amrap", "AMRAP"],
  ["emom", "EMOM"],
  ["tabata", "Tabata"],
];

/** Formato/duração do timer a partir do treino: escolha do professor
    (timerMinutes) ou, sem ela, o que a prescrição declara. */
export function deriveTimerConfig(workout: {
  format: string;
  prescription: string;
  timerMinutes?: number;
}): { format: string; minutes: number } {
  const text = workout.prescription ?? "";
  const declared =
    text.match(/(?:amrap|emom)\s*(\d{1,2})/i)?.[1] ??
    text.match(/(\d{1,2})\s*(?:minute|minutos|min)\b/i)?.[1];
  const minutes =
    workout.timerMinutes && workout.timerMinutes > 0
      ? workout.timerMinutes
      : declared
        ? Number(declared)
        : workout.format === "Tabata"
          ? 4
          : 12;
  return { format: workout.format, minutes: Math.max(1, Math.min(90, minutes)) };
}

export default function WorkoutTimer({
  format,
  initialMinutes = 12,
  locked = false,
  onFinish,
}: {
  format: string;
  /** Duração setada pelo professor na montagem/liberação. */
  initialMinutes?: number;
  /** Aluno: formato/duração vêm do professor, sem trocar. */
  locked?: boolean;
  onFinish: (result: TimerResult) => void;
}) {
  const initialMode: TimerMode =
    format === "AMRAP"
      ? "amrap"
      : format === "EMOM"
        ? "emom"
        : format === "Tabata"
          ? "tabata"
          : "fortime";
  const [mode, setMode] = useState<TimerMode>(initialMode);
  const [minutes, setMinutes] = useState(initialMinutes);
  const [phase, setPhase] = useState<Phase>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [rounds, setRounds] = useState(0);
  const [reps, setReps] = useState(0);
  const startRef = useRef(0);
  const baseRef = useRef(0);
  const lastBeepRef = useRef(-1);
  const pausedFromRef = useRef<"prep" | "run">("run");
  const finishRef = useRef(onFinish);
  finishRef.current = onFinish;

  const totalSec = mode === "tabata" ? 8 * 30 : minutes * 60;
  const intervalSec = mode === "emom" ? 60 : mode === "tabata" ? 30 : 60;

  useEffect(() => {
    if (phase !== "prep" && phase !== "run") return;
    const iv = setInterval(() => {
      const now = (Date.now() - startRef.current) / 1000 + baseRef.current;
      setElapsed(now);
      const whole = Math.floor(now);
      if (phase === "prep") {
        if (whole !== lastBeepRef.current) {
          lastBeepRef.current = whole;
          beep(whole >= 9 ? 1320 : 660, whole >= 9 ? 400 : 120);
        }
        if (now >= 10) {
          baseRef.current = 0;
          startRef.current = Date.now();
          lastBeepRef.current = -1;
          setElapsed(0);
          setPhase("run");
        }
        return;
      }
      if (
        (mode === "emom" || mode === "tabata") &&
        whole > 0 &&
        whole % intervalSec === 0 &&
        whole !== lastBeepRef.current
      ) {
        lastBeepRef.current = whole;
        beep(990, 200);
      }
      if (mode === "tabata" && whole > 0 && whole % 30 === 20 && whole !== lastBeepRef.current) {
        lastBeepRef.current = whole;
        beep(660, 160);
      }
      if (mode !== "fortime" && now >= totalSec) {
        beep(1320, 600);
        setElapsed(totalSec);
        setPhase("done");
        finishRef.current({
          elapsedSec: Math.round(totalSec),
          rounds,
          reps,
          mode,
        });
      }
    }, 100);
    return () => clearInterval(iv);
    // rounds/reps lidos no fim natural do timer
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, mode, totalSec, intervalSec]);

  const display =
    phase === "prep" || (phase === "paused" && pausedFromRef.current === "prep")
      ? Math.max(0, Math.ceil(10 - elapsed))
      : mode === "fortime"
        ? Math.floor(elapsed)
        : Math.max(0, Math.ceil(totalSec - elapsed));
  const mm = String(Math.floor(display / 60)).padStart(2, "0");
  const ss = String(display % 60).padStart(2, "0");
  const roundInfo =
    mode === "emom"
      ? `Minuto ${Math.min(minutes, Math.floor(elapsed / 60) + 1)} de ${minutes}`
      : mode === "tabata"
        ? `Round ${Math.min(8, Math.floor(elapsed / 30) + 1)} de 8 · ${Math.floor(elapsed % 30) < 20 ? "trabalha" : "descansa"}`
        : "";

  function start() {
    baseRef.current = 0;
    startRef.current = Date.now();
    lastBeepRef.current = -1;
    setElapsed(0);
    setRounds(0);
    setReps(0);
    setPhase("prep");
  }

  function togglePause() {
    if (phase === "paused") {
      startRef.current = Date.now();
      setPhase(pausedFromRef.current);
    } else if (phase === "prep" || phase === "run") {
      pausedFromRef.current = phase;
      baseRef.current = elapsed;
      setPhase("paused");
    }
  }

  function finish() {
    const sec = phase === "prep" ? 0 : Math.round(elapsed);
    setPhase("done");
    onFinish({ elapsedSec: sec, rounds, reps, mode });
  }

  /** Anterior/próximo: pula para o intervalo anterior/seguinte
      (minuto no EMOM, round no Tabata, 1 minuto nos demais). */
  function jump(direction: -1 | 1) {
    if (phase !== "run" && phase !== "paused") return;
    const currentInterval = Math.floor(elapsed / intervalSec);
    const target =
      direction === 1
        ? (currentInterval + 1) * intervalSec
        : Math.max(0, (currentInterval - (elapsed % intervalSec < 1 ? 1 : 0)) * intervalSec);
    const clamped =
      mode === "fortime" ? Math.max(0, target) : Math.min(totalSec, target);
    baseRef.current = clamped;
    startRef.current = Date.now();
    lastBeepRef.current = -1;
    setElapsed(clamped);
    beep(direction === 1 ? 990 : 660, 120);
  }

  const running = phase === "run" || phase === "prep";

  return (
    <section aria-label="Timer do treino" className="timer">
      <div className="pill-row" role="tablist" aria-label="Formato do timer">
        {MODES.map(([m, label]) => (
          <button
            key={m}
            role="tab"
            aria-selected={mode === m}
            disabled={running || locked}
            onClick={() => {
              setMode(m);
              setElapsed(0);
              setPhase("idle");
            }}
            className={`pill${mode === m ? " active-light" : ""}`}
          >
            {label}
          </button>
        ))}
        {mode !== "fortime" && mode !== "tabata" && (
          <label className="timer-minutes">
            Minutos
            <input
              aria-label="Minutos do timer"
              type="number"
              min={1}
              max={90}
              value={minutes}
              disabled={running || locked}
              onChange={(e) =>
                setMinutes(Math.max(1, Math.min(90, Number(e.target.value) || 1)))
              }
            />
          </label>
        )}
      </div>

      <p className="timer-clock">
        {mm}:{ss}
      </p>
      <p className="timer-status">
        {phase === "prep"
          ? "Prepare-se…"
          : phase === "done"
            ? "Tempo! Treino concluído."
            : phase === "paused"
              ? "Pausado"
              : roundInfo}
      </p>

      <div className="timer-controls">
        {phase === "idle" || phase === "done" ? (
          <button onClick={start} className="btn btn-accent">
            Iniciar treino
          </button>
        ) : (
          <>
            <button
              onClick={() => jump(-1)}
              className="btn btn-ghost-light btn-sm"
              aria-label={
                mode === "tabata"
                  ? "Round anterior"
                  : mode === "emom"
                    ? "Minuto anterior"
                    : "Voltar 1 minuto"
              }
            >
              ← Anterior
            </button>
            <button onClick={togglePause} className="btn btn-light">
              {phase === "paused" ? "Retomar" : "Pausar"}
            </button>
            <button onClick={finish} className="btn btn-accent">
              Finalizar
            </button>
            <button
              onClick={() => jump(1)}
              className="btn btn-ghost-light btn-sm"
              aria-label={
                mode === "tabata"
                  ? "Próximo round"
                  : mode === "emom"
                    ? "Próximo minuto"
                    : "Avançar 1 minuto"
              }
            >
              Próximo →
            </button>
          </>
        )}
      </div>

      <div className="timer-controls">
        <div className="counter-group" aria-label="Contador de rounds">
          <button
            aria-label="Diminuir rounds"
            onClick={() => setRounds((r) => Math.max(0, r - 1))}
          >
            −
          </button>
          <span className="counter-label">Rounds: {rounds}</span>
          <button aria-label="Contar round" onClick={() => setRounds((r) => r + 1)}>
            +
          </button>
        </div>
        <div className="counter-group" aria-label="Contador de reps">
          <button
            aria-label="Diminuir reps"
            onClick={() => setReps((r) => Math.max(0, r - 1))}
          >
            −
          </button>
          <span className="counter-label">Reps: {reps}</span>
          <button aria-label="Contar rep" onClick={() => setReps((r) => r + 1)}>
            +
          </button>
        </div>
      </div>
    </section>
  );
}
