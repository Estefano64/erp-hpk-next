// Medidas de vástago para los servicios de CROMADO (requerimientos SER).
//
// El proveedor de cromado necesita el diámetro del vástago y la longitud a
// cromar. Esas medidas ya las toma el técnico en la hoja de evaluación
// (sección Vástago: B1-B3 en X/Y y "Longitud Cromo (E)"), así que se copian
// a las OBSERVACIONES del SER como una línea etiquetada ("Medidas
// evaluación: ...") para que logística las vea en el requerimiento. La línea
// se reemplaza (no se duplica) cada vez que se re-sincroniza; el resto del
// texto de observaciones no se toca.
//
// Módulo PURO y client-safe. La lectura de la BD vive en
// ./medidas-cromado-server.

export interface MedidasCromado {
  /** Lecturas de diámetro del vástago (B1-B3, X/Y) que tengan valor. */
  diametro_min: number | null;
  diametro_max: number | null;
  /** Longitud de cromo (E). */
  longitud_cromo: number | null;
  /** "mm" | "in" según el sistema de medición de la evaluación. */
  unidad: string;
  evaluacion_id: number;
  /**
   * Cilindro TELESCÓPICO: medidas de cada etapa (cuerpo intermedio). Si hay
   * etapas, cada SER de cromado es UNA pieza (vástago, etapa 1, etapa 2...) y
   * lleva solo su medida — ver asignarPiezasCromado (2026-12-03).
   */
  etapas?: EtapaCromado[];
  /** La evaluación es de un cilindro telescópico (tenga o no etapas medidas). */
  telescopico?: boolean;
}

export interface EtapaCromado {
  n: number;
  /** Ø cromo (C) de la etapa, si se anotó. */
  dcro: number | null;
  /** Ø exterior (B): se usa si el Ø cromo está vacío. */
  dext: number | null;
  /** Longitud cromo (D). */
  lcro: number | null;
}

/** Una pieza a cromar con su medida, lista para escribir. */
export interface PiezaCromado {
  nombre: string; // "Vástago" | "Etapa 1" | ...
  texto: string | null; // "Ø 6.998 in · L. cromo 44.500 in"
}

/** ¿El SER es un servicio de cromado? Se detecta por la descripción. */
export function esServicioCromado(tipoCodigo: string | null | undefined, descripcion: string | null | undefined): boolean {
  // (?<!mi): "micrometro" también contiene "crom" (SER de calibración de
  // micrómetro en OI003126-103 se tomaba por cromado y pedía la pieza).
  return tipoCodigo === "SER" && /(?<!mi)crom/i.test(descripcion ?? "");
}

function fmt(n: number, unidad: string): string {
  return n.toFixed(unidad === "in" ? 3 : 2);
}

/**
 * Texto corto con las medidas, ej. "Ø vástago 69.92 mm · L. cromo 730.00 mm".
 * Si las lecturas de diámetro difieren se muestra el rango (69.90–69.92).
 * null si no hay ninguna medida.
 */
export function textoMedidasCromado(m: MedidasCromado | null | undefined): string | null {
  if (!m) return null;
  const partes: string[] = [];
  if (m.diametro_min != null && m.diametro_max != null) {
    const d = m.diametro_min === m.diametro_max
      ? fmt(m.diametro_min, m.unidad)
      : `${fmt(m.diametro_min, m.unidad)}–${fmt(m.diametro_max, m.unidad)}`;
    partes.push(`Ø vástago ${d} ${m.unidad}`);
  }
  if (m.longitud_cromo != null) partes.push(`L. cromo ${fmt(m.longitud_cromo, m.unidad)} ${m.unidad}`);
  return partes.length ? partes.join(" · ") : null;
}

/**
 * Bloqueo al enviar a aprobación (pedido 2026-12-03): un SER de cromado tiene
 * que llevar alguna medida (cualquier número) en la descripción o en las
 * observaciones; las dos le llegan a logística en Requerimientos (columna
 * Descripción y "Coment. del solicitante"). Sirve también la línea automática
 * "Medidas evaluación: ...".
 */
export function faltaMedidaCromado(r: { tipo_codigo?: string | null; descripcion?: string | null; observaciones?: string | null }): boolean {
  if (!esServicioCromado(r.tipo_codigo, r.descripcion)) return false;
  return !/\d/.test(`${r.descripcion ?? ""} ${r.observaciones ?? ""}`);
}

/**
 * Bloqueo al enviar a aprobación (pedido 2026-12-16): la DESCRIPCIÓN de un SER
 * de cromado tiene que decir qué pieza es — "SVC Cromado Vástago" o
 * "SVC Cromado Cuerpo Intermedio 1/2…" (también "CI 1", "Etapa 2"). Ya no vale
 * aclararlo en observaciones: logística tiene que verlo en la descripción.
 */
export function faltaPiezaCromado(r: { tipo_codigo?: string | null; descripcion?: string | null }): boolean {
  if (!esServicioCromado(r.tipo_codigo, r.descripcion)) return false;
  return piezaIndicada(r.descripcion, null) == null;
}

/** Mensaje de error para los SER de cromado que no dicen la pieza. */
export function mensajeFaltaPiezaCromado(items: { descripcion?: string | null; item_req?: number | null }[]): string {
  const lista = items.slice(0, 5).map((i) => `ítem ${i.item_req ?? "?"} "${(i.descripcion ?? "").slice(0, 40)}"`).join(", ");
  const mas = items.length > 5 ? ` y ${items.length - 5} más` : "";
  return `Indicá qué pieza se croma en la descripción de ${items.length} servicio(s): ${lista}${mas}. ` +
    "Elegí \"SVC Cromado Vástago\" o \"SVC Cromado Cuerpo Intermedio 1\" (2, 3…) del catálogo.";
}

/** Mensaje de error para los SER de cromado sin medida. */
export function mensajeFaltaMedidaCromado(items: { descripcion?: string | null; item_req?: number | null }[]): string {
  const lista = items.slice(0, 5).map((i) => `ítem ${i.item_req ?? "?"} "${(i.descripcion ?? "").slice(0, 40)}"`).join(", ");
  const mas = items.length > 5 ? ` y ${items.length - 5} más` : "";
  return `Falta la medida en ${items.length} servicio(s) de cromado: ${lista}${mas}. ` +
    "Escribí el Ø y la longitud a cromar en la descripción u observaciones (ej. \"Vástago Ø 70 x 1730 mm\").";
}

/** Etiqueta de la línea que se escribe en observaciones. */
export const PREFIJO_LINEA_MEDIDAS = "Medidas evaluación:";

/**
 * Observaciones con la línea de medidas puesta (reemplaza la anterior si
 * existe, si no la agrega al final). Sin medidas → devuelve las mismas
 * observaciones (no borra una línea previa: puede haberla editado alguien).
 */
export function observacionesConMedidas(
  obs: string | null | undefined,
  m: MedidasCromado | null | undefined,
  descripcion?: string | null,
): string | null {
  // Telescópico: la medida depende de qué pieza es cada SER; la reparte el
  // servidor al guardar (asignarPiezasCromado). Acá no se pone nada.
  if (m?.telescopico) return obs ?? null;
  // Las medidas de acá son del VÁSTAGO: un cromado de cuerpo intermedio no
  // las lleva (antes "SVC Cromado CI" recibía el Ø del vástago, 2026-12-16).
  if (piezaIndicada(descripcion, null)?.startsWith("Etapa")) return obs ?? null;
  const texto = textoMedidasCromado(m);
  if (!texto) return obs ?? null;
  return observacionesConLinea(obs, `${PREFIJO_LINEA_MEDIDAS} ${texto}`);
}

/** Pone/reemplaza la línea "Medidas evaluación..." (con o sin pieza). */
export function observacionesConLinea(obs: string | null | undefined, linea: string): string {
  const actual = obs ?? "";
  const lineas = actual.split(/\r?\n/);
  const idx = lineas.findIndex((l) => esLineaMedidas(l));
  if (idx >= 0) lineas[idx] = linea;
  else if (actual.trim()) lineas.push(linea);
  else return linea;
  return lineas.join("\n");
}

const RAIZ_LINEA = "Medidas evaluación";
function esLineaMedidas(l: string): boolean {
  return l.trim().startsWith(RAIZ_LINEA);
}

// ── Telescópicos ─────────────────────────────────────────────────────────
// Regla del taller: 2 SER de cromado = vástago + etapa 1; 3 = vástago +
// etapa 1 + etapa 2 (y así). Los SER se llaman igual, así que se reparten en
// orden; si el texto del SER ya dice la pieza ("Vástago", "Cuerpo intermedio
// 2", "C1"...), se respeta.

/** Piezas del cilindro con su medida: [Vástago, Etapa 1, Etapa 2, ...]. */
export function piezasCromado(m: MedidasCromado): PiezaCromado[] {
  const u = m.unidad;
  const vas: string[] = [];
  if (m.diametro_min != null && m.diametro_max != null) {
    vas.push(`Ø ${m.diametro_min === m.diametro_max ? fmt(m.diametro_min, u) : `${fmt(m.diametro_min, u)}–${fmt(m.diametro_max, u)}`} ${u}`);
  }
  if (m.longitud_cromo != null) vas.push(`L. cromo ${fmt(m.longitud_cromo, u)} ${u}`);
  const out: PiezaCromado[] = [{ nombre: "Vástago", texto: vas.length ? vas.join(" · ") : null }];
  for (const e of [...(m.etapas ?? [])].sort((a, b) => a.n - b.n)) {
    const p: string[] = [];
    if (e.dcro != null && !diametroCromoCreible(e.dcro, e.dext)) {
      // Número imposible (ej. OT 418626: 40.375 = la longitud, anotada en la
      // casilla del Ø cromo de una pieza de Ø 10.5"). No se copia: se avisa
      // para que corrijan la hoja; al guardarla la línea se actualiza sola.
      p.push(`Ø cromo: revisar evaluación (se anotó ${fmt(e.dcro, u)} ${u})`);
      if (e.dext != null) p.push(`Ø ext. ${fmt(e.dext, u)} ${u}`);
    } else if (e.dcro != null) p.push(`Ø cromo ${fmt(e.dcro, u)} ${u}`);
    else if (e.dext != null) p.push(`Ø ${fmt(e.dext, u)} ${u} (Ø ext.)`);
    if (e.lcro != null) p.push(`L. cromo ${fmt(e.lcro, u)} ${u}`);
    out.push({ nombre: `Etapa ${e.n}`, texto: p.length ? p.join(" · ") : null });
  }
  return out;
}

/**
 * ¿El Ø cromo (C) anotado es creíble? La superficie cromada de un cuerpo
 * intermedio ES su exterior, así que C tiene que parecerse al Ø exterior (B)
 * de la misma pieza (±20%). Sin B no hay con qué comparar: se acepta.
 */
export function diametroCromoCreible(dcro: number, dext: number | null): boolean {
  if (dext == null || dext <= 0) return true;
  return dcro >= dext * 0.8 && dcro <= dext * 1.2;
}

/** Pieza que el texto del SER ya indica (sin contar la línea automática). */
export function piezaIndicada(descripcion: string | null | undefined, observaciones: string | null | undefined): string | null {
  const t = `${descripcion ?? ""}\n${(observaciones ?? "").split(/\r?\n/).filter((l) => !esLineaMedidas(l)).join("\n")}`
    .normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const m = t.match(/(?:cuerpo\s*intermedio|etapa|\bci|\bc)\s*-?\s*([1-9])\b/);
  if (m) return `Etapa ${m[1]}`;
  if (/cuerpo\s*intermedio|\bci\b/.test(t)) return "Etapa 1";
  if (/vastago/.test(t.replace(/svc\s*cromado/g, ""))) return "Vástago";
  return null;
}

/**
 * Reparte las piezas entre los SER de cromado de la OT (ordenados como se
 * crearon). Primero los que ya dicen su pieza; el resto, en orden, con las
 * piezas que quedan. Devuelve id del SER → pieza (o null si sobran SER).
 */
export function asignarPiezasCromado(
  sers: { id: number; descripcion?: string | null; observaciones?: string | null }[],
  piezas: PiezaCromado[],
): Map<number, PiezaCromado | null> {
  // Solo las piezas que corresponden a la cantidad de SER (2 → vástago + etapa 1).
  const disponibles = piezas.slice(0, Math.max(sers.length, 1));
  const out = new Map<number, PiezaCromado | null>();
  const usadas = new Set<string>();
  for (const s of sers) {
    const n = piezaIndicada(s.descripcion, s.observaciones);
    const p = n ? piezas.find((x) => x.nombre === n) : undefined;
    if (p && !usadas.has(p.nombre)) { out.set(s.id, p); usadas.add(p.nombre); }
  }
  const resto = disponibles.filter((p) => !usadas.has(p.nombre));
  for (const s of sers) {
    if (out.has(s.id)) continue;
    const p = resto.shift() ?? null;
    out.set(s.id, p);
  }
  return out;
}

/** Línea de observaciones para una pieza de telescópico. */
export function lineaPiezaCromado(p: PiezaCromado): string | null {
  return p.texto ? `${RAIZ_LINEA} (${p.nombre}): ${p.texto}` : null;
}

/**
 * Sugerencia para el texto de la OC a partir de la línea automática de las
 * observaciones del SER. Ej. "Vástago Ø 6.998 x L 44.500 in". null si no hay.
 */
export function sugerenciaOCCromado(observaciones: string | null | undefined): string | null {
  const l = (observaciones ?? "").split(/\r?\n/).find(esLineaMedidas);
  if (!l) return null;
  const m = l.match(/^Medidas evaluación(?:\s*\(([^)]+)\))?:\s*(.*)$/);
  if (!m) return null;
  const pieza = m[1] ?? "Vástago";
  const d = m[2].match(/Ø(?:\s*(?:vástago|cromo))?\s*([\d.–-]+)\s*(mm|in)/);
  const L = m[2].match(/L\. cromo\s*([\d.]+)\s*(mm|in)/);
  if (!d && !L) return null;
  const u = (d ?? L)![2];
  const partes = [d ? `Ø ${d[1]}` : null, L ? `L ${L[1]}` : null].filter(Boolean).join(" x ");
  return `${pieza} ${partes} ${u}`;
}
