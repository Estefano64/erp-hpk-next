// POST /api/ordenes-trabajo/[id]/evaluacion/leer-hoja  { adjunto_ids: number[] }  (o { adjunto_id })
//
// Lee con Claude la hoja de evaluación F-EC-01 escaneada (PDF o foto) que el
// técnico ya subió (uno o varios archivos de la misma hoja) como adjunto de la OT (etapa Evaluación) y devuelve lo
// transcrito, listo para precargar el formulario digital. NO guarda nada en la
// evaluación: el técnico revisa y corrige en pantalla y recién ahí guarda.
//
// Requiere ANTHROPIC_API_KEY en el entorno (Railway / .env).
import { NextResponse, type NextRequest } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { prisma } from "@/lib/prisma";
import { assertOTAccess } from "@/lib/r2-server";
import { readObject } from "@/lib/r2-helpers";
import { parseInt4Safe } from "@/lib/ot-formato";
import { HojaEvaluacionLeidaSchema, PROMPT_LECTURA_HOJA } from "@/lib/hoja-evaluacion-escaneada";

type Params = { params: Promise<{ id: string }> };

// La lectura de 2 páginas manuscritas tarda ~30-90 s.
export const maxDuration = 300;

const IMAGEN_MIME = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params;
  const otId = parseInt4Safe(id) ?? 0;
  const access = await assertOTAccess(req, otId);
  if (!access.ok) return access.response;

  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json(
      { error: "La lectura automática no está configurada (falta ANTHROPIC_API_KEY en el servidor)." },
      { status: 503 },
    );
  }

  // Uno o varios archivos de la MISMA hoja (a veces suben la pág. 1 y la 2 por separado).
  const body = (await req.json().catch(() => ({}))) as { adjunto_id?: unknown; adjunto_ids?: unknown };
  const idsCrudos = Array.isArray(body.adjunto_ids) ? body.adjunto_ids : [body.adjunto_id];
  const ids = idsCrudos.map((v) => (typeof v === "number" ? v : Number(v)));
  if (ids.length === 0 || ids.length > 4 || ids.some((n) => !Number.isInteger(n) || n <= 0)) {
    return NextResponse.json({ error: "adjunto_ids inválido (1 a 4 archivos)" }, { status: 400 });
  }
  const adjuntos = await prisma.otAdjunto.findMany({
    where: { id: { in: ids }, orden_trabajo_id: otId },
    select: { id: true, r2_key: true, tipo_mime: true, nombre_archivo: true },
  });
  if (adjuntos.length !== new Set(ids).size) {
    return NextResponse.json({ error: "Adjunto no encontrado en esta OT" }, { status: 404 });
  }
  adjuntos.sort((x, y) => ids.indexOf(x.id) - ids.indexOf(y.id));

  const archivos: Anthropic.Beta.BetaContentBlockParam[] = [];
  for (const adjunto of adjuntos) {
    const obj = await readObject(adjunto.r2_key);
    if (!obj) return NextResponse.json({ error: `No se pudo leer ${adjunto.nombre_archivo}` }, { status: 502 });
    const nombre = adjunto.nombre_archivo.toLowerCase();
    const mime = (adjunto.tipo_mime || obj.contentType || "").toLowerCase();
    const data = Buffer.from(obj.bytes).toString("base64");
    if (mime === "application/pdf" || nombre.endsWith(".pdf")) {
      archivos.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data } });
    } else if (IMAGEN_MIME.has(mime)) {
      archivos.push({
        type: "image",
        source: { type: "base64", media_type: mime as "image/jpeg" | "image/png" | "image/webp" | "image/gif", data },
      });
    } else {
      return NextResponse.json(
        { error: `Formato no soportado (${adjunto.nombre_archivo}): subí la hoja como PDF o foto (JPG/PNG).` },
        { status: 400 },
      );
    }
  }

  try {
    const client = new Anthropic();
    const response = await client.beta.messages.parse({
      model: "claude-sonnet-5-6",
      max_tokens: 16000,
      output_config: { effort: "high", format: betaZodOutputFormat(HojaEvaluacionLeidaSchema) },
      // Si el modelo declina por un falso positivo de seguridad, el API
      // reintenta solo con otro modelo dentro de la misma llamada.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      messages: [{ role: "user", content: [...archivos, { type: "text", text: PROMPT_LECTURA_HOJA }] }],
    });

    if (response.stop_reason === "refusal") {
      return NextResponse.json({ error: "No se pudo leer la hoja (el modelo la rechazó). Llenala a mano." }, { status: 422 });
    }
    if (response.stop_reason === "max_tokens" || !response.parsed_output) {
      return NextResponse.json({ error: "La lectura quedó incompleta. Probá de nuevo o llenala a mano." }, { status: 502 });
    }
    return NextResponse.json({ data: response.parsed_output });
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) {
      console.error("leer-hoja: ANTHROPIC_API_KEY inválida");
      return NextResponse.json({ error: "La clave de la API de Claude es inválida (revisar ANTHROPIC_API_KEY)." }, { status: 503 });
    }
    if (error instanceof Anthropic.RateLimitError) {
      return NextResponse.json({ error: "Demasiadas lecturas seguidas; esperá un minuto y reintentá." }, { status: 429 });
    }
    if (error instanceof Anthropic.APIError) {
      console.error(`leer-hoja: API error ${error.status}:`, error.message);
      return NextResponse.json({ error: `Error del servicio de lectura (${error.status ?? "?"}).` }, { status: 502 });
    }
    console.error("leer-hoja error:", error);
    return NextResponse.json({ error: "Error al leer la hoja" }, { status: 500 });
  }
}
