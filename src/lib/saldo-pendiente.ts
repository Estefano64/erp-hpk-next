// Saldo pendiente al generar una OC (pedido 2026-12-04): cuando la OC lleva
// MENOS de lo pedido en un requerimiento y logística marca "Dejar el resto
// pendiente", el ítem queda con lo que va en la OC y el saldo pasa a un ítem
// nuevo del mismo requerimiento — aprobado, sin OC, listo para otra OC. Es lo
// mismo que hacen las tijeras "Dividir", pero en el momento de generar la OC.
import { Prisma, type OTRepuesto } from "@prisma/client";

type Tx = Prisma.TransactionClient;

/**
 * `rep` debe ser el requerimiento tal como estaba ANTES de vincularlo a la OC
 * (se clona ese estado para el saldo). Devuelve el ítem nuevo o null si no
 * hay saldo.
 */
export async function dejarSaldoPendiente(
  tx: Tx,
  rep: OTRepuesto,
  cantOC: number,
  numeroPo: string,
  usuario: string,
): Promise<OTRepuesto | null> {
  if (rep.solo_para_oc) return null;
  const saldo = Math.round((Number(rep.cantidad) - cantOC) * 10000) / 10000;
  if (!(saldo > 0.0001)) return null;

  const ultimo = await tx.oTRepuesto.findFirst({
    where: rep.ot_id != null
      ? { ot_id: rep.ot_id, nro_req: rep.nro_req }
      : { orden_trabajo_interna_id: rep.orden_trabajo_interna_id, nro_req: rep.nro_req },
    orderBy: { item_req: "desc" },
    select: { item_req: true },
  });
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { id: _id, createdAt: _c, updatedAt: _u, ...base } = rep;
  const nuevo = await tx.oTRepuesto.create({
    data: {
      ...base,
      item_req: (ultimo?.item_req ?? rep.item_req ?? 0) + 1,
      cantidad: new Prisma.Decimal(saldo),
      // Sin OC: vuelve a "Listos para OC".
      po_id: null, nro_oc: null, fecha_oc: null, status_oc_codigo: null, item_oc: null,
      oc_cantidad: null, oc_precio_unitario: null, oc_descripcion: null, oc_unidad_medida: null, oc_orden_item: null,
      cantidad_recibida: new Prisma.Decimal(0), fecha_entrega_real: null,
      observaciones: [rep.observaciones, `Saldo del ítem ${rep.item_req ?? "?"} (#${rep.id}): la OC ${numeroPo} cubrió ${cantOC} de ${Number(rep.cantidad)}.`]
        .filter(Boolean).join("\n"),
    },
  });
  await tx.oTRepuesto.update({
    where: { id: rep.id },
    data: {
      cantidad: new Prisma.Decimal(cantOC),
      observaciones: [rep.observaciones, `Dividido al generar la OC ${numeroPo}: ${cantOC} en esta OC; saldo de ${saldo} pasó al ítem ${nuevo.item_req}.`]
        .filter(Boolean).join("\n"),
    },
  });
  await tx.oTHistorial.create({
    data: {
      ot_id: rep.ot_id,
      orden_trabajo_interna_id: rep.orden_trabajo_interna_id,
      tipo_operacion: "REQUERIMIENTO",
      descripcion: `Req ${rep.nro_req}/${rep.item_req}: la OC ${numeroPo} lleva ${cantOC} de ${Number(rep.cantidad)}; el saldo de ${saldo} quedó pendiente como ítem ${nuevo.item_req}.`,
      usuario,
    },
  });
  return nuevo;
}
