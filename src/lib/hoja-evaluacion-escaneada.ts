// ─────────────────────────────────────────────────────────────────────────────
// Lectura automática de la HOJA DE EVALUACIÓN F-EC-01 escaneada (manuscrita).
//
// Flujo (pedido 2026-12-16): en la pantalla de evaluación el técnico sube el
// PDF/foto de la hoja llenada a mano → Claude la lee → se precargan los campos
// del formulario digital → el técnico REVISA y corrige → guarda borrador →
// descarga el Word para ver cómo queda → envía a revisión. El archivo escaneado
// queda además en Adjuntos de la OT (etapa Evaluación).
//
// Este archivo NO importa el SDK de Anthropic: define el esquema de lo que se
// lee (compartido por el endpoint) y el MAPEO a las claves de `datos_formulario`
// del formulario digital (ver EvaluacionFormulario.tsx / evaluacion-campos.ts),
// para que también se pueda usar del lado cliente.
//
// Todos los valores se piden como TEXTO ("" si la casilla está vacía): las
// salidas estructuradas toleran mal muchos campos anulables, y así además
// normalizamos aquí la coma decimal que usan los técnicos ("6,505" → 6.505).
// ─────────────────────────────────────────────────────────────────────────────

import { z } from "zod";

// Casillas de MEDIDA de la hoja, con la clave del formulario digital (sin el
// prefijo t1_/t2_/t3_) y cómo se ven en el papel. Se piden como lista de pares
// {campo, valor}: un objeto con todas las casillas hace que la gramática de la
// salida estructurada supere el límite del API ("compiled grammar is too large").
const xy = (k: string, d: string): [string, string][] => [[`${k}_x`, `${d}, primer valor (X)`], [`${k}_y`, `${d}, segundo valor (Y)`]];
export const CAMPOS_MEDIDA_HOJA: [string, string][] = [
  ...[1, 2, 3, 4].flatMap((i) => xy(`cil_a${i}`, `CILINDRO Diámetro Interior A${i}`)),
  ...xy("cil_dsal", "CILINDRO B: Diámetro de Salida"),
  ...xy("cil_dext", "CILINDRO C: Diámetro Exterior"),
  ["cil_lbru", "CILINDRO D: Longitud Bruñido"],
  ["cil_ltot", "CILINDRO E: Longitud Total"],
  ...xy("cil_dojo_f", "CILINDRO F: Diámetro Ojo"),
  ...xy("cil_dint_g", "CILINDRO G: Diámetro Int. Cojinete"),
  ["cil_ancho_ojo", "CILINDRO Ancho de Ojo"],
  ...xy("vas_desp", "VÁSTAGO A: Diámetro Espiga"),
  ...xy("vas_dext_b1", "VÁSTAGO B: Diámetro Vástago (casilla B)"),
  ...xy("vas_dext_b2", "VÁSTAGO Diámetro Vástago casilla C (a la derecha)"),
  ...xy("vas_dext_b3", "VÁSTAGO Diámetro Vástago casilla D (a la derecha)"),
  ["vas_lcro", "VÁSTAGO E: Longitud Cromo"],
  ["vas_ltot", "VÁSTAGO F: Longitud Total"],
  ["vas_long_espiga_g", "VÁSTAGO G: Longitud de Espiga"],
  ...xy("vas_dext_ojo_h", "VÁSTAGO H: Diámetro Ext. Ojo"),
  ...xy("vas_dint_ojo_i", "VÁSTAGO I: Diámetro Int. Ojo"),
  ...xy("vas_dint_j", "VÁSTAGO J: Diámetro Int. Cojinete"),
  ["vas_ancho_ojo", "VÁSTAGO Ancho de Ojo"],
  ["vas_flexion_b", "VÁSTAGO Flexión B"],
  ["vas_flexion_c", "VÁSTAGO Flexión C"],
  ["vas_flexion_d", "VÁSTAGO Flexión D"],
  ["vas_esp_cromo_b", "VÁSTAGO Esp. Cromo B (número en mils)"],
  ["vas_esp_cromo_c", "VÁSTAGO Esp. Cromo C (número en mils)"],
  ["vas_esp_cromo_d", "VÁSTAGO Esp. Cromo D (número en mils)"],
  ["tapa_dext", "TAPA A: Diámetro Exterior"],
  ["tapa_dint", "TAPA B: Diámetro Interior"],
  ["tapa_dsell", "TAPA C: Diámetro Sellado"],
  ["tapa_ltot", "TAPA D: Longitud Total"],
  ["pis_dext", "PISTÓN A: Diámetro Exterior"],
  ["pis_dint", "PISTÓN B: Diámetro Interior"],
  ["pis_ltot", "PISTÓN D: Longitud Total"],
];
const CLAVES_MEDIDA = CAMPOS_MEDIDA_HOJA.map(([k]) => k) as [string, ...string[]];

const SN = z.enum(["SI", "NO", ""]);
const BM = z.enum(["Bueno", "Malo", ""]);

export const HojaEvaluacionLeidaSchema = z.object({
  cabecera: z.object({
    tipo_documento: z.enum(["hoja_cilindro", "otra_hoja", "no_es_hoja"]),
    ot: z.string(),
    sistema_medicion: z.enum(["pulgadas", "milimetrico", ""]),
    fecha_evaluacion: z.string().describe("YYYY-MM-DD o \"\""),
    evaluado_por: z.string(),
  }),
  medidas: z
    .array(z.object({ campo: z.enum(CLAVES_MEDIDA), valor: z.string() }))
    .describe("Solo las casillas de medida que tienen algo escrito"),
  estados: z.object({
    cil_tomas: BM,
    cil_roscada: BM,
    cil_ndt: SN,
    vas_ndt: SN,
    tapa_ndt: SN,
    pis_ndt: SN,
  }),
  textos: z.object({
    cil_resultado: z.string(),
    cil_recomendaciones: z.string(),
    vas_resultado: z.string(),
    vas_recomendaciones: z.string(),
    tapa_resultado: z.string(),
    tapa_recomendaciones: z.string(),
    pis_resultado: z.string(),
    pis_recomendaciones: z.string(),
  }),
  sellos: z.array(z.object({ tipo: z.string(), perfil: z.string(), medidas: z.string(), cantidad: z.string() })),
  dudas: z.array(z.string()),
});

export type HojaEvaluacionLeida = z.infer<typeof HojaEvaluacionLeidaSchema>;

export const PROMPT_LECTURA_HOJA = `Esta es la HOJA DE EVALUACIÓN F-EC-01 de HP&K Inversiones (cilindros hidráulicos), llenada a mano por un técnico y escaneada. Puede tener 1 o 2 páginas (o venir en varios archivos): la página 1 trae cabecera, CILINDRO (BOTELLA) y VÁSTAGO; la página 2 trae TAPA, PISTÓN y la tabla REQUERIMIENTO DE SELLOS.

Transcribe exactamente lo que está escrito, sin inventar ni completar nada.

cabecera: tipo_documento = "hoja_cilindro" si es la hoja F-EC-01 de cilindro (secciones CILINDRO (BOTELLA) y VÁSTAGO); "otra_hoja" si es otra hoja de evaluación (acumulador, rueda, suspensión, freno u otro componente); "no_es_hoja" si no es una hoja de evaluación (informe, foto de la pieza, guía, factura, etc.). Si no es hoja_cilindro, deja vacío lo demás y explica en dudas qué documento es. Además: número de OT, sistema de medición marcado (pulgadas / milimetrico), fecha de evaluación (YYYY-MM-DD) y el nombre de "Evaluado por". "" si no hay.

medidas: una entrada por cada casilla de medida que tenga un número escrito, con el valor copiado tal cual (con su coma o punto decimal). Las casillas con dos valores (X e Y) son dos entradas: el primero va en el campo _x y el segundo en el _y; si tiene uno solo, solo el _x. No incluyas casillas vacías, con raya, con una "X" sola o con texto en lugar de número (eso último anótalo en dudas). Campos:
${CAMPOS_MEDIDA_HOJA.map(([k, d]) => `- ${k}: ${d}`).join("\n")}

estados: Tomas y Est. de roscas del cilindro (Bueno/Malo según lo marcado) y "Pasa a NDT" de cada componente (SI/NO). "" si no está marcado.

textos: RESULTADO y RECOMENDACIONES de cilindro (cil_), vástago (vas_), tapa (tapa_) y pistón (pis_), transcritos completos. Corrige solo la ortografía evidente (tildes, mayúsculas sueltas), sin resumir ni agregar ideas, y quita asteriscos o flechas iniciales. "" si la sección no aparece.

sellos: filas llenas de la tabla REQUERIMIENTO DE SELLOS (vacío si no hay).

dudas: casillas dudosas o ilegibles, números tachados y reescritos (usa el que quedó válido), y cualquier cosa que no encaje en los campos, ej. "VÁSTAGO A: dice 'Roscado'".`;

// ── Mapeo a datos_formulario ────────────────────────────────────────────────

/** "6,505" / "6.505" / " 31,850 " → 6.505 / 31.85. Texto no numérico → null. */
export function parseNumeroHoja(v: string | null | undefined): number | null {
  if (v == null) return null;
  const t = String(v).trim().replace(/\s+/g, "").replace(/mils?$/i, "").replace(",", ".");
  if (!t || !/^-?\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Modelos de evaluación cuyo formulario tiene cilindro + vástago + tapa + pistón con estas claves. */
export const MODELOS_CON_LECTURA_HOJA = new Set(["cil_vastago_simple", "cil_pivotado", "cil_doble_vastago"]);

/**
 * Convierte la hoja leída en claves de `datos_formulario` con el prefijo del
 * modelo (t1/t2/t3). Solo devuelve las claves con valor (las vacías no pisan
 * nada de lo ya cargado).
 */
export function hojaLeidaADatosFormulario(h: HojaEvaluacionLeida, prefijo: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const { campo, valor } of h.medidas) {
    const n = parseNumeroHoja(valor);
    if (n != null) out[`${prefijo}_${campo}`] = n;
  }
  for (const [k, v] of Object.entries({ ...h.estados, ...h.textos })) {
    const t = (v ?? "").trim();
    if (t) out[`${prefijo}_${k}`] = t;
  }
  return out;
}

/** "Requerimiento de sellos: U-SEAL perfil X 82x96 (2); ..." — no hay campos de sellos en el formulario. */
export function textoSellosHoja(h: HojaEvaluacionLeida): string {
  const filas = h.sellos
    .map((s) => [s.tipo, s.perfil, s.medidas].map((x) => x.trim()).filter(Boolean).join(" ") + (s.cantidad.trim() ? ` (${s.cantidad.trim()})` : ""))
    .filter((s) => s.trim());
  return filas.length ? `Requerimiento de sellos: ${filas.join("; ")}` : "";
}

/** Sistema de medición del formulario ("Imperial" / "Metrico") según lo marcado en la hoja. */
export function sistemaMedicionHoja(h: HojaEvaluacionLeida): "Imperial" | "Metrico" | null {
  if (h.cabecera.sistema_medicion === "pulgadas") return "Imperial";
  if (h.cabecera.sistema_medicion === "milimetrico") return "Metrico";
  return null;
}

const ETIQUETAS_EXTRA: Record<string, string> = {
  cil_tomas: "CILINDRO Tomas",
  cil_roscada: "CILINDRO Est. de roscas",
  cil_ndt: "CILINDRO Pasa a NDT",
  vas_ndt: "VÁSTAGO Pasa a NDT",
  tapa_ndt: "TAPA Pasa a NDT",
  pis_ndt: "PISTÓN Pasa a NDT",
  cil_resultado: "CILINDRO Resultado",
  cil_recomendaciones: "CILINDRO Recomendaciones",
  vas_resultado: "VÁSTAGO Resultado",
  vas_recomendaciones: "VÁSTAGO Recomendaciones",
  tapa_resultado: "TAPA Resultado",
  tapa_recomendaciones: "TAPA Recomendaciones",
  pis_resultado: "PISTÓN Resultado",
  pis_recomendaciones: "PISTÓN Recomendaciones",
};
const ETIQUETAS_HOJA: Record<string, string> = { ...Object.fromEntries(CAMPOS_MEDIDA_HOJA), ...ETIQUETAS_EXTRA };

/** Nombre legible de una clave de datos_formulario ("t1_vas_lcro" → "VÁSTAGO E: Longitud Cromo"). */
export function etiquetaCampoHoja(clave: string): string {
  const sinPrefijo = clave.replace(/^t\d+_/, "");
  return ETIQUETAS_HOJA[sinPrefijo] ?? sinPrefijo;
}

/** true si la clave es un texto libre (resultado / recomendaciones). */
export function esTextoHoja(clave: string): boolean {
  return /_(resultado|recomendaciones)$/.test(clave);
}
