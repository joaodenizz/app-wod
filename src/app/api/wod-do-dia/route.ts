import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * WOD do dia oficial do crossfit.com, buscado no servidor.
 *
 * Só devolve o treino e as variações (Intermediate/Beginner option).
 * O texto explicativo (Stimulus and Strategy, artigos etc.) é descartado
 * já no parsing e nunca chega ao app.
 *
 * Fallback: se a fonte falhar ou mudar de formato, responde ok:false e o
 * cliente mantém o último WOD salvo em cache.
 */

interface ParsedWod {
  date: string;
  name: string;
  prescription: string;
  notes: string;
}

function htmlToLines(html: string): string[] {
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h1|h2|h3|h4|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, "\n")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

const VARIATION_RE = /^(Intermediate|Beginner) option:?$/i;
const END_RE =
  /^(Post |Compare to|Rest Day|Resources:?|CrossFit's Workout|Find a Gym|Getting Started|Month|Year|Search|©|Stimulus)/i;

/** Junta quebras vindas de spans do HTML ("450\n-meter", "♀\n55\n-lb"). */
function tidy(text: string): string {
  return text
    .replace(/\n-/g, "-")
    .replace(/(♀|♂)\n/g, "$1 ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function parseCrossFitWod(html: string): ParsedWod | null {
  const lines = htmlToLines(html);
  const idx = lines.findIndex((l) =>
    /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday) \d{6}$/.test(l),
  );
  if (idx < 0) return null;
  const header = lines[idx] ?? "";
  const code = header.slice(-6);
  const date = `20${code.slice(0, 2)}-${code.slice(2, 4)}-${code.slice(4, 6)}`;

  let i = idx + 1;
  if (lines[i] === header) i += 1;

  // 1) Só o treino: até começar qualquer seção de texto/variação.
  const prescription: string[] = [];
  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (
      VARIATION_RE.test(line) ||
      /^(Post |Stimulus|Scaling)/i.test(line)
    ) {
      break;
    }
    prescription.push(line);
    i += 1;
  }
  if (prescription.length === 0) return null;

  // 2) Só as variações. Stimulus/artigos são pulados por completo:
  //    nada entra em notes fora de Intermediate/Beginner option.
  const notes: string[] = [];
  let inVariation = false;
  while (i < lines.length && notes.length < 80) {
    const line = lines[i] ?? "";
    if (VARIATION_RE.test(line)) {
      inVariation = true;
      notes.push("", `${line.replace(/:$/, "")}:`);
    } else if (/^(Stimulus|Scaling)/i.test(line)) {
      inVariation = false; // texto explicativo: fora
    } else if (END_RE.test(line) && !VARIATION_RE.test(line)) {
      if (/^(Post |Compare to)/i.test(line)) {
        inVariation = false;
      } else {
        break;
      }
    } else if (inVariation) {
      notes.push(line);
    }
    i += 1;
  }

  const weekday = header.split(" ")[0] ?? "";
  return {
    date,
    name: `WOD CrossFit — ${weekday} ${code.slice(4, 6)}/${code.slice(2, 4)}`,
    prescription: tidy(prescription.join("\n")),
    notes: tidy(notes.join("\n")),
  };
}

export async function GET() {
  try {
    const res = await fetch("https://www.crossfit.com/workout", {
      headers: { "user-agent": "Mozilla/5.0" },
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`crossfit.com respondeu ${res.status}`);
    const wod = parseCrossFitWod(await res.text());
    if (!wod) {
      return NextResponse.json({
        ok: false,
        message: "Não consegui ler o WOD de hoje no crossfit.com agora.",
      });
    }
    return NextResponse.json({
      ok: true,
      workout: {
        id: `crossfit-wod:${wod.date}`,
        source: "crossfit_wod",
        name: wod.name,
        format: "For Time",
        prescription: wod.prescription,
        notes: wod.notes,
        sourceUrl: "https://www.crossfit.com/workout",
        wodDate: wod.date,
        timerMinutes: 0,
      },
    });
  } catch {
    return NextResponse.json({
      ok: false,
      message: "Não consegui buscar o WOD de hoje agora. Tente de novo.",
    });
  }
}
