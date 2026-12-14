import heroJson from "@/data/hero.json";
import smartwodJson from "@/data/smartwod.json";
import wodgeneratorJson from "@/data/wodgenerator.json";
import type { Workout, WorkoutSource } from "./types";

/**
 * Biblioteca estática importada de src/data/{hero,smartwod,wodgenerator}.json.
 * Cada arquivo é um array de treinos. Campos aceitos por item (o primeiro
 * que existir vence), para tolerar variações da exportação:
 *   name|title, format|type, prescription|description|workout|text,
 *   notes, url|sourceUrl|source_url, key|id|externalKey
 * Arquivo vazio ([]) = fonte ainda sem treinos; basta substituir o JSON
 * e fazer novo deploy, nenhum código muda.
 */

type RawItem = Record<string, unknown>;

function str(item: RawItem, fields: string[]): string {
  for (const f of fields) {
    const v = item[f];
    if (typeof v === "string" && v.trim()) return v;
    if (typeof v === "number") return String(v);
  }
  return "";
}

function normalize(raw: unknown, source: WorkoutSource): Workout[] {
  if (!Array.isArray(raw)) return [];
  const out: Workout[] = [];
  raw.forEach((entry, i) => {
    if (!entry || typeof entry !== "object") return;
    const item = entry as RawItem;
    const name = str(item, ["name", "title"]);
    const prescription = str(item, [
      "prescription",
      "description",
      "workout",
      "text",
    ]);
    if (!name && !prescription) return;
    const key = str(item, ["key", "id", "externalKey", "external_key"]);
    out.push({
      id: key ? `${source}:${key}` : `${source}:${i}-${name.toLowerCase()}`,
      source,
      name: name || "Treino",
      format: str(item, ["format", "type"]) || "For Time",
      prescription,
      notes: str(item, ["notes", "note"]),
      sourceUrl: str(item, ["url", "sourceUrl", "source_url"]),
      wodDate: str(item, ["wodDate", "wod_date", "date"]),
      timerMinutes: Number(
        item.timerMinutes ?? item.timer_minutes ?? item.durationMinutes ?? item.minutes ?? 0,
      ) || 0,
    });
  });
  return out.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

export const LIBRARY: Record<string, Workout[]> = {
  hero: normalize(heroJson, "hero"),
  smartwod: normalize(smartwodJson, "smartwod"),
  wodgenerator: normalize(wodgeneratorJson, "wodgenerator"),
};

export const LIBRARY_COUNTS = {
  hero: LIBRARY.hero.length,
  smartwod: LIBRARY.smartwod.length,
  wodgenerator: LIBRARY.wodgenerator.length,
};
