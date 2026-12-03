import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { parseDateOnly, hoyEnLima } from "@/lib/dates";
import { getAuditUser } from "@/lib/audit";
import { recalcularRecursosStatusOT, recalcularRecursosStatusOTInterna } from "@/lib/recursos-ot";
import { alinearSeguimientoConOC } from "@/lib/servicios-externos-acciones";
import { dejarSaldoPendiente } from "@/lib/saldo-pendiente";

const Schema = z.object({
  repuesto_ids: z.array(z.coerce.number().int().positive()).min(1),
  proveedor_id: z.coerce.number().int().positive(),
  moneda: z.string().trim().optional().nullable(),
  fecha_entrega_esperada: z.string().optional().nullable(),
  observaciones: z.string().optional().nullable(),
  nombre: z.string().trim().max(300).optional().nullable(),
  // Override manual del nombre y RUC del proveedor SOLO para esta OC.
  // El caso de uso: elegir el proveedor generico "PROVEEDOR VARIOS" y
  // sobreescribir los datos que el PDF va a mostrar sin crear un registro
  // permanente en la tabla proveedores. Vacio/null → PDF usa proveedor.razon_social/ruc.
  proveedor_nombre_override: z.string().trim().max(200).optional().nullable(),
  proveedor_ruc_override: z.string().trim().max(11).optional().nullable(),
  ubicacion_codigo: z.string().optional().nullable(),
  almacen_id: z.string().optional().nullable(),
  usuario: z.string().trim().optional().nullable(),
  // Tipo de pago. Códigos sugeridos: CONTADO, CREDITO, ADELANTO,
  // CHEQUE_FECHADO, TRANSFERENCIA. Texto libre si el front quiere otra cosa.
  tipo_pago: z.string().trim().max(30).optional().nullable(),
  // Plazo en días (solo CREDITO/CHEQUE_FECHADO). null/0 para CONTADO.
  dias_credito: z.coerce.number().int().min(0).max(365).optional().nullable(),
  // ── Campos extra del editor de OC, opcionales al crear ──────────────
  // Ref. pedido (numero_req): texto libre que aparece en el header del PDF.
  ref_pedido: z.string().trim().max(500).optional().nullable(),
  // Flag IGV por-OC. Default true (estándar).
  aplica_igv: z.boolean().optional(),
  // Descuento en moneda de la OC, se RESTA del subtotal antes de calcular IGV.
  descuento: z.coerce.number().min(0).optional(),
  // "Otros" (flete, manipuleo, etc.). Se SUMA o RESTA al total según `otros_signo`.
  otros: z.coerce.number().min(0).optional(),
  otros_signo: z.enum(["+", "-"]).optional(),
  // Cantidades override por OTRepuesto.id → cantidad. Si no viene, se usa
  // la cantidad original del req. Permite ajustar al alza/baja en el momento
  // de comprar sin modificar el req base.
  cantidades_override: z.record(z.string(), z.coerce.number().min(0.0001)).optional(),
  // Ítems cuya cantidad en la OC es MENOR a la pedida y logística marcó
  // "Dejar el resto pendiente": el saldo pasa a un ítem nuevo del mismo
  // requerimiento, aprobado y sin OC (mismo efecto que las tijeras "Dividir",
  // pero al generar la OC). Pedido 2026-12-04.
  saldos_pendientes: z.array(z.coerce.number().int().positive()).optional(),
  // Fechas de entrega override por OTRepuesto.id → ISO date (YYYY-MM-DD).
  // Si no viene para un item, se usa la fecha_entrega_esperada global.
  fechas_override: z.record(z.string(), z.string()).optional(),
  // Descripciones override por OTRepuesto.id → texto (lo que aparece en
  // el PDF de la OC). Si no viene, se usa la descripción base del req.
  // Espejo de lo que hace /compras/[id]/editar al modificar oc_descripcion.
  descripciones_override: z.record(z.string(), z.string().trim().max(500)).optional(),
  // Items "libres" agregados desde el editor de OC — no vienen de un
  // OTRepuesto existente. Se crean como OTRepuesto con solo_para_oc=true
  // (no aparecen en /requerimientos ni vistas de OT, solo en el editor/PDF
  // de la OC).
  items_libres: z.array(z.object({
    codigo: z.string().trim().nullable().optional(),
    descripcion: z.string().trim().min(1),
    unidad_medida: z.string().trim().optional(),
    cantidad: z.coerce.number().positive(),
    precio_unitario: z.coerce.number().min(0),
    fecha_entrega: z.string().nullable().optional(),
    // OT a la que va el costo del ítem libre. Obligatoria si los requerimientos
    // de la OC son de varias OTs (antes se asumía la primera).
    ot_id: z.coerce.number().int().positive().optional().nullable(),
    orden_trabajo_interna_id: z.coerce.number().int().positive().optional().nullable(),
  })).optional(),
});

const IGV_PCT = new Prisma.Decimal("0.18");
const ONE_PLUS_IGV = new Prisma.Decimal(1).plus(IGV_PCT);
const MAX_NUMERO_PO_RETRIES = 5;

// Genera el próximo numero_po con formato {YY}{NNNN} (correlativo global por año).
// El prefijo "D" fue removido por pedido del usuario — ahora empieza con el año.
async function siguienteNumeroPO(tx: Prisma.TransactionClient, prefix: string): Promise<string> {
  const ultima = await tx.compra.findFirst({
    where: { numero_po: { startsWith: prefix } },
    orderBy: { numero_po: "desc" },
    select: { numero_po: true },
  });
  let seq = 1;
  if (ultima) {
    const lastNum = parseInt(ultima.numero_po.substring(prefix.length), 10);
    if (!Number.isNaN(lastNum)) seq = lastNum + 1;
  }
  return `${prefix}${String(seq).padStart(4, "0")}`;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = Schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Validación", detail: parsed.error.flatten() },
        { status: 400 },
      );
    }
    const d = parsed.data;
    const ubicacion_codigo = d.ubicacion_codigo ?? d.almacen_id ?? null;
    const monedaInput = (d.moneda ?? "USD").toUpperCase();
    const moneda_codigo = monedaInput === "PEN" ? "SOL" : monedaInput;
    // Tomar el nombre del usuario logueado (NextAuth) para que aparezca en el
    // PDF como "Elaborado por" y matchee con la firma en /public/firmas/.
    // El campo `usuario` del body queda como fallback por compatibilidad.
    const usuarioSesion = await getAuditUser(req);
    // Preferimos SIEMPRE el nombre real de la sesión. Solo caemos al
    // `d.usuario` del body si además NO es el genérico "Logistica" (ese
    // valor causaba que el PDF pintara la firma de Miriam vía alias, aunque
    // el creador real fuera otro).
    const bodyUsuarioLimpio = (typeof d.usuario === "string" && d.usuario.trim().toLowerCase() !== "logistica")
      ? d.usuario
      : null;
    const usuario = usuarioSesion || bodyUsuarioLimpio || "Logistica";

    // Antes era "D26", ahora solo "26" (los 2 dígitos del año).
    const prefix = new Date().getFullYear().toString().slice(-2);

    // Timeout extendido — la transacción puede tener decenas de operaciones
    // (1 createMany + N upserts cotizacion + N updates de override + creates
    // de historial + recalcular estado por OT). Con el default de 5s se
    // disparaba el bug "hay que intentar 3 veces para que cree la OC".
    // maxWait sube a 10s porque el pool puede tardar bajo carga.
    const result = await prisma.$transaction(async (tx) => {
      // Cargamos sólo requerimientos que NO estén ya asignados a una OC.
      const repuestos = await tx.oTRepuesto.findMany({
        where: { id: { in: d.repuesto_ids }, po_id: null },
        include: {
          orden_trabajo: { select: { id: true, ot: true } },
          orden_trabajo_interna: { select: { id: true, ot: true } },
        },
      });
      if (repuestos.length === 0) {
        throw Object.assign(
          new Error("Ninguno de los requerimientos está disponible (todos ya tienen OC)"),
          { code: "NO_DISPONIBLES" },
        );
      }
      if (repuestos.length !== d.repuesto_ids.length) {
        const encontrados = new Set(repuestos.map((r) => r.id));
        const faltantes = d.repuesto_ids.filter((id) => !encontrados.has(id));
        throw Object.assign(
          new Error(`Requerimientos no disponibles (ya asignados o inexistentes): ${faltantes.join(", ")}`),
          { code: "PARCIAL" },
        );
      }

      // Validación: TODO ítem debe estar APROBADO antes de generar la OC.
      // Sin esto, se podian comprar reqs en BORRADOR / SIN_APROBACION /
      // DESAPROBADO / ANULADO, saltandose el paso de aprobacion — el flujo
      // requiere que el aprobador valide precios y cantidad antes de que
      // se emita la OC al proveedor.
      const noAprobados = repuestos.filter(
        (r) => r.status_requerimiento_codigo !== "APROBADO",
      );
      if (noAprobados.length > 0) {
        const labels = noAprobados
          .map((r) => `${r.nro_req ?? `#${r.id}`}/${r.item_req ?? "-"} (${r.status_requerimiento_codigo ?? "sin estado"})`)
          .slice(0, 10)
          .join(", ");
        const extra = noAprobados.length > 10 ? ` y ${noAprobados.length - 10} más` : "";
        throw Object.assign(
          new Error(
            `No se puede crear la OC: ${noAprobados.length} item(s) no están APROBADOS (${labels}${extra}). Pasalos por Aprobaciones antes de generar la OC.`,
          ),
          {
            code: "NOT_APPROVED",
            no_aprobados_ids: noAprobados.map((r) => r.id),
          },
        );
      }

      // Validación: TODO ítem debe tener precio_unitario > 0 antes de crear la OC.
      const sinPrecio = repuestos.filter((r) => {
        const p = Number(r.precio_unitario ?? 0);
        return !Number.isFinite(p) || p <= 0;
      });
      if (sinPrecio.length > 0) {
        const labels = sinPrecio
          .map((r) => `${r.nro_req ?? `#${r.id}`}/${r.item_req ?? "-"}`)
          .join(", ");
        throw Object.assign(
          new Error(
            `No se puede crear la OC: ${sinPrecio.length} item(s) sin precio unitario (${labels}). Asigná un precio antes de generar la OC.`,
          ),
          {
            code: "SIN_PRECIO",
            sin_precio_ids: sinPrecio.map((r) => r.id),
          },
        );
      }

      // Calcular totales con Prisma.Decimal para no perder precisión.
      // `cantidades_override` permite usar una cantidad distinta a la del req
      // (ajuste al alza/baja al momento de comprar). Solo se aplica si el id
      // del req está en el mapa; si no, se usa rep.cantidad.
      const overrideCant = d.cantidades_override ?? {};
      const aplicaIgv = d.aplica_igv ?? true;
      const igvFactor = aplicaIgv ? IGV_PCT : new Prisma.Decimal(0);
      const onePlusIgv = aplicaIgv ? ONE_PLUS_IGV : new Prisma.Decimal(1);

      let subtotal = new Prisma.Decimal(0);
      const detallesData: Prisma.CompraDetalleCreateManyInput[] = [];

      // Servicios externos recibidos por seguimiento ANTES de la OC (y sus
      // ítems asociados, que llegan instalados en el componente): la línea
      // nace ya recibida para que no aparezca en Ingreso de PO.
      const yaRecibido = (r: { cantidad: Prisma.Decimal; cantidad_recibida: Prisma.Decimal | null }) =>
        Number(r.cantidad) > 0 && Number(r.cantidad_recibida ?? 0) >= Number(r.cantidad) - 0.0001;

      for (const rep of repuestos) {
        const precio = new Prisma.Decimal(rep.precio_unitario ?? 0);
        const cantSrc = overrideCant[String(rep.id)] ?? rep.cantidad;
        const cant = new Prisma.Decimal(cantSrc);
        const itemSub = precio.mul(cant);
        subtotal = subtotal.plus(itemSub);

        if (rep.material_id) {
          const itemImp = itemSub.mul(igvFactor);
          const itemTotal = itemSub.mul(onePlusIgv);
          detallesData.push({
            compra_id: 0, // se setea tras crear la compra
            material_id: rep.material_id,
            cantidad: cant,
            ...(yaRecibido(rep) ? { cantidad_recibida: cant } : {}),
            precio_unitario: precio,
            subtotal: itemSub,
            impuesto: itemImp,
            total: itemTotal,
          });
        }
      }

      // Sumar items libres al subtotal (no crean CompraDetalle, son OTRepuesto
      // con solo_para_oc=true creados después del compra.create).
      const itemsLibres = d.items_libres ?? [];
      for (const il of itemsLibres) {
        const itemSub = new Prisma.Decimal(il.precio_unitario).mul(new Prisma.Decimal(il.cantidad));
        subtotal = subtotal.plus(itemSub);
      }

      // Descuento + "otros" (signo configurable) se aplican a nivel cabecera.
      const descuento = new Prisma.Decimal(d.descuento ?? 0);
      const otrosVal = new Prisma.Decimal(d.otros ?? 0);
      const otrosFirmado = d.otros_signo === "-" ? otrosVal.neg() : otrosVal;
      // Base imponible = subtotal - descuento (no puede ir bajo 0).
      const baseImponible = Prisma.Decimal.max(new Prisma.Decimal(0), subtotal.minus(descuento));
      const impuesto = baseImponible.mul(igvFactor);
      const total = baseImponible.plus(impuesto).plus(otrosFirmado);

      // Construir el nombre descriptivo: "OT-{codigos} · {Proveedor}".
      // Si vino del cliente lo respetamos; si no, lo auto-generamos.
      // `ot` ahora es number — lo casteamos a string para mostrar como código.
      const otsUnicas = [...new Set(repuestos.map((r) => r.orden_trabajo?.ot != null ? String(r.orden_trabajo.ot) : null).filter(Boolean) as string[])];
      const proveedor = await tx.proveedor.findUnique({
        where: { id: d.proveedor_id },
        select: { razon_social: true, nombre_comercial: true },
      });
      const provLabel = proveedor?.nombre_comercial ?? proveedor?.razon_social ?? `Prov.${d.proveedor_id}`;
      const otsLabel = otsUnicas.length === 0
        ? "Sin OT"
        : otsUnicas.length <= 3
        ? `OT ${otsUnicas.join(", ")}`
        : `OT ${otsUnicas.slice(0, 3).join(", ")} +${otsUnicas.length - 3}`;
      const nombreAuto = `${otsLabel} · ${provLabel}`;
      const nombreFinal = (d.nombre?.trim() || nombreAuto).slice(0, 300);

      // Generar numero_po con reintento por colisión P2002.
      let compraCreada: Awaited<ReturnType<typeof tx.compra.create>> | null = null;
      let lastError: unknown = null;
      for (let intento = 0; intento < MAX_NUMERO_PO_RETRIES; intento++) {
        const numero_po = await siguienteNumeroPO(tx, prefix);
        try {
          compraCreada = await tx.compra.create({
            data: {
              numero_po,
              numero_req: d.ref_pedido?.trim() || null,
              nombre: nombreFinal,
              proveedor_id: d.proveedor_id,
              ubicacion_codigo,
              // Antes: new Date() → toma la hora del server (UTC en Railway).
              // A las 20:00 hora Lima ya son 01:00 UTC del día siguiente y
              // Postgres guardaba el día siguiente en la Fecha Emisión.
              // hoyEnLima() devuelve el día actual en Lima como mediodía UTC,
              // que Postgres almacena correctamente en @db.Date.
              fecha_solicitud: hoyEnLima(),
              fecha_entrega_esperada: parseDateOnly(d.fecha_entrega_esperada),
              status_oc_codigo: "PEND_OC",
              subtotal,
              descuento,
              impuesto,
              otros: otrosFirmado,
              total,
              moneda_codigo,
              aplica_igv: aplicaIgv,
              // Para CONTADO forzamos dias_credito a 0 aunque el cliente
              // mande otra cosa — evita disonancias en reportes.
              tipo_pago: d.tipo_pago || null,
              dias_credito: d.tipo_pago === "CONTADO" ? 0 : (d.dias_credito ?? null),
              observaciones: d.observaciones || `OC generada desde ${repuestos.length} requerimiento(s)`,
              // Overrides opcionales del proveedor (solo si el usuario los
              // envio desde el form). Trim/null-out para no persistir "".
              proveedor_nombre_override: d.proveedor_nombre_override?.trim() || null,
              proveedor_ruc_override: d.proveedor_ruc_override?.trim() || null,
              usuario_solicita: usuario,
            },
          });
          break;
        } catch (e) {
          if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
            lastError = e;
            continue;
          }
          throw e;
        }
      }
      if (!compraCreada) {
        throw lastError ?? new Error("No se pudo generar numero_po único");
      }
      const compra = compraCreada;

      if (detallesData.length > 0) {
        await tx.compraDetalle.createMany({
          data: detallesData.map((det) => ({ ...det, compra_id: compra.id })),
        });
      }

      // Autolearn: si el proveedor NO tiene defaults configurados, los
      // persistimos con los valores usados en esta OC. La próxima vez que
      // se cree una OC con este proveedor, el form los pre-rellenará.
      // Solo se setean los campos que estaban null — los configurados
      // manualmente NO se pisan. El user los puede editar después desde
      // /proveedores.
      const provActual = await tx.proveedor.findUnique({
        where: { id: d.proveedor_id },
        select: {
          moneda_default: true, tipo_pago_default: true,
          dias_credito_default: true, aplica_igv_default: true,
        },
      });
      if (provActual) {
        const updateProv: Record<string, unknown> = {};
        if (provActual.moneda_default == null && moneda_codigo) {
          updateProv.moneda_default = moneda_codigo;
        }
        if (provActual.tipo_pago_default == null && d.tipo_pago) {
          updateProv.tipo_pago_default = d.tipo_pago;
        }
        if (provActual.dias_credito_default == null && d.dias_credito != null && d.tipo_pago !== "CONTADO") {
          updateProv.dias_credito_default = d.dias_credito;
        }
        if (provActual.aplica_igv_default == null) {
          updateProv.aplica_igv_default = aplicaIgv;
        }
        if (Object.keys(updateProv).length > 0) {
          await tx.proveedor.update({
            where: { id: d.proveedor_id },
            data: updateProv,
          });
        }
      }

      // Actualizar el histórico de precios por proveedor (cotizacion_proveedor).
      // Esto deja registrado el precio efectivo de compra en el histórico de
      // /compras/historico, evitando que una cotización manual obsoleta pise el
      // precio recién comprado.
      const now = new Date();
      for (const rep of repuestos) {
        if (!rep.material_id) continue;
        const precio = new Prisma.Decimal(rep.precio_unitario ?? 0);
        if (precio.lte(0)) continue;
        await tx.cotizacionProveedor.upsert({
          where: {
            material_id_proveedor_id: {
              material_id: rep.material_id,
              proveedor_id: d.proveedor_id,
            },
          },
          create: {
            material_id: rep.material_id,
            proveedor_id: d.proveedor_id,
            precio_unitario: precio,
            moneda_codigo,
            observaciones: `Precio de OC ${compra.numero_po}`,
            usuario,
            fecha: now,
          },
          update: {
            precio_unitario: precio,
            moneda_codigo,
            observaciones: `Precio de OC ${compra.numero_po}`,
            usuario,
            fecha: now,
          },
        });
      }

      // Asignar po_id sólo a los que seguían disponibles (race-safe).
      // Una vez creada la OC, el item sale de PEND_OC y entra a PROCESO.
      const assigned = await tx.oTRepuesto.updateMany({
        where: { id: { in: repuestos.map((r) => r.id) }, po_id: null },
        data: {
          po_id: compra.id,
          nro_oc: compra.numero_po,
          fecha_oc: new Date(),
          fecha_entrega_esperada: parseDateOnly(d.fecha_entrega_esperada),
          status_oc_codigo: "PROCESO",
        },
      });
      // Líneas ya recibidas por el seguimiento de servicios externos → COMPLETO
      // (no hay nada que ingresar por almacén para ellas).
      const idsYaRecibidos = repuestos.filter(yaRecibido).map((r) => r.id);
      if (idsYaRecibidos.length > 0) {
        await tx.oTRepuesto.updateMany({
          where: { id: { in: idsYaRecibidos } },
          data: { status_oc_codigo: "COMPLETO" },
        });
      }
      // Servicios externos (SER): si hay OC, la cotización ya fue aceptada
      // (acordado 2026-10-23). Un SER sin seguimiento (o devuelto) recibe su
      // envío con cotización ACEPTADA y queda Incompleto a la espera de la
      // llegada; uno en cotización pasa a aceptada. Así la llegada se registra
      // siempre desde Servicios externos / Requerimientos sin pasos extra.
      // Los envíos que se crean acá salen juntos con la OC: comparten lote
      // (UN seguimiento conjunto, no uno por servicio). Si al final solo se
      // creó uno, queda individual (lote_id NULL, misma regla que /envios).
      let seguimientosCreados = 0;
      let cotizacionesAceptadas = 0;
      const loteOC = randomUUID();
      for (const rep of repuestos) {
        if (rep.tipo_codigo !== "SER" || yaRecibido(rep)) continue;
        const r = await alinearSeguimientoConOC(tx, rep.id, { id: compra.id, numero_po: compra.numero_po }, usuario, loteOC);
        if (r === "creado") seguimientosCreados++;
        else if (r === "aceptado") cotizacionesAceptadas++;
      }
      if (seguimientosCreados === 1) {
        await tx.servicioEnvio.updateMany({ where: { lote_id: loteOC }, data: { lote_id: null } });
      }
      // Persistir cantidades override (oc_cantidad) item por item. Solo
      // se actualizan los que el front mandó en el mapa — el resto queda
      // con cantidad = rep.cantidad original.
      for (const [idStr, cant] of Object.entries(overrideCant)) {
        const id = Number(idStr);
        if (!Number.isFinite(id)) continue;
        await tx.oTRepuesto.update({
          where: { id },
          data: { oc_cantidad: new Prisma.Decimal(cant) },
        });
      }
      // Saldo pendiente: el ítem queda con lo que va en esta OC y el resto
      // pasa a un ítem nuevo (clon del req tal como estaba ANTES de la OC:
      // aprobado, sin OC, listo para otra OC).
      const saldosCreados: string[] = [];
      for (const idSaldo of new Set(d.saldos_pendientes ?? [])) {
        const rep = repuestos.find((r) => r.id === idSaldo);
        const cantOC = overrideCant[String(idSaldo)];
        if (!rep || cantOC == null) continue;
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { orden_trabajo: _ot, orden_trabajo_interna: _oti, ...repBase } = rep;
        const n = await dejarSaldoPendiente(tx, repBase, Number(cantOC), compra.numero_po, usuario);
        if (n) saldosCreados.push(`${rep.nro_req}/${n.item_req} (${Number(n.cantidad)})`);
      }
      // Fechas de entrega override por item. Si vienen, pisan la fecha
      // global que se aplicó en el updateMany anterior — el updateMany usa
      // d.fecha_entrega_esperada como default cuando el item no tiene
      // override propia.
      const fechasOverride = d.fechas_override ?? {};
      for (const [idStr, fechaISO] of Object.entries(fechasOverride)) {
        const id = Number(idStr);
        if (!Number.isFinite(id)) continue;
        const fecha = parseDateOnly(fechaISO);
        if (!fecha) continue;
        await tx.oTRepuesto.update({
          where: { id },
          data: { fecha_entrega_esperada: fecha },
        });
      }
      // Descripciones override por item — persistimos en oc_descripcion.
      // Cuando el editor de OC vuelva a abrir esta compra, leerá esos
      // textos en vez de los originales del req.
      const descripcionesOverride = d.descripciones_override ?? {};
      for (const [idStr, descripcion] of Object.entries(descripcionesOverride)) {
        const id = Number(idStr);
        if (!Number.isFinite(id)) continue;
        const limpio = (descripcion ?? "").trim();
        if (!limpio) continue;
        await tx.oTRepuesto.update({
          where: { id },
          data: { oc_descripcion: limpio },
        });
      }
      if (assigned.count !== repuestos.length) {
        throw Object.assign(
          new Error("Conflicto: otro proceso asignó parte de los requerimientos"),
          { code: "RACE" },
        );
      }

      // Crear items libres (solo_para_oc=true) — no vienen de un req, son
      // filas que el user agregó en el editor de OC. NO aparecen en
      // /requerimientos ni vistas de OT, solo en el editor y PDF de la OC.
      if (itemsLibres.length > 0) {
        // OT de los items libres: primera OT externa entre los reqs
        // vinculados; si la OC es de OT INTERNA (reqs sin ot_id), se cuelgan
        // de la interna. Sin este fallback quedaban huérfanos y la columna
        // "OT" del PDF salía vacía (caso OC 260255/260281/260282, 2026-08-28).
        const otIdLibres = repuestos.find((r) => r.ot_id != null)?.ot_id ?? null;
        const otInternaIdLibres = repuestos.find((r) => r.orden_trabajo_interna_id != null)?.orden_trabajo_interna_id ?? null;
        // OTs de los requerimientos de esta OC. Con más de una, cada ítem libre
        // tiene que decir a cuál va (mismo control que el editor de OC).
        const otsOC = new Map<string, { ot_id: number | null; orden_trabajo_interna_id: number | null }>();
        for (const r of repuestos) {
          if (r.ot_id != null) otsOC.set(`E${r.ot_id}`, { ot_id: r.ot_id, orden_trabajo_interna_id: null });
          else if (r.orden_trabajo_interna_id != null) otsOC.set(`I${r.orden_trabajo_interna_id}`, { ot_id: null, orden_trabajo_interna_id: r.orden_trabajo_interna_id });
        }
        const otDeLibre = (il: { ot_id?: number | null; orden_trabajo_interna_id?: number | null; descripcion: string }) => {
          const k = il.ot_id != null ? `E${il.ot_id}` : il.orden_trabajo_interna_id != null ? `I${il.orden_trabajo_interna_id}` : null;
          if (k) {
            const ot = otsOC.get(k);
            if (!ot) throw Object.assign(new Error(`La OT elegida para "${il.descripcion}" no es de ningún requerimiento de esta OC`), { code: "OT_INVALIDA" });
            return ot;
          }
          if (otsOC.size > 1) {
            throw Object.assign(new Error(`Los requerimientos de esta OC son de ${otsOC.size} OTs: elegí la OT del ítem libre "${il.descripcion}"`), { code: "OT_REQUERIDA" });
          }
          return { ot_id: otIdLibres, orden_trabajo_interna_id: otIdLibres ? null : otInternaIdLibres };
        };
        // OC de servicio (SER) cuyos servicios ya llegaron por el seguimiento:
        // los ítems libres son lo que el proveedor usó en el servicio y
        // llegaron con él → nacen recibidos (no pasan por Ingreso de PO).
        const sersOC = repuestos.filter((r) => r.tipo_codigo === "SER");
        const libresYaRecibidos = sersOC.length > 0 && sersOC.every(yaRecibido);
        const llegadaSer = sersOC.map((r) => r.fecha_entrega_real).find((x) => x != null) ?? hoyEnLima();
        for (const il of itemsLibres) {
          const otLibre = otDeLibre(il);
          await tx.oTRepuesto.create({
            data: {
              ot_id: otLibre.ot_id,
              orden_trabajo_interna_id: otLibre.orden_trabajo_interna_id,
              po_id: compra.id,
              nro_oc: compra.numero_po,
              fecha_oc: new Date(),
              status_oc_codigo: libresYaRecibidos ? "COMPLETO" : "PROCESO",
              ...(libresYaRecibidos
                ? { cantidad_recibida: new Prisma.Decimal(il.cantidad), fecha_entrega_real: llegadaSer }
                : {}),
              status_requerimiento_codigo: "APROBADO",
              tipo_codigo: "CAD",
              material_codigo: il.codigo ?? null,
              descripcion: il.descripcion,
              unidad_medida: il.unidad_medida ?? "UNIDAD",
              cantidad: new Prisma.Decimal(il.cantidad),
              precio_unitario: new Prisma.Decimal(il.precio_unitario),
              moneda: moneda_codigo,
              fecha_entrega_esperada: il.fecha_entrega ? parseDateOnly(il.fecha_entrega) : parseDateOnly(d.fecha_entrega_esperada),
              solo_para_oc: true,
              es_adicional: true,
              usuario_solicita: usuario,
            },
          });
        }
      }

      // Historial polimórfico: separar OTs externas e internas.
      const otIdsExternas = Array.from(
        new Set(repuestos.map((r) => r.ot_id).filter((x): x is number => x != null)),
      );
      const otIdsInternas = Array.from(
        new Set(repuestos.map((r) => r.orden_trabajo_interna_id).filter((x): x is number => x != null)),
      );
      for (const otId of otIdsExternas) {
        const itemsOT = repuestos.filter((r) => r.ot_id === otId).length;
        await tx.oTHistorial.create({
          data: {
            ot_id: otId,
            tipo_operacion: "Otro",
            descripcion: `Generación de OC ${compra.numero_po} con ${itemsOT} item(s)`,
            usuario,
            datos_adicionales: JSON.stringify({ po_id: compra.id, numero_po: compra.numero_po }),
          },
        });
      }
      for (const otInternaId of otIdsInternas) {
        const itemsOT = repuestos.filter((r) => r.orden_trabajo_interna_id === otInternaId).length;
        await tx.oTHistorial.create({
          data: {
            orden_trabajo_interna_id: otInternaId,
            tipo_operacion: "Otro",
            descripcion: `Generación de OC ${compra.numero_po} con ${itemsOT} item(s)`,
            usuario,
            datos_adicionales: JSON.stringify({ po_id: compra.id, numero_po: compra.numero_po }),
          },
        });
      }

      // Auto-update del estado de recursos de cada OT tocada — al crear
      // la OC, los reqs pasan de "Recursos solicitados" → "En espera de
      // recursos" automáticamente.
      const otsExt = [...new Set(repuestos.map((r) => r.ot_id).filter((x): x is number => x != null))];
      const otsInt = [...new Set(repuestos.map((r) => r.orden_trabajo_interna_id).filter((x): x is number => x != null))];
      for (const oid of otsExt) await recalcularRecursosStatusOT(tx, oid);
      for (const oid of otsInt) await recalcularRecursosStatusOTInterna(tx, oid);

      return { compra, items: repuestos.length, seguimientosCreados, cotizacionesAceptadas };
    }, {
      // Subimos el timeout del default (5s) a 30s para alojar tx grandes
      // (muchos items + autolearn proveedor + recalcular OTs). maxWait sube
      // a 10s porque el pool puede tardar bajo carga concurrente.
      timeout: 30_000,
      maxWait: 10_000,
    });

    const extraSer = [
      result.seguimientosCreados > 0 ? `seguimiento creado para ${result.seguimientosCreados} servicio(s) con cotización aceptada` : null,
      result.cotizacionesAceptadas > 0 ? `cotización aceptada en ${result.cotizacionesAceptadas} servicio(s)` : null,
    ].filter(Boolean).join("; ");
    return NextResponse.json(
      {
        message: `OC ${result.compra.numero_po} creada con ${result.items} item(s)` + (extraSer ? ` · ${extraSer}` : ""),
        compra: result.compra,
        seguimientos_creados: result.seguimientosCreados,
        cotizaciones_aceptadas: result.cotizacionesAceptadas,
      },
      { status: 201 },
    );
  } catch (error: unknown) {
    const err = error as { code?: string; message?: string; sin_precio_ids?: number[]; no_aprobados_ids?: number[] };
    if (err?.code === "NO_DISPONIBLES" || err?.code === "PARCIAL" || err?.code === "RACE") {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    if (err?.code === "OT_REQUERIDA" || err?.code === "OT_INVALIDA") {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    if (err?.code === "SIN_PRECIO") {
      return NextResponse.json(
        { error: err.message, sin_precio_ids: err.sin_precio_ids ?? [] },
        { status: 400 },
      );
    }
    if (err?.code === "NOT_APPROVED") {
      return NextResponse.json(
        { error: err.message, no_aprobados_ids: err.no_aprobados_ids ?? [] },
        { status: 400 },
      );
    }
    console.error("POST /api/compras/crear-oc error:", error);
    const msg = error instanceof Error ? error.message : "Error al crear OC";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
