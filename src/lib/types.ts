export type WorkoutSource =
  | "hero"
  | "smartwod"
  | "wodgenerator"
  | "professor"
  | "crossfit_wod";

export interface Workout {
  id: string;
  source: WorkoutSource | string;
  name: string;
  format: string;
  prescription: string;
  notes: string;
  sourceUrl: string;
  wodDate: string;
  /** Duração do timer em minutos definida pelo professor (0 = automática). */
  timerMinutes: number;
}

export interface ScheduleItem {
  scheduleId: string;
  date: string;
  points: number;
  note: string;
  workout: Workout;
  doneBy: string[];
}

export interface RecentResult {
  id: string;
  studentName: string;
  workoutName: string;
  score: string;
  level: string;
  date: string;
}

export interface RankingRow {
  studentName: string;
  points: number;
  workouts: number;
}

export const FORMATS = [
  "For Time",
  "AMRAP",
  "EMOM",
  "Tabata",
  "Chipper",
  "For Load",
  "Intervalado",
];

export const SOURCE_LABEL: Record<string, string> = {
  hero: "Hero WOD",
  smartwod: "SmartWOD",
  crossfit_wod: "WOD CrossFit",
  professor: "Do professor",
  wodgenerator: "WOD Generator",
};
