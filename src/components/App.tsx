"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import WorkoutTimer, { deriveTimerConfig, type TimerResult } from "./Timer";
import { addDays, fmtDate, mondayOf, todayStr } from "@/lib/dates";
import {
  cachedCrossfitWod,
  deleteWorkout,
  getHome,
  getRanking,
  listSchedule,
  listWorkouts,
  logResult,
  professorHasPassword,
  professorLogin,
  professorSetup,
  refreshCrossfitWod,
  saveWorkout,
  scheduleWorkout,
  unschedule,
  usingSupabase,
  type HomeData,
} from "@/lib/store";
import {
  FORMATS,
  SOURCE_LABEL,
  type RankingRow,
  type ScheduleItem,
  type Workout,
} from "@/lib/types";

function Logo({ large = false }: { large?: boolean }) {
  return (
    <span aria-hidden className={`font-deniz logo${large ? " logo-lg" : ""}`}>
      woD
    </span>
  );
}

/**
 * WOD do CrossFit: somente o treino e as variações.
 * Mesmo se um cache antigo tiver o texto explicativo (Stimulus etc.),
 * ele é cortado na exibição.
 */
function onlyWorkoutAndVariations(text: string): string {
  const lines = text.split("\n");
  const out: string[] = [];
  let skipping = false;
  for (const line of lines) {
    const t = line.trim();
    if (/^(stimulus|scaling)/i.test(t)) {
      skipping = true;
      continue;
    }
    if (/^(intermediate|beginner) option:?$/i.test(t)) skipping = false;
    if (/^(post |compare to)/i.test(t)) skipping = true;
    if (!skipping) out.push(line);
  }
  return out.join("\n").trim();
}

function displayWorkout(w: Workout): Workout {
  if (w.source !== "crossfit_wod") return w;
  return {
    ...w,
    prescription: onlyWorkoutAndVariations(w.prescription),
    notes: onlyWorkoutAndVariations(w.notes),
  };
}

function Prescription({ text, big = false }: { text: string; big?: boolean }) {
  return (
    <div className={`prescription${big ? " big" : ""}`}>
      {text.split("\n").map((line, i) => {
        const isLevel =
          /^(fitness ?level|performance|fitness|beginner|starter|intermediate|rx)\b/i.test(
            line.trim(),
          );
        return (
          <p key={i} className={isLevel ? "level" : undefined}>
            {line || "\u00a0"}
          </p>
        );
      })}
    </div>
  );
}

function formatScore(r: TimerResult): string {
  const mm = Math.floor(r.elapsedSec / 60);
  const ss = String(r.elapsedSec % 60).padStart(2, "0");
  const time = `${mm}:${ss}`;
  if (r.mode === "amrap") {
    if (r.rounds > 0 || r.reps > 0)
      return `${r.rounds} round${r.rounds === 1 ? "" : "s"} + ${r.reps} reps (${time})`;
    return time;
  }
  const extras: string[] = [];
  if (r.rounds > 0) extras.push(`${r.rounds} round${r.rounds === 1 ? "" : "s"}`);
  if (r.reps > 0) extras.push(`${r.reps} reps`);
  return extras.length ? `${time} · ${extras.join(" · ")}` : time;
}

/* ---------- timer flutuante (menu flutuante sobre a tela) ---------- */

function FloatingTimer({
  workout,
  locked = true,
  onFinish,
}: {
  workout: { format: string; prescription: string; timerMinutes?: number; name: string };
  locked?: boolean;
  onFinish: (result: TimerResult) => void;
}) {
  const [open, setOpen] = useState(false);
  const [finished, setFinished] = useState<TimerResult | null>(null);
  const config = deriveTimerConfig(workout);
  const label =
    config.format === "Tabata"
      ? "Tabata · 8 rounds"
      : config.format === "For Time" || config.format === "Chipper"
        ? "For Time"
        : `${config.format} · ${config.minutes} min`;

  return (
    <>
      <button
        className="timer-fab"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
      >
        <span aria-hidden>▶</span> Iniciar treino
        <span className="timer-fab-sub">{label}</span>
      </button>
      {open && (
        <div className="timer-sheet-backdrop" role="presentation">
          <div
            className="timer-sheet"
            role="dialog"
            aria-modal="true"
            aria-label={`Timer do treino ${workout.name}`}
          >
            <div className="flex-between" style={{ marginBottom: "0.75rem" }}>
              <p className="bold">
                {workout.name} · {label}
              </p>
              <button
                className="btn btn-sand btn-sm"
                onClick={() => setOpen(false)}
              >
                Minimizar
              </button>
            </div>
            <WorkoutTimer
              format={config.format}
              initialMinutes={config.minutes}
              locked={locked}
              onFinish={(r) => {
                setFinished(r);
                onFinish(r);
              }}
            />
            {finished && (
              <button
                className="btn btn-accent btn-block"
                style={{ marginTop: "0.75rem" }}
                onClick={() => {
                  setOpen(false);
                  document
                    .getElementById("registrar-resultado")
                    ?.scrollIntoView({ behavior: "smooth", block: "center" });
                }}
              >
                Resultado {formatScore(finished)} — registrar
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}

/* ---------- detalhe do treino + resultado (sem timer no fim da tela) ---------- */

function WorkoutDetail({
  workout: rawWorkout,
  scheduleId,
  points,
  onBack,
  onSaved,
}: {
  workout: Workout;
  scheduleId?: string;
  points?: number;
  onBack: () => void;
  onSaved: () => void;
}) {
  const workout = displayWorkout(rawWorkout);
  const [name, setName] = useState(
    () => localStorage.getItem("wod-student") ?? "",
  );
  // O resultado vem direto do timer flutuante; o aluno não digita.
  const [score, setScore] = useState("");
  const [level, setLevel] = useState("Rx");
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError("Escreva seu nome para registrar.");
      return;
    }
    if (!score) {
      setError("Finalize o timer para o resultado entrar automaticamente.");
      return;
    }
    setError("");
    setSaving(true);
    try {
      await logResult({
        workout,
        scheduleId,
        points,
        studentName: name.trim(),
        score,
        level,
        date: todayStr(),
      });
      localStorage.setItem("wod-student", name.trim());
      setSaved(true);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não consegui salvar.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="stack">
      <button onClick={onBack} className="back-link">
        ← Voltar
      </button>
      <header>
        <p className="detail-meta">
          {SOURCE_LABEL[workout.source] ?? workout.source} · {workout.format}
          {points ? ` · vale ${points} pontos` : ""}
        </p>
        <h2 className="detail-name">{workout.name}</h2>
      </header>

      <section className="card">
        <Prescription text={workout.prescription} big />
        {workout.notes && (
          <div className="notes-block">
            <Prescription text={workout.notes} />
          </div>
        )}
        {workout.sourceUrl && (
          <a
            href={workout.sourceUrl}
            target="_blank"
            rel="noreferrer"
            className="source-link"
          >
            Ver na fonte
          </a>
        )}
      </section>

      <section className="card" id="registrar-resultado" aria-label="Registrar resultado">
        <h3 className="section-title" style={{ fontSize: "1.5rem" }}>
          Registrar resultado
        </h3>
        {saved ? (
          <p className="semibold" style={{ marginTop: "0.5rem", color: "var(--navy)" }}>
            Resultado salvo. Bom treino, {name.trim()}!
          </p>
        ) : (
          <form className="form-grid form-grid-2" style={{ marginTop: "0.75rem" }} onSubmit={submit}>
            <label className="field">
              Seu nome
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex.: Maria"
                autoComplete="name"
              />
            </label>
            <label className="field">
              Resultado (vem do timer)
              <input
                value={score}
                readOnly
                placeholder="Finalize o timer para preencher"
                aria-readonly="true"
              />
            </label>
            <label className="field">
              Nível
              <select value={level} onChange={(e) => setLevel(e.target.value)}>
                <option>Rx</option>
                <option>Intermediário</option>
                <option>Iniciante</option>
                <option>Adaptado</option>
              </select>
            </label>
            <div style={{ display: "flex", alignItems: "flex-end" }}>
              <button type="submit" disabled={saving} className="btn btn-accent btn-block">
                {saving ? "Salvando…" : "Salvar resultado"}
              </button>
            </div>
            {!score && (
              <p className="muted semibold" style={{ fontSize: "0.875rem" }}>
                Toque em “Iniciar treino”, faça o WOD e finalize: o tempo/rounds
                entra aqui sozinho. Você só confirma o nome e envia.
              </p>
            )}
            {error && <p className="error-text">{error}</p>}
          </form>
        )}
      </section>

      <FloatingTimer
        workout={workout}
        locked
        onFinish={(r) => setScore(formatScore(r))}
      />
    </div>
  );
}

function WorkoutCard({
  workout: rawWorkout,
  meta,
  onOpen,
}: {
  workout: Workout;
  meta?: string;
  onOpen: () => void;
}) {
  const workout = displayWorkout(rawWorkout);
  return (
    <button onClick={onOpen} className="workout-card">
      <p className="workout-meta">
        {SOURCE_LABEL[workout.source] ?? workout.source} · {workout.format}
        {meta ? ` · ${meta}` : ""}
      </p>
      <h3 className="workout-name">{workout.name}</h3>
      <p className="workout-preview">{workout.prescription}</p>
    </button>
  );
}

/* ---------- gerador estilo SmartWOD ---------- */

const MOVEMENTS: Record<string, string[]> = {
  "Peso corporal": ["burpees", "air squats", "push-ups", "sit-ups", "lunges", "mountain climbers", "jumping jacks", "plank shoulder taps"],
  Halteres: ["DB thrusters", "DB snatches", "DB deadlifts", "DB push press", "DB goblet squats", "DB renegade rows", "DB box step-overs"],
  Barra: ["thrusters", "power cleans", "deadlifts", "front squats", "push jerks", "overhead squats", "hang power snatches"],
  Kettlebell: ["KB swings", "KB goblet squats", "KB deadlifts", "KB snatches", "KB Turkish get-ups", "KB farmer carry (40 m)"],
  Ginástica: ["pull-ups", "toes-to-bar", "handstand push-ups", "ring dips", "box jumps", "double unders", "rope climbs"],
  Cardio: ["400 m run", "500 m row", "12 cal bike", "200 m run", "15 cal ski", "50 double unders"],
};

function generateWorkout(format: string, equipment: string[], minutes: number): string {
  const pool = equipment.flatMap((e) => MOVEMENTS[e] ?? []);
  const picks: string[] = [];
  const copy = [...pool];
  while (picks.length < 3 && copy.length) {
    const i = Math.floor(Math.random() * copy.length);
    picks.push(copy.splice(i, 1)[0] ?? "");
  }
  const reps = () => [8, 10, 12, 15, 20][Math.floor(Math.random() * 5)] ?? 10;
  const lines = picks.map((m) =>
    /run|row|cal|carry|double/.test(m) ? m : `${reps()} ${m}`,
  );
  if (format === "AMRAP") return `AMRAP ${minutes} minutos:\n${lines.join("\n")}`;
  if (format === "EMOM")
    return `EMOM ${minutes} minutos:\n${lines.map((l, i) => `Minuto ${i + 1}: ${l}`).join("\n")}\nRepita o ciclo até o fim.`;
  if (format === "Tabata")
    return `Tabata (8 rounds de 20s on / 10s off):\n${lines.join("\n")}\nAlterne os movimentos a cada round.`;
  if (format === "Chipper")
    return `For time (chipper):\n${lines.map((l) => l.replace(/^\d+/, (n) => String(Number(n) * 3))).join("\n")}`;
  return `${[3, 4, 5][Math.floor(Math.random() * 3)]} rounds for time:\n${lines.join("\n")}`;
}

function Generator({
  password,
  onSaved,
}: {
  password: string;
  onSaved: () => void;
}) {
  const [format, setFormat] = useState("AMRAP");
  const [minutes, setMinutes] = useState(12);
  const [equipment, setEquipment] = useState<string[]>(["Peso corporal", "Halteres"]);
  const [generated, setGenerated] = useState("");
  const [message, setMessage] = useState("");
  const toggle = (e: string) =>
    setEquipment((prev) => (prev.includes(e) ? prev.filter((x) => x !== e) : [...prev, e]));

  async function saveGenerated() {
    try {
      const w = await saveWorkout(password, {
        name: `${format} gerado · ${minutes} min`,
        format,
        prescription: generated,
        notes: `Gerado no woD · equipamento: ${equipment.join(", ")}`,
        timerMinutes: format === "For Time" || format === "Tabata" ? 0 : minutes,
      });
      setMessage(`Treino “${w.name}” salvo em Meus treinos (Montar).`);
      onSaved();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Não consegui salvar.");
    }
  }

  return (
    <main className="stack">
      <div>
        <h2 className="page-title">Gerador de WOD</h2>
        <p className="muted semibold">
          No estilo SmartWOD: escolha o formato e o equipamento que você tem.
        </p>
      </div>
      <div className="pill-row" aria-label="Formato">
        {["AMRAP", "EMOM", "For Time", "Tabata", "Chipper"].map((f) => (
          <button
            key={f}
            aria-pressed={format === f}
            onClick={() => setFormat(f)}
            className={`pill${format === f ? " active-navy" : ""}`}
          >
            {f}
          </button>
        ))}
        <label className="bold" style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "0.875rem" }}>
          Minutos
          <input
            aria-label="Minutos do treino gerado"
            type="number"
            min={4}
            max={40}
            value={minutes}
            onChange={(e) => setMinutes(Math.max(4, Math.min(40, Number(e.target.value) || 12)))}
            style={{ width: "4rem", borderRadius: "0.75rem", border: "1px solid var(--border)", background: "var(--surface)", padding: "0.25rem 0.5rem", textAlign: "center", fontWeight: 700, minHeight: "2.5rem" }}
          />
        </label>
      </div>
      <fieldset style={{ border: "none", margin: 0, padding: 0 }}>
        <legend className="bold" style={{ fontSize: "0.875rem", marginBottom: "0.5rem" }}>
          Equipamento disponível
        </legend>
        <div className="pill-row">
          {Object.keys(MOVEMENTS).map((e) => (
            <button
              key={e}
              aria-pressed={equipment.includes(e)}
              onClick={() => toggle(e)}
              className={`pill${equipment.includes(e) ? " active-accent" : ""}`}
            >
              {e}
            </button>
          ))}
        </div>
      </fieldset>
      <button
        disabled={equipment.length === 0}
        onClick={() => {
          setGenerated(generateWorkout(format, equipment, minutes));
          setMessage("");
        }}
        className="btn btn-accent btn-block"
        style={{ padding: "1rem 1.5rem", fontSize: "1.125rem" }}
      >
        Gerar treino
      </button>
      {equipment.length === 0 && (
        <p className="error-text">Escolha pelo menos um equipamento.</p>
      )}
      {message && <p className="notice">{message}</p>}
      {generated && (
        <section className="card" aria-label="Treino gerado">
          <Prescription text={generated} big />
          <button
            className="btn btn-navy"
            style={{ marginTop: "1rem" }}
            onClick={saveGenerated}
          >
            Salvar como treino do professor
          </button>
          <FloatingTimer
            workout={{
              name: `${format} gerado`,
              format,
              prescription: generated,
              timerMinutes: minutes,
            }}
            locked={false}
            onFinish={() => undefined}
          />
        </section>
      )}
    </main>
  );
}

/* ---------- ranking ---------- */

function Ranking({ reloadKey }: { reloadKey: number }) {
  const [rows, setRows] = useState<RankingRow[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    getRanking()
      .then((r) => alive && setRows(r))
      .catch((e) => alive && setError(e instanceof Error ? e.message : "Erro ao carregar."));
    return () => {
      alive = false;
    };
  }, [reloadKey]);

  return (
    <main className="stack-sm">
      <h2 className="page-title">Ranking</h2>
      {rows === null && !error && <p className="semibold">Carregando…</p>}
      {error && <p className="error-text">{error}</p>}
      {rows !== null && rows.length === 0 && (
        <p className="muted semibold">
          Ainda ninguém pontuou. Complete o treino liberado do dia e registre seu resultado.
        </p>
      )}
      <ol className="plain">
        {(rows ?? []).map((r, i) => (
          <li key={r.studentName} className="ranking-item">
            <span className={`ranking-pos${i === 0 ? " first" : ""}`}>{i + 1}º</span>
            <div>
              <p className="bold" style={{ fontSize: "1.125rem" }}>{r.studentName}</p>
              <p className="muted semibold" style={{ fontSize: "0.875rem" }}>
                {r.workouts} treino{r.workouts === 1 ? "" : "s"} registrado{r.workouts === 1 ? "" : "s"}
              </p>
            </div>
            <span className="ranking-points">
              {r.points}
              <small> pts</small>
            </span>
          </li>
        ))}
      </ol>
    </main>
  );
}

/* ---------- biblioteca (professor) ---------- */

function useWorkouts(source: string, reloadKey: number) {
  const [workouts, setWorkouts] = useState<Workout[] | null>(null);
  useEffect(() => {
    let alive = true;
    setWorkouts(null);
    listWorkouts(source)
      .then((w) => alive && setWorkouts(w))
      .catch(() => alive && setWorkouts([]));
    return () => {
      alive = false;
    };
  }, [source, reloadKey]);
  return workouts;
}

function Library({
  reloadKey,
  onOpen,
}: {
  reloadKey: number;
  onOpen: (w: Workout) => void;
}) {
  const [source, setSource] = useState("hero");
  const [search, setSearch] = useState("");
  const [format, setFormat] = useState("");
  const [visible, setVisible] = useState(60);
  const workouts = useWorkouts(source, reloadKey);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (workouts ?? []).filter(
      (w) =>
        (!q ||
          w.name.toLowerCase().includes(q) ||
          w.prescription.toLowerCase().includes(q) ||
          w.notes.toLowerCase().includes(q)) &&
        (!format || w.format === format),
    );
  }, [workouts, search, format]);

  return (
    <main className="stack">
      <h2 className="page-title">Biblioteca de treinos</h2>
      <div className="pill-row" role="tablist" aria-label="Fonte dos treinos">
        {(
          [
            ["hero", "Hero WODs"],
            ["smartwod", "SmartWOD"],
            ["wodgenerator", "WOD Generator"],
            ["professor", "Do professor"],
            ["crossfit_wod", "WOD CrossFit"],
          ] as [string, string][]
        ).map(([s, label]) => (
          <button
            key={s}
            role="tab"
            aria-selected={source === s}
            onClick={() => {
              setSource(s);
              setVisible(60);
            }}
            className={`pill${source === s ? " active-navy" : ""}`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="form-grid form-grid-2">
        <label className="field">
          Buscar por nome, movimento ou categoria
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setVisible(60);
            }}
            placeholder="Ex.: Murph, kettlebell, dupla"
          />
        </label>
        <label className="field">
          Formato
          <select value={format} onChange={(e) => setFormat(e.target.value)}>
            <option value="">Todos os formatos</option>
            {FORMATS.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </label>
      </div>
      {workouts === null && <p className="semibold">Carregando treinos…</p>}
      {workouts !== null && (
        <p className="muted bold" style={{ fontSize: "0.875rem" }}>
          {filtered.length} treino{filtered.length === 1 ? "" : "s"}
          {search.trim() || format ? " no filtro" : " nesta fonte"}
        </p>
      )}
      {workouts !== null && filtered.length === 0 && (
        <p className="muted semibold">Nenhum treino encontrado aqui.</p>
      )}
      <div className="grid-2">
        {filtered.slice(0, visible).map((w) => (
          <WorkoutCard key={w.id} workout={w} onOpen={() => onOpen(w)} />
        ))}
      </div>
      {filtered.length > visible && (
        <button onClick={() => setVisible((v) => v + 60)} className="btn btn-outline btn-block">
          Mostrar mais ({filtered.length - visible} restantes)
        </button>
      )}
    </main>
  );
}

/* ---------- professor ---------- */

type ProfView = "montar" | "biblioteca" | "gerador";

function Professor({
  reloadKey,
  bump,
  onOpen,
}: {
  reloadKey: number;
  bump: () => void;
  onOpen: (w: Workout) => void;
}) {
  const [view, setView] = useState<ProfView>("montar");
  const [password, setPassword] = useState(
    () => sessionStorage.getItem("wod-prof") ?? "",
  );
  const [authed, setAuthed] = useState(() =>
    Boolean(sessionStorage.getItem("wod-prof")),
  );
  const [hasPassword, setHasPassword] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    professorHasPassword()
      .then(setHasPassword)
      .catch(() => setHasPassword(false));
  }, [reloadKey]);

  async function login(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 4) {
      setError("A senha precisa de pelo menos 4 caracteres.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (hasPassword === false) await professorSetup(password);
      else await professorLogin(password);
      sessionStorage.setItem("wod-prof", password);
      setAuthed(true);
      bump();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não consegui entrar.");
    } finally {
      setBusy(false);
    }
  }

  if (!authed) {
    return (
      <main className="login-wrap stack">
        <div className="login-logo">
          <Logo large />
        </div>
        <h2 className="page-title" style={{ color: "var(--navy)", textAlign: "center" }}>
          Área do professor
        </h2>
        <p className="muted semibold" style={{ textAlign: "center" }}>
          {hasPassword === false
            ? "Primeiro acesso: crie a senha do professor para montar e liberar treinos."
            : "Entre com a senha do professor para montar e liberar treinos."}
        </p>
        <form className="form-grid" onSubmit={login}>
          <label className="field">
            Senha do professor
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
            />
          </label>
          {error && <p className="error-text">{error}</p>}
          <button type="submit" disabled={busy} className="btn btn-navy btn-block">
            {hasPassword === false ? "Criar senha e entrar" : "Entrar"}
          </button>
        </form>
      </main>
    );
  }

  return (
    <div className="stack">
      <nav aria-label="Área do professor" className="pill-row">
        {(
          [
            ["montar", "Montar"],
            ["biblioteca", "Biblioteca"],
            ["gerador", "Gerador"],
          ] as [ProfView, string][]
        ).map(([v, label]) => (
          <button
            key={v}
            aria-current={view === v ? "page" : undefined}
            onClick={() => setView(v)}
            className={`pill${view === v ? " active-navy" : ""}`}
            style={{ padding: "0.625rem 1.25rem" }}
          >
            {label}
          </button>
        ))}
      </nav>
      {view === "biblioteca" ? (
        <Library reloadKey={reloadKey} onOpen={onOpen} />
      ) : view === "gerador" ? (
        <Generator password={password} onSaved={bump} />
      ) : (
        <ProfessorHome
          password={password}
          reloadKey={reloadKey}
          bump={bump}
          onOpen={onOpen}
          onLogout={() => {
            sessionStorage.removeItem("wod-prof");
            setAuthed(false);
            setPassword("");
            setView("montar");
          }}
        />
      )}
    </div>
  );
}

function ProfessorHome({
  password,
  reloadKey,
  bump,
  onOpen,
  onLogout,
}: {
  password: string;
  reloadKey: number;
  bump: () => void;
  onOpen: (w: Workout) => void;
  onLogout: () => void;
}) {
  const today = todayStr();
  const [weekStart, setWeekStart] = useState(() => mondayOf(today));
  const [editing, setEditing] = useState<Workout | null>(null);
  const [name, setName] = useState("");
  const [format, setFormat] = useState("For Time");
  const [timerMinutes, setTimerMinutes] = useState(0);
  const [prescription, setPrescription] = useState("");
  const [notes, setNotes] = useState("");
  const [releaseDate, setReleaseDate] = useState(today);
  const [releasePoints, setReleasePoints] = useState(100);
  const [releaseMinutes, setReleaseMinutes] = useState(0);
  const [pickSource, setPickSource] = useState("professor");
  const [pickSearch, setPickSearch] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const [week, setWeek] = useState<ScheduleItem[]>([]);
  useEffect(() => {
    let alive = true;
    listSchedule(weekStart, addDays(weekStart, 6))
      .then((items) => alive && setWeek(items))
      .catch(() => alive && setWeek([]));
    return () => {
      alive = false;
    };
  }, [weekStart, reloadKey]);

  const mine = useWorkouts("professor", reloadKey);
  const pick = useWorkouts(pickSource, reloadKey);

  const byDay = useMemo(() => {
    const map = new Map<string, ScheduleItem[]>();
    for (const item of week) {
      map.set(item.date, [...(map.get(item.date) ?? []), item]);
    }
    return map;
  }, [week]);

  const pickQ = pickSearch.trim().toLowerCase();
  const pickFiltered = (pick ?? [])
    .filter(
      (w) =>
        !pickQ ||
        w.name.toLowerCase().includes(pickQ) ||
        w.prescription.toLowerCase().includes(pickQ) ||
        w.notes.toLowerCase().includes(pickQ),
    )
    .slice(0, 30);

  function fail(err: unknown, fallback: string) {
    setError(err instanceof Error ? err.message : fallback);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !prescription.trim()) {
      setError("Dê um nome e escreva a prescrição do treino.");
      return;
    }
    setBusy(true);
    try {
      const w = await saveWorkout(password, {
        id: editing?.id,
        name: name.trim(),
        format,
        prescription: prescription.trim(),
        notes: notes.trim(),
        timerMinutes,
      });
      setMessage(`Treino “${w.name}” salvo.`);
      setError("");
      setEditing(null);
      setName("");
      setPrescription("");
      setNotes("");
      setTimerMinutes(0);
      bump();
    } catch (err) {
      fail(err, "Não consegui salvar.");
    } finally {
      setBusy(false);
    }
  }

  async function release(workout: Workout) {
    setBusy(true);
    try {
      const snapshot: Workout =
        releaseMinutes > 0
          ? { ...workout, timerMinutes: releaseMinutes }
          : workout;
      await scheduleWorkout(password, snapshot, releaseDate, releasePoints);
      setMessage(
        `Treino liberado para ${fmtDate(releaseDate)} valendo ${releasePoints} pontos.`,
      );
      setError("");
      bump();
    } catch (err) {
      fail(err, "Não consegui liberar.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="stack" style={{ gap: "2rem" }}>
      <div className="flex-between">
        <h2 className="page-title" style={{ color: "var(--navy)" }}>
          Professor
        </h2>
        <button onClick={onLogout} className="text-link" style={{ marginLeft: "auto" }}>
          Sair
        </button>
      </div>
      {message && <p className="notice">{message}</p>}
      {error && <p className="error-text" style={{ fontSize: "1rem" }}>{error}</p>}

      <section aria-label="Montar treino" className="stack-sm">
        <h3 className="section-title">
          {editing ? `Editar: ${editing.name}` : "Montar treino"}
        </h3>
        <form className="form-grid" onSubmit={save}>
          <div className="form-grid form-grid-2">
            <label className="field">
              Nome do treino
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex.: Pernas de aço"
              />
            </label>
            <label className="field">
              Formato
              <select value={format} onChange={(e) => setFormat(e.target.value)}>
                {FORMATS.map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
            </label>
          </div>
          <label className="field">
            Duração do timer em minutos (0 = automática pela prescrição)
            <input
              type="number"
              min={0}
              max={90}
              value={timerMinutes}
              onChange={(e) =>
                setTimerMinutes(Math.max(0, Math.min(90, Number(e.target.value) || 0)))
              }
            />
          </label>
          <label className="field">
            Prescrição (uma linha por movimento)
            <textarea
              value={prescription}
              onChange={(e) => setPrescription(e.target.value)}
              rows={7}
              placeholder={"5 rounds for time:\n12 deadlifts\n9 hang power cleans\n6 push jerks\n♀ 47 kg · ♂ 70 kg"}
            />
          </label>
          <label className="field">
            Observações para o aluno (opcional)
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              placeholder="Estímulo, adaptações, cargas sugeridas…"
            />
          </label>
          <div className="pill-row">
            <button type="submit" disabled={busy} className="btn btn-navy">
              {editing ? "Salvar alterações" : "Salvar treino"}
            </button>
            {editing && (
              <button
                type="button"
                onClick={() => {
                  setEditing(null);
                  setName("");
                  setPrescription("");
                  setNotes("");
                  setTimerMinutes(0);
                }}
                className="btn btn-outline"
              >
                Cancelar edição
              </button>
            )}
          </div>
        </form>

        {(mine ?? []).length > 0 && (
          <div className="grid-2">
            {(mine ?? []).map((w) => (
              <div key={w.id} className="card" style={{ padding: "1rem" }}>
                <p className="workout-meta" style={{ color: "var(--navy)" }}>
                  {w.format}
                  {w.timerMinutes ? ` · timer ${w.timerMinutes} min` : ""}
                </p>
                <h4 className="workout-name" style={{ fontSize: "1.875rem" }}>{w.name}</h4>
                <p className="workout-preview" style={{ WebkitLineClamp: 2 }}>
                  {w.prescription}
                </p>
                <div className="pill-row" style={{ marginTop: "0.75rem" }}>
                  <button onClick={() => onOpen(w)} className="btn btn-sand btn-sm">
                    Ver
                  </button>
                  <button
                    onClick={() => {
                      setEditing(w);
                      setName(w.name);
                      setFormat(w.format);
                      setPrescription(w.prescription);
                      setNotes(w.notes);
                      setTimerMinutes(w.timerMinutes || 0);
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                    className="btn btn-sand btn-sm"
                  >
                    Editar
                  </button>
                  <button
                    onClick={() => release(w)}
                    disabled={busy}
                    className="btn btn-accent btn-sm"
                  >
                    Liberar
                  </button>
                  <button
                    onClick={async () => {
                      try {
                        await deleteWorkout(password, w.id);
                        bump();
                      } catch (err) {
                        fail(err, "Não consegui excluir.");
                      }
                    }}
                    className="btn btn-danger-outline btn-sm"
                  >
                    Excluir
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section aria-label="Liberar treino da biblioteca" className="stack-sm">
        <h3 className="section-title">Liberar para os alunos</h3>
        <div className="form-grid form-grid-2">
          <label className="field">
            Data
            <input
              type="date"
              value={releaseDate}
              onChange={(e) => setReleaseDate(e.target.value)}
            />
          </label>
          <label className="field">
            Pontos ao concluir
            <input
              type="number"
              value={releasePoints}
              onChange={(e) => setReleasePoints(Math.max(0, Number(e.target.value) || 0))}
            />
          </label>
          <label className="field">
            Duração do timer em minutos (0 = a do treino)
            <input
              type="number"
              min={0}
              max={90}
              value={releaseMinutes}
              onChange={(e) =>
                setReleaseMinutes(Math.max(0, Math.min(90, Number(e.target.value) || 0)))
              }
            />
          </label>
        </div>
        <div className="pill-row" aria-label="Fonte para liberar">
          {(
            [
              ["professor", "Meus treinos"],
              ["hero", "Hero WODs"],
              ["smartwod", "SmartWOD"],
              ["wodgenerator", "WOD Generator"],
              ["crossfit_wod", "WOD CrossFit"],
            ] as [string, string][]
          ).map(([s, label]) => (
            <button
              key={s}
              aria-pressed={pickSource === s}
              onClick={() => setPickSource(s)}
              className={`pill${pickSource === s ? " active-navy" : ""}`}
            >
              {label}
            </button>
          ))}
        </div>
        <label className="field">
          Buscar treino para liberar
          <input
            value={pickSearch}
            onChange={(e) => setPickSearch(e.target.value)}
            placeholder="Ex.: Murph"
          />
        </label>
        <div className="stack-sm">
          {pickFiltered.map((w) => (
            <div key={w.id} className="release-row">
              <div className="grow">
                <p className="release-name">{w.name}</p>
                <p className="muted semibold" style={{ fontSize: "0.875rem" }}>
                  {SOURCE_LABEL[w.source]} · {w.format}
                </p>
              </div>
              <button
                onClick={() => release(w)}
                disabled={busy}
                className="btn btn-accent btn-sm"
                style={{ marginLeft: "auto", flexShrink: 0 }}
              >
                Liberar em {fmtDate(releaseDate)}
              </button>
            </div>
          ))}
          {pick !== null && pickFiltered.length === 0 && (
            <p className="muted semibold">Nenhum treino encontrado.</p>
          )}
        </div>
      </section>

      <section aria-label="Semana liberada" className="stack-sm">
        <div className="flex-between">
          <h3 className="section-title">Semana</h3>
          <div className="spacer">
            <button
              onClick={() => setWeekStart(addDays(weekStart, -7))}
              className="btn btn-outline btn-sm"
            >
              ← Anterior
            </button>
            <button
              onClick={() => setWeekStart(addDays(weekStart, 7))}
              className="btn btn-outline btn-sm"
            >
              Próxima →
            </button>
          </div>
        </div>
        <div className="grid-2">
          {Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)).map((date) => (
            <div key={date} className={`day-card${date === today ? " today" : ""}`}>
              <p className="day-title">
                {fmtDate(date)}
                {date === today ? " · hoje" : ""}
              </p>
              {(byDay.get(date) ?? []).length === 0 ? (
                <p className="muted semibold" style={{ fontSize: "0.875rem" }}>
                  Dia sem treino liberado.
                </p>
              ) : (
                (byDay.get(date) ?? []).map((item) => (
                  <div key={item.scheduleId} style={{ marginTop: "0.5rem" }}>
                    <p className="bold">
                      {item.workout.name}{" "}
                      <span className="muted" style={{ fontSize: "0.875rem" }}>
                        · {item.points} pts
                        {item.doneBy.length ? ` · feito por ${item.doneBy.join(", ")}` : ""}
                      </span>
                    </p>
                    <button
                      className="text-link accent"
                      onClick={async () => {
                        try {
                          await unschedule(password, item.scheduleId);
                          bump();
                        } catch (err) {
                          fail(err, "Não consegui remover.");
                        }
                      }}
                    >
                      Remover deste dia
                    </button>
                  </div>
                ))
              )}
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}

/* ---------- ícones linha fina (estilo Instagram) ---------- */

function IconTreinos() {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M6.5 6.5v11M3.5 9v6M17.5 6.5v11M20.5 9v6M6.5 12h11" />
    </svg>
  );
}

function IconRanking() {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4Z" />
      <path d="M7 6H4.5a2.5 2.5 0 0 0 2.6 4.9M17 6h2.5a2.5 2.5 0 0 1-2.6 4.9" />
    </svg>
  );
}

/* ---------- app ---------- */

type Tab = "treinos" | "ranking" | "professor";

export default function App() {
  const [tab, setTab] = useState<Tab>("treinos");
  const [open, setOpen] = useState<{
    workout: Workout;
    scheduleId?: string;
    points?: number;
  } | null>(null);
  const [home, setHome] = useState<HomeData | null>(null);
  const [homeError, setHomeError] = useState("");
  const [wodMessage, setWodMessage] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const today = todayStr();

  const bump = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    let alive = true;
    getHome(today)
      .then((h) => {
        if (!alive) return;
        setHome(h);
        setHomeError("");
        // Sem WOD em cache/banco: busca o de hoje uma vez ao abrir.
        if (!h.crossfitWod) {
          refreshCrossfitWod().then((r) => {
            if (alive && r.workout) {
              setHome((prev) => (prev ? { ...prev, crossfitWod: r.workout } : prev));
            }
          });
        }
      })
      .catch((e) => {
        if (!alive) return;
        setHomeError(
          e instanceof Error ? e.message : "Não consegui carregar o treino.",
        );
        setHome({
          scheduled: [],
          crossfitWod: cachedCrossfitWod(),
          recentResults: [],
        });
      });
    return () => {
      alive = false;
    };
  }, [today, reloadKey]);

  async function refreshWod() {
    setRefreshing(true);
    const r = await refreshCrossfitWod();
    setRefreshing(false);
    setWodMessage(r.ok ? "" : r.message);
    if (r.workout) {
      setHome((prev) => (prev ? { ...prev, crossfitWod: r.workout } : prev));
    }
  }

  const openWorkout = (workout: Workout, scheduleId?: string, points?: number) =>
    setOpen({ workout, scheduleId, points });

  return (
    <div className="shell">
      <header className="header">
        <Logo />
        <div>
          <p className="wordmark">
            wo<span className="d">D</span>
          </p>
          <p className="header-sub">{fmtDate(today)} · treino do dia</p>
        </div>
        <button
          onClick={() => {
            setOpen(null);
            setTab("professor");
          }}
          className="header-link"
        >
          Área do professor
        </button>
      </header>

      {open ? (
        <WorkoutDetail
          workout={open.workout}
          scheduleId={open.scheduleId}
          points={open.points}
          onBack={() => setOpen(null)}
          onSaved={bump}
        />
      ) : tab === "treinos" ? (
        <main className="stack">
          {home === null && <p className="semibold">Carregando o treino…</p>}
          {homeError && <p className="error-text">{homeError}</p>}
          {home && (
            <>
              <section aria-label="Treino liberado de hoje" className="stack-sm">
                <h2 className="section-title">Treino de hoje</h2>
                {home.scheduled.length === 0 ? (
                  <div className="card">
                    <p className="semibold" style={{ fontSize: "1.125rem" }}>
                      Nenhum treino liberado para hoje ainda.
                    </p>
                    <p className="muted">
                      Enquanto isso, faça o WOD do CrossFit abaixo.
                    </p>
                  </div>
                ) : (
                  home.scheduled.map((s) => (
                    <WorkoutCard
                      key={s.scheduleId}
                      workout={s.workout}
                      meta={`${s.points} pontos${s.doneBy.length ? ` · feito por ${s.doneBy.join(", ")}` : ""}`}
                      onOpen={() => openWorkout(s.workout, s.scheduleId, s.points)}
                    />
                  ))
                )}
              </section>

              <section aria-label="WOD do dia do CrossFit" className="stack-sm">
                <div className="flex-between">
                  <h2 className="section-title">WOD do CrossFit</h2>
                  <button
                    onClick={refreshWod}
                    disabled={refreshing}
                    className="btn btn-deep btn-sm"
                    style={{ marginLeft: "auto" }}
                  >
                    {refreshing ? "Buscando…" : "Atualizar"}
                  </button>
                </div>
                {wodMessage && <p className="error-text">{wodMessage}</p>}
                {home.crossfitWod ? (
                  <WorkoutCard
                    workout={home.crossfitWod}
                    meta={
                      home.crossfitWod.wodDate
                        ? fmtDate(home.crossfitWod.wodDate)
                        : undefined
                    }
                    onOpen={() => home.crossfitWod && openWorkout(home.crossfitWod)}
                  />
                ) : (
                  <p className="muted semibold">
                    Toque em Atualizar para buscar o WOD oficial de hoje.
                  </p>
                )}
              </section>

              {home.recentResults.length > 0 && (
                <section aria-label="Resultados recentes" className="stack-sm">
                  <h2 className="section-title">Quem já treinou</h2>
                  {home.recentResults.map((r) => (
                    <p key={r.id} className="result-row">
                      {r.studentName} · {r.workoutName}
                      {r.score ? ` · ${r.score}` : ""} · {r.level} · {fmtDate(r.date)}
                    </p>
                  ))}
                </section>
              )}

              {!usingSupabase && (
                <p className="muted semibold" style={{ fontSize: "0.8125rem" }}>
                  Modo local: os dados ficam neste aparelho. Configure o Supabase
                  para valer entre aparelhos (ver README).
                </p>
              )}
            </>
          )}
        </main>
      ) : tab === "ranking" ? (
        <Ranking reloadKey={reloadKey} />
      ) : (
        <Professor
          reloadKey={reloadKey}
          bump={bump}
          onOpen={(w) => openWorkout(w)}
        />
      )}

      <nav aria-label="Navegação" className="bottom-nav">
        <div className="bottom-nav-inner">
          {(
            [
              ["treinos", "Treinos", <IconTreinos key="t" />],
              ["ranking", "Ranking", <IconRanking key="r" />],
            ] as [Tab, string, React.ReactNode][]
          ).map(([t, label, icon]) => (
            <button
              key={t}
              aria-current={tab === t && !open ? "page" : undefined}
              onClick={() => {
                setOpen(null);
                setTab(t);
              }}
              className={tab === t && !open ? "active" : undefined}
            >
              {icon}
              <span>{label}</span>
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}
