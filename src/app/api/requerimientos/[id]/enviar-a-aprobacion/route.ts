import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAuditUser } from "@/lib/audit";
import { recalcularRecursosStatusDesdeRep } from "@/lib/recursos-ot";

import { parseInt4Safe } from "@/lib/ot-formato";
import { faltaMedidaCromado, mensajeFaltaMedidaCromado, faltaPiezaCromado, mensajeFaltaPiezaCromado } from "@/lib/medidas-cromado";
import { verificarBarraVastago } from "@/lib/medidas-cromado-server";
type Ctx = { params: Promise<{ id: string }> };

// POST /api/requerimientos/[id]/enviar-a-aprobacion
// BORRADOR → SIN_APROBACION. Cualquier usuario autenticado puede enviarlo;
// después solo el admin puede tocarlo (desde el módulo /requerimientos).
export async function POST(req: NextRequest, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const usuario = (await getAuditUser(req)) ?? "sistema";
    const current = await prisma.oTRepuesto.findUnique({
      where: { id: (parseInt4Safe(id) ?? 0) },
      select: {
        status_requerimiento_codigo: true,
        ot_id: true,
        orden_trabajo_interna_id: true,
        nro_req: true,
        fecha_requerida: true,
        item_req: true,
        tipo_codigo: true,
        descripcion: true,
        observaciones: true,
        id: true,
        material_codigo: true,
      },
    });
    if (!current) return NextResponse.json({ error: "No encontrado" }, { status: 404 });
    // OBSERVADO: req aprobado que logística devolvió a revisión ("Devolver a
    // revisión", 2026-08-27) — una vez corregido se reenvía por acá y vuelve
    // a la cola de aprobaciones.
    const desde = current.status_requerimiento_codigo;
    if (desde !== "BORRADOR" && desde !== "OBSERVADO") {
      return NextResponse.json({
        error: `Solo se puede enviar a aprobación desde BORRADOR u OBSERVADO. Estado actual: ${desde}`,
      }, { status: 409 });
    }
    if (!current.fecha_requerida) {
      return NextResponse.json({
        error: "Falta la fecha requerida. Es obligatoria para enviar a aprobación.",
      }, { status: 400 });
    }

    if (faltaPiezaCromado(current)) {
      return NextResponse.json({ error: mensajeFaltaPiezaCromado([current]) }, { status: 400 });
    }

    if (faltaMedidaCromado(current)) {
      return NextResponse.json({ error: mensajeFaltaMedidaCromado([current]) }, { status: 400 });
    }

    // Barra cromada y cromado de vástago: es una u otra (solo OT externa, 2026-12-22).
    if (current.ot_id != null) {
      const choqueBarra = await verificarBarraVastago(prisma, current.ot_id, [current], [current.id]);
      if (choqueBarra) return NextResponse.json({ error: choqueBarra }, { status: 400 });
    }

    const updated = await prisma.$transaction(async (tx) => {
      const r = await tx.oTRepuesto.update({
        where: { id: (parseInt4Safe(id) ?? 0) },
        data: {
          status_requerimiento_codigo: "SIN_APROBACION",
          fecha_envio_aprobacion: new Date(),
          usuario_envia: usuario,
        },
      });
      // Historial polimórfico: usa ot_id o orden_trabajo_interna_id según corresponda.
      await tx.oTHistorial.create({
        data: {
          ot_id: current.ot_id,
          orden_trabajo_interna_id: current.orden_trabajo_interna_id,
          tipo_operacion: "Otro",
          descripcion: `Requerimiento ${current.nro_req ?? id} enviado a aprobación`,
          usuario,
        },
      });
      // Recalcular el estado de recursos (enviar a aprobación mueve la etapa).
      await recalcularRecursosStatusDesdeRep(tx, {
        ot_id: current.ot_id,
        orden_trabajo_interna_id: current.orden_trabajo_interna_id,
      });
      return r;
    });
    return NextResponse.json({ data: updated });
  } catch (error) {
    console.error("POST enviar-a-aprobacion error:", error);
    return NextResponse.json({ error: "Error" }, { status: 500 });
  }
}
