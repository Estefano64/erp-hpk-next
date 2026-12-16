import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAuditUser } from "@/lib/audit";

import { parseInt4Safe } from "@/lib/ot-formato";
import { faltaMedidaCromado, mensajeFaltaMedidaCromado, faltaPiezaCromado, mensajeFaltaPiezaCromado } from "@/lib/medidas-cromado";
type Ctx = { params: Promise<{ id: string; nro_req: string }> };

// POST /api/ordenes-trabajo-internas/[id]/requerimientos/[nro_req]/enviar
// Envía a aprobación TODOS los items en BORRADOR de un nro_req (un solo requerimiento completo).
// Espejo de la ruta de OT externa, filtrando por orden_trabajo_interna_id.
// Nota: la promoción de recursos_status ("Recursos solicitados") solo aplica a OTs externas.
export async function POST(req: NextRequest, ctx: Ctx) {
  try {
    const { id, nro_req } = await ctx.params;
    const otInternaId = parseInt4Safe(id) ?? 0;
    if (otInternaId == null || otInternaId <= 0) {
      return NextResponse.json({ error: "ID de OT interna inválido" }, { status: 400 });
    }
    const nroReq = decodeURIComponent(nro_req).trim();
    if (!nroReq) {
      return NextResponse.json({ error: "nro_req requerido" }, { status: 400 });
    }
    const usuario = (await getAuditUser(req)) ?? "sistema";

    const result = await prisma.$transaction(async (tx) => {
      const items = await tx.oTRepuesto.findMany({
        where: { orden_trabajo_interna_id: otInternaId, nro_req: nroReq },
        select: { id: true, status_requerimiento_codigo: true, fecha_requerida: true, descripcion: true, item_req: true, tipo_codigo: true, observaciones: true },
      });
      if (items.length === 0) {
        throw new Error("NOT_FOUND");
      }
      const borradores = items.filter((i) => i.status_requerimiento_codigo === "BORRADOR");
      if (borradores.length === 0) {
        throw new Error("NO_BORRADORES");
      }
      // Fecha requerida es obligatoria para enviar a aprobación.
      const sinFecha = borradores.filter((b) => !b.fecha_requerida);
      if (sinFecha.length > 0) {
        const muestra = sinFecha.slice(0, 3).map((b) => `"${b.descripcion?.slice(0, 40) ?? `#${b.id}`}"`).join(", ");
        const mas = sinFecha.length > 3 ? ` y ${sinFecha.length - 3} más` : "";
        throw Object.assign(new Error("FECHA_REQ_FALTA"), {
          detail: `Falta fecha requerida en ${sinFecha.length} item(s): ${muestra}${mas}.`,
        });
      }
      // SER de cromado sin la pieza en la descripción (vástago / cuerpo intermedio).
      const sinPieza = borradores.filter(faltaPiezaCromado);
      if (sinPieza.length > 0) {
        throw Object.assign(new Error("FECHA_REQ_FALTA"), { detail: mensajeFaltaPiezaCromado(sinPieza) });
      }
      // SER de cromado sin medida: no se envía nada del requerimiento.
      const sinMedida = borradores.filter(faltaMedidaCromado);
      if (sinMedida.length > 0) {
        throw Object.assign(new Error("FECHA_REQ_FALTA"), { detail: mensajeFaltaMedidaCromado(sinMedida) });
      }
      await tx.oTRepuesto.updateMany({
        where: { id: { in: borradores.map((b) => b.id) } },
        data: {
          status_requerimiento_codigo: "SIN_APROBACION",
          fecha_envio_aprobacion: new Date(),
          usuario_envia: usuario,
        },
      });
      await tx.oTHistorial.create({
        data: {
          orden_trabajo_interna_id: otInternaId,
          tipo_operacion: "REQUERIMIENTO",
          descripcion: `Requerimiento ${nroReq} enviado a aprobación (${borradores.length} item(s)).`,
          usuario,
        },
      });
      return { enviados: borradores.length, total: items.length };
    });

    return NextResponse.json({ data: result });
  } catch (error) {
    if (error instanceof Error && error.message === "NOT_FOUND") {
      return NextResponse.json({ error: "Requerimiento no encontrado en esta OT interna." }, { status: 404 });
    }
    if (error instanceof Error && error.message === "NO_BORRADORES") {
      return NextResponse.json({ error: "No hay items en BORRADOR para enviar." }, { status: 409 });
    }
    if (error instanceof Error && error.message === "FECHA_REQ_FALTA") {
      const detail = (error as { detail?: string }).detail;
      return NextResponse.json({ error: detail ?? "Falta fecha requerida en algún item." }, { status: 400 });
    }
    console.error("POST enviar grupo (OT interna) error:", error);
    return NextResponse.json({ error: "Error al enviar requerimiento" }, { status: 500 });
  }
}
