import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { LIBRARY } from "./library";
import type {
  RankingRow,
  RecentResult,
  ScheduleItem,
  Workout,
} from "./types";

/**
 * Camada de dados do woD.
 *
 * - Com NEXT_PUBLIC_SUPABASE_URL + NEXT_PUBLIC_SUPABASE_ANON_KEY: usa o
 *   Supabase (tabelas wod_*), dados valem entre aparelhos.
 * - Sem as variáveis: fallback completo em localStorage (só neste aparelho).
 *
 * A biblioteca (hero/smartwod/wodgenerator) é estática, vem dos JSONs em
 * src/data. Ao liberar um treino, guardamos um snapshot dele na agenda,
 * então qualquer treino da biblioteca pode ser liberado sem existir no banco.
 */

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

export const usingSupabase = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

let client: SupabaseClient | null = null;
function supabase(): SupabaseClient {
  if (!client) client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  return client;
}

/* ---------------- senha do professor (hash) ---------------- */

export async function hashPassword(password: string): Promise<string> {
  const data = new TextEncoder().encode(`wod:${password}`);
  if (globalThis.crypto?.subtle) {
    const digest = await crypto.subtle.digest("SHA-256", data);
    return [...new Uint8Array(digest)]
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  // Contexto sem crypto.subtle (http fora de localhost): hash simples,
  // só para não guardar a senha em texto puro no fallback local.
  let h1 = 0x811c9dc5;
  for (const byte of data) {
    h1 ^= byte;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
  }
  return `fnv:${h1.toString(16)}`;
}

/* ---------------- fallback localStorage ---------------- */

interface LocalSchedule {
  id: string;
  date: string;
  points: number;
  note: string;
  workout: Workout;
}

interface LocalResult {
  id: string;
  workoutId: string;
  workoutName: string;
  scheduleId: string | null;
  studentName: string;
  score: string;
  level: string;
  points: number;
  date: string;
  createdAt: number;
}

interface LocalDb {
  workouts: Workout[]; // treinos do professor
  schedule: LocalSchedule[];
  results: LocalResult[];
  settings: Record<string, string>;
}

const DB_KEY = "wod-db-v1";
const WOD_CACHE_KEY = "wod-crossfit-cache-v1";

function loadDb(): LocalDb {
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalDb>;
      return {
        workouts: parsed.workouts ?? [],
        schedule: parsed.schedule ?? [],
        results: parsed.results ?? [],
        settings: parsed.settings ?? {},
      };
    }
  } catch {
    /* banco local corrompido: começa vazio */
  }
  return { workouts: [], schedule: [], results: [], settings: {} };
}

function saveDb(db: LocalDb) {
  localStorage.setItem(DB_KEY, JSON.stringify(db));
}

function uid(): string {
  return typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/* ---------------- WOD do CrossFit (cache local) ---------------- */

export function cachedCrossfitWod(): Workout | null {
  try {
    const raw = localStorage.getItem(WOD_CACHE_KEY);
    return raw ? (JSON.parse(raw) as Workout) : null;
  } catch {
    return null;
  }
}

function cacheCrossfitWod(w: Workout) {
  try {
    localStorage.setItem(WOD_CACHE_KEY, JSON.stringify(w));
  } catch {
    /* sem espaço: segue sem cache */
  }
}

/**
 * Busca o WOD do dia na rota do servidor (/api/wod-do-dia), que lê o
 * crossfit.com. Se falhar, devolve o último WOD em cache (fallback).
 */
export async function refreshCrossfitWod(): Promise<{
  ok: boolean;
  workout: Workout | null;
  message: string;
}> {
  try {
    const res = await fetch("/api/wod-do-dia", { cache: "no-store" });
    const data = (await res.json()) as {
      ok: boolean;
      workout?: Workout;
      message?: string;
    };
    if (data.ok && data.workout) {
      cacheCrossfitWod(data.workout);
      if (usingSupabase) {
        // Espelha no banco para os outros aparelhos verem sem buscar de novo.
        await supabase()
          .from("wod_workouts")
          .upsert(
            {
              source: "crossfit_wod",
              name: data.workout.name,
              format: data.workout.format,
              prescription: data.workout.prescription,
              notes: data.workout.notes,
              source_url: data.workout.sourceUrl,
              wod_date: data.workout.wodDate || null,
              external_key: `crossfit-wod:${data.workout.wodDate}`,
              updated_at: new Date().toISOString(),
            },
            { onConflict: "external_key" },
          )
          .then(
            () => undefined,
            () => undefined,
          );
      }
      return { ok: true, workout: data.workout, message: "WOD atualizado." };
    }
    return {
      ok: false,
      workout: cachedCrossfitWod(),
      message:
        data.message ??
        "Não consegui ler o WOD de hoje no crossfit.com agora.",
    };
  } catch {
    return {
      ok: false,
      workout: cachedCrossfitWod(),
      message: "Não consegui buscar o WOD de hoje agora. Tente de novo.",
    };
  }
}

async function latestCrossfitWod(): Promise<Workout | null> {
  if (usingSupabase) {
    const { data } = await supabase()
      .from("wod_workouts")
      .select("*")
      .eq("source", "crossfit_wod")
      .order("wod_date", { ascending: false })
      .limit(1);
    if (data?.[0]) {
      const w = rowToWorkout(data[0]);
      cacheCrossfitWod(w);
      return w;
    }
  }
  return cachedCrossfitWod();
}

/* ---------------- conversão de linhas do Supabase ---------------- */

function rowToWorkout(row: Record<string, unknown>): Workout {
  return {
    id: String(row.id ?? ""),
    source: String(row.source ?? "professor"),
    name: String(row.name ?? ""),
    format: String(row.format ?? "For Time"),
    prescription: String(row.prescription ?? ""),
    notes: String(row.notes ?? ""),
    sourceUrl: String(row.source_url ?? ""),
    wodDate: row.wod_date ? String(row.wod_date).slice(0, 10) : "",
    timerMinutes: Number(row.timer_minutes ?? 0) || 0,
  };
}

/* ---------------- leitura: home, biblioteca, semana, ranking ---------------- */

export interface HomeData {
  scheduled: ScheduleItem[];
  crossfitWod: Workout | null;
  recentResults: RecentResult[];
}

export async function getHome(date: string): Promise<HomeData> {
  const [scheduled, crossfitWod, recentResults] = await Promise.all([
    listSchedule(date, date),
    latestCrossfitWod(),
    recentResultsList(),
  ]);
  return { scheduled, crossfitWod, recentResults };
}

async function recentResultsList(): Promise<RecentResult[]> {
  if (usingSupabase) {
    const { data, error } = await supabase()
      .from("wod_results")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(8);
    if (error) throw new Error(error.message);
    return (data ?? []).map((r) => ({
      id: String(r.id),
      studentName: String(r.student_name ?? ""),
      workoutName: String(r.workout_name ?? ""),
      score: String(r.score ?? ""),
      level: String(r.level ?? ""),
      date: String(r.date ?? "").slice(0, 10),
    }));
  }
  return [...loadDb().results]
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 8)
    .map((r) => ({
      id: r.id,
      studentName: r.studentName,
      workoutName: r.workoutName,
      score: r.score,
      level: r.level,
      date: r.date,
    }));
}

export async function listWorkouts(source: string): Promise<Workout[]> {
  if (source === "hero" || source === "smartwod" || source === "wodgenerator") {
    return LIBRARY[source] ?? [];
  }
  if (source === "crossfit_wod") {
    const wod = await latestCrossfitWod();
    return wod ? [wod] : [];
  }
  // professor
  if (usingSupabase) {
    const { data, error } = await supabase()
      .from("wod_workouts")
      .select("*")
      .eq("source", "professor")
      .order("name", { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? []).map(rowToWorkout);
  }
  return [...loadDb().workouts].sort((a, b) =>
    a.name.localeCompare(b.name, "pt-BR"),
  );
}

export async function listSchedule(
  from: string,
  to: string,
): Promise<ScheduleItem[]> {
  if (usingSupabase) {
    const sb = supabase();
    const { data, error } = await sb
      .from("wod_schedule")
      .select("*")
      .gte("date", from)
      .lte("date", to)
      .order("date", { ascending: true })
      .order("created_at", { ascending: true });
    if (error) throw new Error(error.message);
    const rows = data ?? [];
    const ids = rows.map((r) => r.id);
    const doneBy = new Map<string, string[]>();
    if (ids.length) {
      const { data: results } = await sb
        .from("wod_results")
        .select("schedule_id, student_name")
        .in("schedule_id", ids);
      for (const r of results ?? []) {
        const key = String(r.schedule_id);
        doneBy.set(key, [...(doneBy.get(key) ?? []), String(r.student_name)]);
      }
    }
    return rows.map((r) => ({
      scheduleId: String(r.id),
      date: String(r.date).slice(0, 10),
      points: Number(r.points ?? 100),
      note: String(r.note ?? ""),
      workout: { timerMinutes: 0, ...(r.workout_snapshot as Partial<Workout>) } as Workout,
      doneBy: doneBy.get(String(r.id)) ?? [],
    }));
  }
  const db = loadDb();
  return db.schedule
    .filter((s) => s.date >= from && s.date <= to)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((s) => ({
      scheduleId: s.id,
      date: s.date,
      points: s.points,
      note: s.note,
      workout: { timerMinutes: 0, ...(s.workout as Partial<Workout>) } as Workout,
      doneBy: db.results
        .filter((r) => r.scheduleId === s.id)
        .map((r) => r.studentName),
    }));
}

export async function getRanking(): Promise<RankingRow[]> {
  let rows: { studentName: string; points: number }[] = [];
  if (usingSupabase) {
    const { data, error } = await supabase()
      .from("wod_results")
      .select("student_name, points")
      .limit(5000);
    if (error) throw new Error(error.message);
    rows = (data ?? []).map((r) => ({
      studentName: String(r.student_name ?? ""),
      points: Number(r.points ?? 0),
    }));
  } else {
    rows = loadDb().results.map((r) => ({
      studentName: r.studentName,
      points: r.points,
    }));
  }
  const byName = new Map<string, RankingRow>();
  for (const r of rows) {
    const cur = byName.get(r.studentName) ?? {
      studentName: r.studentName,
      points: 0,
      workouts: 0,
    };
    cur.points += r.points;
    cur.workouts += 1;
    byName.set(r.studentName, cur);
  }
  return [...byName.values()]
    .sort((a, b) => b.points - a.points || b.workouts - a.workouts)
    .slice(0, 50);
}

/* ---------------- professor: senha ---------------- */

export async function professorHasPassword(): Promise<boolean> {
  if (usingSupabase) {
    const { data } = await supabase()
      .from("wod_settings")
      .select("key")
      .eq("key", "professor_password")
      .limit(1);
    return Boolean(data?.length);
  }
  return Boolean(loadDb().settings["professor_password"]);
}

async function storedPasswordHash(): Promise<string | null> {
  if (usingSupabase) {
    const { data } = await supabase()
      .from("wod_settings")
      .select("value")
      .eq("key", "professor_password")
      .limit(1);
    return data?.[0] ? String(data[0].value) : null;
  }
  return loadDb().settings["professor_password"] ?? null;
}

export async function professorSetup(password: string): Promise<void> {
  if (await professorHasPassword()) {
    throw new Error("A senha do professor já existe. Entre com ela.");
  }
  const hash = await hashPassword(password);
  if (usingSupabase) {
    const { error } = await supabase()
      .from("wod_settings")
      .insert({ key: "professor_password", value: hash });
    if (error) throw new Error(error.message);
    return;
  }
  const db = loadDb();
  db.settings["professor_password"] = hash;
  saveDb(db);
}

export async function professorLogin(password: string): Promise<void> {
  const stored = await storedPasswordHash();
  if (!stored) throw new Error("Crie a senha do professor no primeiro acesso.");
  if ((await hashPassword(password)) !== stored) {
    throw new Error("Senha do professor incorreta.");
  }
}

async function requireProfessor(password: string): Promise<void> {
  await professorLogin(password);
}

/* ---------------- professor: montar / editar / excluir ---------------- */

export async function saveWorkout(
  password: string,
  input: {
    id?: string;
    name: string;
    format: string;
    prescription: string;
    notes: string;
    timerMinutes: number;
  },
): Promise<Workout> {
  await requireProfessor(password);
  if (usingSupabase) {
    const sb = supabase();
    const payload = {
      source: "professor",
      name: input.name,
      format: input.format,
      prescription: input.prescription,
      notes: input.notes,
      timer_minutes: input.timerMinutes || 0,
      updated_at: new Date().toISOString(),
    };
    if (input.id) {
      const { data, error } = await sb
        .from("wod_workouts")
        .update(payload)
        .eq("id", input.id)
        .eq("source", "professor")
        .select()
        .limit(1);
      if (error) throw new Error(error.message);
      if (!data?.[0]) throw new Error("Treino não encontrado para edição.");
      return rowToWorkout(data[0]);
    }
    const { data, error } = await sb
      .from("wod_workouts")
      .insert(payload)
      .select()
      .limit(1);
    if (error) throw new Error(error.message);
    return rowToWorkout(data[0]);
  }
  const db = loadDb();
  if (input.id) {
    const idx = db.workouts.findIndex((w) => w.id === input.id);
    if (idx < 0) throw new Error("Treino não encontrado para edição.");
    db.workouts[idx] = { ...db.workouts[idx], ...input, id: input.id } as Workout;
    saveDb(db);
    return db.workouts[idx];
  }
  const workout: Workout = {
    id: uid(),
    source: "professor",
    name: input.name,
    format: input.format,
    prescription: input.prescription,
    notes: input.notes,
    sourceUrl: "",
    wodDate: "",
    timerMinutes: input.timerMinutes || 0,
  };
  db.workouts.push(workout);
  saveDb(db);
  return workout;
}

export async function deleteWorkout(
  password: string,
  id: string,
): Promise<void> {
  await requireProfessor(password);
  if (usingSupabase) {
    const sb = supabase();
    // Liberações guardam snapshot; removemos as do treino excluído,
    // como no espaço original.
    const { data: items } = await sb
      .from("wod_schedule")
      .select("id, workout_snapshot");
    const toRemove = (items ?? [])
      .filter(
        (r) =>
          (r.workout_snapshot as Workout | null)?.id === id &&
          (r.workout_snapshot as Workout | null)?.source === "professor",
      )
      .map((r) => r.id);
    if (toRemove.length) {
      await sb.from("wod_schedule").delete().in("id", toRemove);
    }
    const { error } = await sb
      .from("wod_workouts")
      .delete()
      .eq("id", id)
      .eq("source", "professor");
    if (error) throw new Error(error.message);
    return;
  }
  const db = loadDb();
  db.workouts = db.workouts.filter((w) => w.id !== id);
  db.schedule = db.schedule.filter(
    (s) => !(s.workout.id === id && s.workout.source === "professor"),
  );
  saveDb(db);
}

/* ---------------- professor: liberar / remover da agenda ---------------- */

export async function scheduleWorkout(
  password: string,
  workout: Workout,
  date: string,
  points: number,
): Promise<void> {
  await requireProfessor(password);
  if (usingSupabase) {
    const { error } = await supabase()
      .from("wod_schedule")
      .insert({ workout_snapshot: workout, date, points, note: "" });
    if (error) throw new Error(error.message);
    return;
  }
  const db = loadDb();
  db.schedule.push({ id: uid(), date, points, note: "", workout });
  saveDb(db);
}

export async function unschedule(
  password: string,
  scheduleId: string,
): Promise<void> {
  await requireProfessor(password);
  if (usingSupabase) {
    const { error } = await supabase()
      .from("wod_schedule")
      .delete()
      .eq("id", scheduleId);
    if (error) throw new Error(error.message);
    return;
  }
  const db = loadDb();
  db.schedule = db.schedule.filter((s) => s.id !== scheduleId);
  saveDb(db);
}

/* ---------------- aluno: registrar resultado ---------------- */

export async function logResult(input: {
  workout: Workout;
  scheduleId?: string;
  points?: number;
  studentName: string;
  score: string;
  level: string;
  date: string;
}): Promise<{ points: number }> {
  const points = input.scheduleId ? (input.points ?? 0) : 0;
  if (usingSupabase) {
    const scheduleId =
      input.scheduleId && /^[0-9a-f-]{36}$/i.test(input.scheduleId)
        ? input.scheduleId
        : null;
    const { error } = await supabase().from("wod_results").insert({
      workout_id: input.workout.id,
      workout_name: input.workout.name,
      schedule_id: scheduleId,
      student_name: input.studentName,
      score: input.score,
      level: input.level,
      points,
      date: input.date,
    });
    if (error) throw new Error(error.message);
    return { points };
  }
  const db = loadDb();
  db.results.push({
    id: uid(),
    workoutId: input.workout.id,
    workoutName: input.workout.name,
    scheduleId: input.scheduleId ?? null,
    studentName: input.studentName,
    score: input.score,
    level: input.level,
    points,
    date: input.date,
    createdAt: Date.now(),
  });
  saveDb(db);
  return { points };
}
