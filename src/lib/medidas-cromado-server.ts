// Lado servidor de las medidas de cromado (ver ./medidas-cromado).
//
// datos_formulario pesa cientos de kB por evaluación: NUNCA se trae entero.
// Postgres extrae solo las claves del vástago (diámetro B1-B3 X/Y y longitud
// de cromo) de la evaluación más reciente de cada OT.
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { PREFIJO_MODELO_EVALUACION, VAS } from "./evaluacion-campos";
import {
  esServicioCromado, observacionesConMedidas, textoMedidasCromado, piezasCromado, asignarPiezasCromado,
  lineaPiezaCromado, observacionesConLinea, type MedidasCromado, type EtapaCromado,
  esBarraCromada, esCromadoVastago, conflictoBarraVastago, type ItemBarraVastago,
} from "./medidas-cromado";

type Row = {
  id: number;
  ot_id: number;
  modelo_evaluacion: string;
  sistema_medicion: string;
  medidas: Record<string, unknown> | null;
};

function num(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Medidas de cromado por OT (evaluación más reciente de cada una). */
export async function medidasCromadoPorOt(otIds: number[]): Promise<Map<number, MedidasCromado>> {
  const out = new Map<number, MedidasCromado>();
  const ids = [...new Set(otIds.filter((x) => Number.isInteger(x) && x > 0))];
  if (ids.length === 0) return out;

  const claveDiam = VAS.vas_dext.key;   // vas_dext → <p>_vas_dext_b1_x ...
  const claveLong = VAS.vas_lcro.key;   // vas_lcro → <p>_vas_lcro
  // + etapas de telescópico: Ø ext (B), Ø cromo (C) X/Y y longitud cromo (D).
  const patron = `^t[0-9]+_(${claveDiam}_${VAS.vas_dext.sufijo}[0-9]+_[xy]|${claveLong}|etapa[0-9]+_(dext|dcro)_[xy]|etapa[0-9]+_lcro)$`;

  const rows = await prisma.$queryRaw<Row[]>`
    SELECT DISTINCT ON (e.ot_id)
      e.id, e.ot_id, e.modelo_evaluacion, e.sistema_medicion,
      (SELECT jsonb_object_agg(k, e.datos_formulario -> k)
         FROM jsonb_object_keys(e.datos_formulario) AS k
        WHERE k ~ ${patron}) AS medidas
    FROM evaluaciones_tecnicas e
    WHERE e.ot_id IN (${Prisma.join(ids)})
    ORDER BY e.ot_id, e.id DESC`;

  for (const r of rows) {
    const p = PREFIJO_MODELO_EVALUACION[r.modelo_evaluacion] ?? "t1";
    const m = r.medidas ?? {};
    const diametros: number[] = [];
    for (let i = 1; i <= (VAS.vas_dext.puntos ?? 3); i++) {
      for (const eje of ["x", "y"]) {
        const v = num(m[`${p}_${claveDiam}_${VAS.vas_dext.sufijo}${i}_${eje}`]);
        if (v != null) diametros.push(v);
      }
    }
    const longitud = num(m[`${p}_${claveLong}`]);
    // Descarta lecturas absurdas (typos de coma: 6968 en vez de 6.968) que se
    // alejan más de ±20% de la mediana; si quedan todas fuera, no informa.
    const ordenados = [...diametros].sort((a, b) => a - b);
    const mediana = ordenados.length ? ordenados[Math.floor(ordenados.length / 2)] : 0;
    const validos = diametros.filter((d) => d >= mediana * 0.8 && d <= mediana * 1.2);
    // Etapas (telescópico): el diámetro se toma de X (o Y si X está vacío).
    const etapas: EtapaCromado[] = [];
    if (r.modelo_evaluacion === "cil_telescopico") {
      const nums = new Set<number>();
      for (const k of Object.keys(m)) {
        const e = k.match(/_etapa(\d+)_/);
        if (e) nums.add(Number(e[1]));
      }
      for (const n of [...nums].sort((a, b) => a - b)) {
        const xy = (campo: string) => num(m[`${p}_etapa${n}_${campo}_x`]) ?? num(m[`${p}_etapa${n}_${campo}_y`]);
        const et = { n, dcro: xy("dcro"), dext: xy("dext"), lcro: num(m[`${p}_etapa${n}_lcro`]) };
        if (et.dcro != null || et.dext != null || et.lcro != null) etapas.push(et);
      }
    }
    const telescopico = r.modelo_evaluacion === "cil_telescopico";
    if (validos.length === 0 && longitud == null && etapas.length === 0) continue;
    out.set(r.ot_id, {
      diametro_min: validos.length ? Math.min(...validos) : null,
      diametro_max: validos.length ? Math.max(...validos) : null,
      longitud_cromo: longitud,
      unidad: r.sistema_medicion === "Imperial" ? "in" : "mm",
      evaluacion_id: r.id,
      ...(telescopico ? { telescopico, etapas } : {}),
    });
  }
  return out;
}

/**
 * Escribe/actualiza la línea "Medidas evaluación: ..." en las observaciones
 * de los SER de cromado de la OT. Se llama al crear requerimientos y al
 * guardar la evaluación. Solo SER sin OC y no anulados: una vez emitida la
 * OC el requerimiento ya viajó al proveedor y no se reescribe.
 * Devuelve cuántos SER se actualizaron. Nunca lanza (no debe romper el
 * guardado que la invoca).
 */
export async function sincronizarObservacionesCromado(otId: number, usuario?: string | null): Promise<number> {
  try {
    if (!Number.isInteger(otId) || otId <= 0) return 0;
    const mTel = (await medidasCromadoPorOt([otId])).get(otId);
    if (mTel?.telescopico) return await sincronizarTelescopico(otId, mTel, usuario);
    const sers = await prisma.oTRepuesto.findMany({
      where: {
        ot_id: otId,
        tipo_codigo: "SER",
        descripcion: { contains: "crom", mode: "insensitive" },
        po_id: null,
        // Solo estados EDITABLES (2026-10-15): una vez enviado a aprobación
        // nadie puede editarlo, así que el sistema tampoco le cambia el texto.
        // OBSERVADO vuelve a ser editable (lo devolvió logística).
        status_requerimiento_codigo: { in: ["BORRADOR", "OBSERVADO"] },
      },
      select: { id: true, tipo_codigo: true, descripcion: true, observaciones: true },
    });
    const cromados = sers.filter((r) => esServicioCromado(r.tipo_codigo, r.descripcion));
    if (cromados.length === 0) return 0;
    const m = (await medidasCromadoPorOt([otId])).get(otId);
    if (!m) return 0;
    let n = 0;
    for (const r of cromados) {
      const nuevas = observacionesConMedidas(r.observaciones, m, r.descripcion);
      if (nuevas === r.observaciones) continue;
      await prisma.oTRepuesto.update({ where: { id: r.id }, data: { observaciones: nuevas } });
      n++;
    }
    if (n > 0) {
      await prisma.oTHistorial.create({
        data: {
          ot_id: otId,
          tipo_operacion: "REQUERIMIENTO",
          descripcion: `Medidas de vástago de la evaluación copiadas a ${n} servicio(s) de cromado: ${textoMedidasCromado(m)}`,
          usuario: usuario || "sistema",
        },
      });
    }
    return n;
  } catch (error) {
    console.error("sincronizarObservacionesCromado error:", error);
    return 0;
  }
}

/**
 * Telescópico (2026-12-03): cada SER de cromado es UNA pieza (vástago, etapa
 * 1, etapa 2...) y lleva SOLO su medida, con el nombre de la pieza. Las piezas
 * se reparten entre TODOS los SER de cromado vivos de la OT (también los
 * aprobados o con OC, para no repetir una pieza que ya se pidió), pero solo se
 * escribe en los editables sin OC (los aprobados no se tocan).
 */
async function sincronizarTelescopico(otId: number, m: MedidasCromado, usuario?: string | null): Promise<number> {
  const todos = await prisma.oTRepuesto.findMany({
    where: {
      ot_id: otId,
      tipo_codigo: "SER",
      descripcion: { contains: "crom", mode: "insensitive" },
      status_requerimiento_codigo: { notIn: ["ANULADO", "DESAPROBADO"] },
    },
    select: { id: true, tipo_codigo: true, descripcion: true, observaciones: true, po_id: true, status_requerimiento_codigo: true },
    orderBy: { id: "asc" },
  });
  const sers = todos.filter((r) => esServicioCromado(r.tipo_codigo, r.descripcion));
  if (sers.length === 0) return 0;
  const asignacion = asignarPiezasCromado(sers, piezasCromado(m));
  let n = 0;
  const escritas: string[] = [];
  for (const r of sers) {
    const editable = r.po_id == null && (r.status_requerimiento_codigo === "BORRADOR" || r.status_requerimiento_codigo === "OBSERVADO");
    if (!editable) continue;
    const pieza = asignacion.get(r.id);
    const linea = pieza ? lineaPiezaCromado(pieza) : null;
    if (!linea) continue;
    const nuevas = observacionesConLinea(r.observaciones, linea);
    if (nuevas === r.observaciones) continue;
    await prisma.oTRepuesto.update({ where: { id: r.id }, data: { observaciones: nuevas } });
    escritas.push(`${pieza!.nombre}: ${pieza!.texto}`);
    n++;
  }
  if (n > 0) {
    await prisma.oTHistorial.create({
      data: {
        ot_id: otId,
        tipo_operacion: "REQUERIMIENTO",
        descripcion: `Medidas de la evaluación copiadas a ${n} servicio(s) de cromado (telescópico): ${escritas.join(" | ")}`,
        usuario: usuario || "sistema",
      },
    });
  }
  return n;
}

/**
 * Bloqueo barra cromada vs cromado de vástago en una OT EXTERNA. `nuevos` son
 * los ítems que se crean (con material_codigo si son MAC) o se envían
 * (`idsPropios` para no compararlos consigo mismos). Devuelve el mensaje de
 * error o null.
 */
export async function verificarBarraVastago(
  tx: Pick<typeof prisma, "oTRepuesto" | "material">,
  otId: number,
  nuevos: { tipo_codigo?: string | null; descripcion?: string | null; material_codigo?: string | null; nro_req?: string | null; item_req?: number | null; observaciones?: string | null }[],
  idsPropios: number[] = [],
): Promise<string | null> {
  const codigos = [...new Set(nuevos.map((n) => n.material_codigo).filter((c): c is string => !!c))];
  const mats = codigos.length
    ? await tx.material.findMany({ where: { codigo: { in: codigos } }, select: { codigo: true, descripcion: true } })
    : [];
  const descMat = new Map(mats.map((m) => [m.codigo, m.descripcion]));
  const nuevosItems: ItemBarraVastago[] = nuevos.map((n) => ({ ...n, material_descripcion: n.material_codigo ? descMat.get(n.material_codigo) ?? null : null }));
  if (!nuevosItems.some((i) => esBarraCromada(i) || esCromadoVastago(i))) return null;
  const existentes = await tx.oTRepuesto.findMany({
    where: {
      ot_id: otId,
      ...(idsPropios.length ? { id: { notIn: idsPropios } } : {}),
      OR: [{ status_requerimiento_codigo: null }, { status_requerimiento_codigo: { notIn: ["ANULADO", "DESAPROBADO"] } }],
      AND: [{ OR: [{ solo_para_oc: false }, { solo_para_oc: null }] }],
    },
    select: {
      id: true, nro_req: true, item_req: true, tipo_codigo: true, descripcion: true, oc_descripcion: true, observaciones: true,
      material: { select: { descripcion: true } },
    },
  });
  return conflictoBarraVastago(
    nuevosItems,
    existentes.map((e) => ({ ...e, material_descripcion: e.material?.descripcion ?? null })),
  );
}
