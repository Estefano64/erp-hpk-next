import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { parseDateOnly, hoyEnLima } from "@/lib/dates";
import { resetLiberaciones } from "@/lib/liberacion";

import { parseInt4Safe } from "@/lib/ot-formato";
const IGV_PCT = new Prisma.Decimal("0.18");

const ItemSchema = z.object({
  id: z.coerce.number().int().positive().optional().nullable(),
  material_id: z.coerce.number().int().positive().optional().nullable(),
  material_codigo: z.string().trim().max(50).optional().nullable(),
  descripcion: z.string().trim().max(500).optional().nullable(),
  texto: z.string().trim().max(500).optional().nullable(),
  unidad_medida: z.string().trim().max(20).optional().nullable(),
  cantidad: z.coerce.number().min(0),
  precio_unitario: z.coerce.number().min(0).default(0),
  moneda: z.string().trim().max(10).optional().nullable(),
  fabricante_codigo: z.string().trim().max(50).optional().nullable(),
  fecha_entrega_esperada: z.string().optional().nullable(),
  // OT a la que se imputa un ítem LIBRE (solo_para_oc). Obligatoria cuando la
  // OC tiene ítems de varias OTs: antes se asumía la primera y el costo podía
  // caer en la OT equivocada. Externa (ot_id) o interna (orden_trabajo_interna_id).
  ot_id: z.coerce.number().int().positive().optional().nullable(),
  orden_trabajo_interna_id: z.coerce.number().int().positive().optional().nullable(),
});

const Schema = z.object({
  items: z.array(ItemSchema),
  deleteIds: z.array(z.coerce.number().int().positive()).default([]),
  // Header-level (opcionales): si vienen, se persisten en la Compra.
  descuento: z.coerce.number().min(0).optional(),
  // `otros` puede ser negativo: el editor de OC permite elegir si suma o
  // resta del total (toggle +/− al lado del input). Se persiste signed.
  otros: z.coerce.number().optional(),
  numero_req: z.string().trim().max(50).nullable().optional(),
  tipo_pago: z.string().trim().max(30).nullable().optional(),
  dias_credito: z.coerce.number().int().min(0).max(365).nullable().optional(),
  // Flag: cuando false, no se calcula IGV (impuesto=0). Para OCs exoneradas.
  aplica_igv: z.boolean().optional(),
  // Moneda de la OC (USD/SOL). Cuando se cambia desde el editor, tambien
  // se propaga a todos los items para que quede consistente en la BD y
  // en el PDF. Normaliza PEN → SOL (legacy) por si algun cliente antiguo
  // manda el codigo viejo.
  moneda_oc: z.string().trim().max(10).optional(),
});

type Ctx = { params: Promise<{ id: string }> };

/**
 * PATCH /api/compras/[id]/items
 * Edición tipo "Excel" de items de una OC: actualiza, agrega y elimina ot_repuestos
 * vinculados a esta compra. Recalcula totales de la compra al final.
 */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const compraId = parseInt4Safe(id) ?? 0;
    const body = await req.json();
    const parsed = Schema.safeParse(body);
    if (!parsed.success) {
      // Log del detalle: el reporte de la OC 260261 (2026-08-25) llegó solo
      // como "Validación" y no se pudo saber qué campo falló. Con esto queda
      // en los logs de Railway aunque el usuario no copie el mensaje.
      console.error(
        `PATCH /api/compras/${compraId}/items — validación fallida:`,
        JSON.stringify(parsed.error.flatten()),
      );
      return NextResponse.json({ error: "Validación", detail: parsed.error.flatten() }, { status: 400 });
    }
    const { items, deleteIds, descuento, otros, numero_req, tipo_pago, dias_credito, aplica_igv, moneda_oc: monedaOcRaw } = parsed.data;
    // Normalizar PEN legacy → SOL (unico codigo aceptado ahora).
    const monedaOC = monedaOcRaw === "PEN" ? "SOL" : monedaOcRaw;

    const result = await prisma.$transaction(async (tx) => {
      const compra = await tx.compra.findUnique({
        where: { id: compraId },
        include: {
          ot_repuestos: {
            select: {
              id: true, ot_id: true, orden_trabajo_interna_id: true, solo_para_oc: true,
              tipo_codigo: true, cantidad: true, cantidad_recibida: true, fecha_entrega_real: true,
            },
          },
        },
      });
      if (!compra) throw Object.assign(new Error("Compra no encontrada"), { code: "NOT_FOUND" });
      if (compra.status_oc_codigo === "ANULADO") {
        throw Object.assign(new Error("No se puede editar una OC anulada"), { code: "ANULADO" });
      }

      // OT por defecto para items NUEVOS sin id: primer item existente con OT
      // externa (no el [0] a secas — podía ser un item libre sin OT), o la de
      // la compra. Las OCs de OT INTERNA no tienen ot_id en ningún lado
      // (Compra tampoco tiene campo interna): se deriva del primer item con
      // orden_trabajo_interna_id — sin esto agregar items en la OC de una OT
      // interna tiraba "necesita estar vinculada a una OT" (caso OC 271 /
      // OI003126, 2026-08-24).
      const otIdDefault = compra.ot_repuestos.find((r) => r.ot_id != null)?.ot_id ?? compra.ot_id ?? null;
      const otInternaIdDefault = compra.ot_repuestos.find((r) => r.orden_trabajo_interna_id != null)?.orden_trabajo_interna_id ?? null;
      const itemsIds = new Set(compra.ot_repuestos.map((r) => r.id));
      // OTs de los ítems REALES de la OC (los que vienen de requerimientos).
      // Un ítem libre solo puede imputarse a una de ellas; si hay más de una,
      // el usuario tiene que elegir (no se adivina).
      const otsDeLaOC = new Map<string, { ot_id: number | null; orden_trabajo_interna_id: number | null }>();
      for (const r of compra.ot_repuestos) {
        if (r.solo_para_oc === true) continue;
        if (r.ot_id != null) otsDeLaOC.set(`E${r.ot_id}`, { ot_id: r.ot_id, orden_trabajo_interna_id: null });
        else if (r.orden_trabajo_interna_id != null) otsDeLaOC.set(`I${r.orden_trabajo_interna_id}`, { ot_id: null, orden_trabajo_interna_id: r.orden_trabajo_interna_id });
      }
      const libresPorId = new Map(compra.ot_repuestos.filter((r) => r.solo_para_oc === true).map((r) => [r.id, r]));
      // Resuelve la OT de un ítem libre: la elegida (validada) o, si la OC es
      // de una sola OT, esa. Con varias OTs y sin elección → error claro.
      const otParaLibre = (it: { ot_id?: number | null; orden_trabajo_interna_id?: number | null; descripcion?: string | null }) => {
        const elegida = it.ot_id != null ? `E${it.ot_id}` : it.orden_trabajo_interna_id != null ? `I${it.orden_trabajo_interna_id}` : null;
        if (elegida) {
          const ot = otsDeLaOC.get(elegida);
          if (!ot && otsDeLaOC.size > 0) {
            throw Object.assign(new Error(`La OT elegida para "${it.descripcion ?? "ítem libre"}" no pertenece a esta OC`), { code: "OT_INVALIDA" });
          }
          return ot ?? { ot_id: it.ot_id ?? null, orden_trabajo_interna_id: it.ot_id != null ? null : (it.orden_trabajo_interna_id ?? null) };
        }
        if (otsDeLaOC.size > 1) {
          throw Object.assign(new Error(`La OC tiene ítems de ${otsDeLaOC.size} OTs: elegí la OT del ítem libre "${it.descripcion ?? ""}"`), { code: "OT_REQUERIDA" });
        }
        return null;
      };
      // OC de servicio (SER) cuyos servicios ya llegaron por el seguimiento:
      // un ítem libre que se agregue ahora es parte del servicio y llegó con
      // él → nace recibido (no pasa por Ingreso de PO).
      const sersOC = compra.ot_repuestos.filter((r) => r.tipo_codigo === "SER");
      const libresYaRecibidos = sersOC.length > 0 &&
        sersOC.every((r) => Number(r.cantidad) > 0 && Number(r.cantidad_recibida ?? 0) >= Number(r.cantidad) - 0.0001);
      const llegadaSer = sersOC.map((r) => r.fecha_entrega_real).find((x) => x != null) ?? hoyEnLima();

      // 1) Eliminar de la OC.
      //
      // Distinción importante: hay dos tipos de "eliminar de la OC":
      //  (a) Items "libres" (solo_para_oc=true): se crearon dentro del editor
      //      de OC y no representan un req del flujo normal — eliminarlos de
      //      la OC implica eliminarlos completamente (no hay nada que devolver
      //      al pool de reqs pendientes).
      //  (b) Items que vienen de un req real (solo_para_oc=false): el user los
      //      asignó a la OC desde Requerimientos. Al eliminarlos de la OC
      //      hay que DESVINCULARLOS (po_id=null) para que vuelvan a estar
      //      disponibles para asignar a otra OC. NUNCA borrar el OTRepuesto,
      //      porque pertenece a la OT.
      //
      // Antes el código hacía deleteMany sin distinguir — eso eliminaba reqs
      // reales (caso b), que el técnico ya no podía recuperar.
      const aProcesar = deleteIds.filter((dId) => itemsIds.has(dId));
      if (aProcesar.length > 0) {
        const itemsAProcesar = await tx.oTRepuesto.findMany({
          where: { id: { in: aProcesar }, po_id: compraId },
          select: { id: true, solo_para_oc: true, cantidad_recibida: true, descripcion: true, oc_descripcion: true },
        });
        // Un ítem con algo ya recibido entró al almacén: quitarlo de la OC lo
        // devolvería a Requerimientos como si no hubiera llegado (pedido
        // 2026-12-01). Se bloquea; la recepción se corrige por su propio camino.
        const conRecibido = itemsAProcesar.filter((i) => Number(i.cantidad_recibida ?? 0) > 0);
        if (conRecibido.length > 0) {
          const nombres = conRecibido.map((i) => `"${i.oc_descripcion ?? i.descripcion ?? `#${i.id}`}"`).join(", ");
          throw Object.assign(
            new Error(`No se puede quitar de la OC lo que ya tiene cantidad recibida: ${nombres}.`),
            { code: "YA_RECIBIDO" },
          );
        }
        const aBorrar = itemsAProcesar.filter((i) => i.solo_para_oc === true).map((i) => i.id);
        const aDesvincular = itemsAProcesar.filter((i) => i.solo_para_oc !== true).map((i) => i.id);
        if (aBorrar.length > 0) {
          await tx.oTRepuesto.deleteMany({ where: { id: { in: aBorrar } } });
        }
        if (aDesvincular.length > 0) {
          await tx.oTRepuesto.updateMany({
            where: { id: { in: aDesvincular } },
            data: {
              po_id: null,
              nro_oc: null,
              fecha_oc: null,
              status_oc_codigo: "PEND_OC",
              // Limpiar overrides — al volver a la pool, ya no son válidos.
              oc_cantidad: null,
              oc_precio_unitario: null,
              oc_descripcion: null,
              oc_unidad_medida: null,
              oc_orden_item: null,
              fecha_entrega_esperada: null,
            },
          });
        }
      }

      // 2) Update / create
      //
      // Decisión de arquitectura (pedido del user): los edits en la OC NO
      // deben pisar los campos del req original. En su lugar se persisten
      // en columnas paralelas oc_descripcion / oc_cantidad / oc_precio_unitario
      // / oc_unidad_medida. El PDF y la vista de la OC los muestran con
      // fallback al valor original. Esto permite ajustar descripción y
      // precio para el proveedor sin alterar el req que sigue siendo la
      // fuente de verdad del pedido del técnico.
      //
      // Campos que SÍ siguen modificándose en el req: material_id,
      // material_codigo, fabricante_codigo, moneda y fecha_entrega_esperada
      // — son "metadatos" del item que naturalmente cambian al armar la OC.
      // El orden visual del editor es la fuente de verdad para la OC y el
      // PDF. Asignamos `oc_orden_item` = índice+1 a CADA item del payload
      // (tanto updates como creates) para que el orden persista y los
      // endpoints lo respeten en orderBy.
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const ordenItem = i + 1;
        const fecha = parseDateOnly(it.fecha_entrega_esperada);
        if (it.id && itemsIds.has(it.id)) {
          // Ítem libre existente: si se eligió (o cambió) su OT, se reimputa.
          const libreExistente = libresPorId.get(it.id);
          const otLibre = libreExistente && (it.ot_id != null || it.orden_trabajo_interna_id != null)
            ? otParaLibre(it)
            : null;
          // Update existente — solo override (no toca cantidad/precio/desc/UM del req).
          await tx.oTRepuesto.update({
            where: { id: it.id },
            data: {
              ...(otLibre ? { ot_id: otLibre.ot_id, orden_trabajo_interna_id: otLibre.orden_trabajo_interna_id } : {}),
              material_id: it.material_id ?? null,
              material_codigo: it.material_codigo ?? null,
              moneda: it.moneda ?? compra.moneda_codigo ?? "USD",
              fabricante_codigo: it.fabricante_codigo ?? null,
              fecha_entrega_esperada: fecha,
              // Override columnas — solo escribimos si llegó valor del cliente.
              oc_descripcion: it.descripcion ?? null,
              oc_cantidad: new Prisma.Decimal(it.cantidad),
              oc_precio_unitario: new Prisma.Decimal(it.precio_unitario),
              oc_unidad_medida: it.unidad_medida ?? "UNIDAD",
              oc_orden_item: ordenItem,
            },
          });
        } else {
          // Crear nuevo (necesita OT externa O interna)
          if (!otIdDefault && !otInternaIdDefault) {
            throw Object.assign(
              new Error("Para agregar items libres, la OC necesita al menos un item existente o estar vinculada a una OT."),
              { code: "SIN_OT" },
            );
          }
          // Items "libres" agregados desde el editor de OC. Solo viven en
          // el PDF y editor de OC — NO aparecen en /requerimientos, /detalle,
          // /despachos, aprobaciones ni tabs de OT. El flag solo_para_oc=true
          // hace que todas las vistas de req los filtren fuera.
          // OT elegida por el usuario; si la OC es de una sola OT, esa.
          const otLibre = otParaLibre(it);
          await tx.oTRepuesto.create({
            data: {
              // Externa gana si existe; sino el item cuelga de la OT interna.
              ot_id: otLibre ? otLibre.ot_id : otIdDefault,
              orden_trabajo_interna_id: otLibre ? otLibre.orden_trabajo_interna_id : (otIdDefault ? null : otInternaIdDefault),
              po_id: compraId,
              nro_oc: compra.numero_po,
              fecha_oc: new Date(),
              status_oc_codigo: libresYaRecibidos ? "COMPLETO" : (compra.status_oc_codigo ?? "PEND_OC"),
              ...(libresYaRecibidos
                ? { cantidad_recibida: new Prisma.Decimal(it.cantidad), fecha_entrega_real: llegadaSer }
                : {}),
              status_requerimiento_codigo: "APROBADO",
              material_id: it.material_id ?? null,
              material_codigo: it.material_codigo ?? null,
              descripcion: it.descripcion ?? null,
              texto: it.texto ?? null,
              unidad_medida: it.unidad_medida ?? "UNIDAD",
              cantidad: new Prisma.Decimal(it.cantidad),
              precio_unitario: new Prisma.Decimal(it.precio_unitario),
              moneda: it.moneda ?? compra.moneda_codigo ?? "USD",
              fabricante_codigo: it.fabricante_codigo ?? null,
              fecha_entrega_esperada: fecha,
              // hoyEnLima: evita el shift de un día que ocurría al usar
              // `new Date()` en el server UTC de Railway después de las 19:00 Lima.
              fecha_solicitud: hoyEnLima(),
              tipo_codigo: "MAC",
              es_adicional: true,
              solo_para_oc: true,
              usuario_solicita: compra.usuario_solicita ?? "Logistica",
              // Override = original para items nuevos (no tienen req previo).
              oc_descripcion: it.descripcion ?? null,
              oc_cantidad: new Prisma.Decimal(it.cantidad),
              oc_precio_unitario: new Prisma.Decimal(it.precio_unitario),
              oc_unidad_medida: it.unidad_medida ?? "UNIDAD",
              oc_orden_item: ordenItem,
            },
          });
        }
      }

      // 3) Recalcular totales de la compra
      //    total = subtotal − descuento + impuesto + otros
      // Usamos los OVERRIDES de OC con fallback al valor del req — así el
      // total de la OC refleja lo que el user ve en el editor, no lo del req.
      const itemsActuales = await tx.oTRepuesto.findMany({
        where: { po_id: compraId },
        select: { cantidad: true, precio_unitario: true, oc_cantidad: true, oc_precio_unitario: true },
      });
      let subtotal = new Prisma.Decimal(0);
      for (const r of itemsActuales) {
        const cantUsada = r.oc_cantidad ?? r.cantidad ?? 0;
        const precioUsado = r.oc_precio_unitario ?? r.precio_unitario ?? 0;
        const linea = new Prisma.Decimal(precioUsado).mul(new Prisma.Decimal(cantUsada));
        subtotal = subtotal.plus(linea);
      }
      // Si vinieron en el payload los persistimos; si no, usamos los actuales de la compra.
      const descuentoDec = descuento !== undefined
        ? new Prisma.Decimal(descuento)
        : new Prisma.Decimal(compra.descuento);
      const otrosDec = otros !== undefined
        ? new Prisma.Decimal(otros)
        : new Prisma.Decimal(compra.otros);
      // IGV se recalcula sobre la base afectada por el descuento (práctica estándar).
      // Si la OC está marcada como exonerada (aplica_igv=false, ya sea por el
      // payload o por el valor persistido), el IGV se fuerza a 0.
      const aplicaIgvEfectivo = aplica_igv !== undefined ? aplica_igv : compra.aplica_igv;
      const baseImponible = subtotal.minus(descuentoDec);
      const impuesto = aplicaIgvEfectivo && baseImponible.gt(0)
        ? baseImponible.mul(IGV_PCT)
        : new Prisma.Decimal(0);
      const total = baseImponible.plus(impuesto).plus(otrosDec);
      // Reset de firmas de liberación A/B/C: si la OC sigue pendiente y el
      // total cambió, las firmas hechas con el monto anterior dejan de valer
      // (la clasificación por monto se recalcula con el total nuevo).
      if (compra.status_oc_codigo === "PEND_OC" && !total.equals(new Prisma.Decimal(compra.total))) {
        await resetLiberaciones(tx, { compraId });
      }
      await tx.compra.update({
        where: { id: compraId },
        data: {
          subtotal,
          descuento: descuentoDec,
          impuesto,
          otros: otrosDec,
          total,
          ...(aplica_igv !== undefined ? { aplica_igv } : {}),
          ...(monedaOC !== undefined ? { moneda_codigo: monedaOC } : {}),
          ...(numero_req !== undefined ? { numero_req: numero_req || null } : {}),
          ...(tipo_pago !== undefined ? { tipo_pago: tipo_pago || null } : {}),
          ...(dias_credito !== undefined
            ? { dias_credito: tipo_pago === "CONTADO" ? 0 : (dias_credito ?? null) }
            : {}),
        },
      });

      // Si cambio la moneda a nivel OC, propagarla a TODOS los ot_repuestos
      // vinculados. Sin esto, quedarian rows con moneda vieja mientras la OC
      // muestra la nueva → inconsistencia en /compras y en el PDF.
      if (monedaOC !== undefined) {
        await tx.oTRepuesto.updateMany({
          where: { po_id: compraId },
          data: { moneda: monedaOC },
        });
      }

      return { count: itemsActuales.length, subtotal, descuento: descuentoDec, impuesto, otros: otrosDec, total };
    });

    return NextResponse.json({ data: result });
  } catch (error: unknown) {
    const err = error as { code?: string; message?: string };
    if (err?.code === "NOT_FOUND") return NextResponse.json({ error: err.message }, { status: 404 });
    if (err?.code === "ANULADO") return NextResponse.json({ error: err.message }, { status: 400 });
    if (err?.code === "YA_RECIBIDO") return NextResponse.json({ error: err.message }, { status: 400 });
    if (err?.code === "SIN_OT") return NextResponse.json({ error: err.message }, { status: 400 });
    console.error("PATCH /api/compras/[id]/items error:", error);
    return NextResponse.json({ error: "Error al editar items" }, { status: 500 });
  }
}
