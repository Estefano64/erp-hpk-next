"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Typography, Card, Tabs, Table, Tag, Space, Button, Input, Select, Row, Col,
  Popconfirm, Empty, Tooltip, Popover, Divider, Badge, App,
  Alert, Segmented, Modal, Upload, DatePicker,
} from "antd";
import type { UploadFile } from "antd";
import {
  CheckOutlined, CloseOutlined, ReloadOutlined, EyeOutlined, FileProtectOutlined,
  ShoppingCartOutlined, InboxOutlined, InfoCircleOutlined, HistoryOutlined,
  ClockCircleOutlined, PaperClipOutlined, DeleteOutlined, WarningOutlined,
} from "@ant-design/icons";
import { uploadToR2 } from "@/lib/r2-client";
import type { ColumnsType } from "antd/es/table";
import dayjs, { type Dayjs } from "dayjs";
import { brand } from "@/lib/theme";
import { useResponsive, modalWidth } from "@/lib/responsive";
import {
  numeracionColumn, paginacionEstandar, PAGINATION_PAGE_SIZE,
  useColumnasOcultas, ColumnasToggleButton, visibleColumns, filtroPorColumna,
  useColumnasRedimensionables, useTablaFiltrada, columnasParaExcel, type ColumnasConExcel,
} from "@/lib/tables";
import { ExportarExcelButton } from "@/components/ExportarExcelButton";
import { useCachedFetch } from "@/lib/useCachedFetch";

import { formatDateOnly, formatDateOnlyShort, dateOnlyLocal } from "@/lib/dates";
import { formatOtCodigo, formatOtInternaCodigo } from "@/lib/ot-formato";
import { R2FileLink } from "@/components/R2FileLink";
import CompraDetalleModal from "@/components/modules/compras/CompraDetalleModal";
import {
  montoEnUSD, estadoLiberacion, nombreNivel, puedeFirmarNivel,
  tieneAlgunNivel, type TipoDocLiberacion,
} from "@/lib/aprobacion-montos";
const { Title, Text } = Typography;

// ── Semáforo de liberación A/B/C (esquema multi-nivel 2026-08-11) ─────────
// Cada documento se clasifica por monto USD; muestra un chip por nivel
// requerido: verde = firmado, azul = siguiente en turno, gris = en cola.
interface FirmaLiberacion {
  nivel: string;
  liberado_por: string;
  fecha_liberacion: string;
  comentario: string | null;
}

function LiberacionChips({ tipo, montoUSD, firmas }: {
  tipo: TipoDocLiberacion;
  montoUSD: number;
  firmas: FirmaLiberacion[];
}) {
  const est = estadoLiberacion(tipo, montoUSD, firmas.map((f) => f.nivel));
  if (est.requeridos.length === 0) {
    return (
      <Tooltip title="Menor a US$ 1,000: la libera quien la elaboró (o un aprobador)">
        <Tag style={{ margin: 0 }}>Auto</Tag>
      </Tooltip>
    );
  }
  return (
    <Space size={2}>
      {est.requeridos.map((nivel) => {
        const firma = firmas.find((f) => f.nivel === nivel);
        const esSiguiente = est.siguiente === nivel;
        const titulo = firma
          ? `Nivel ${nivel} (${nombreNivel(tipo, nivel)}) — liberado por ${firma.liberado_por} el ${dayjs(firma.fecha_liberacion).format("DD/MM/YYYY HH:mm")}${firma.comentario ? ` — ${firma.comentario}` : ""}`
          : esSiguiente
            ? `Nivel ${nivel} (${nombreNivel(tipo, nivel)}) — SIGUIENTE en firmar`
            : `Nivel ${nivel} (${nombreNivel(tipo, nivel)}) — en cola (espera al nivel anterior)`;
        return (
          <Tooltip key={nivel} title={titulo}>
            <Tag
              color={firma ? "green" : esSiguiente ? "blue" : "default"}
              style={{ margin: 0, fontWeight: 600 }}
            >
              {firma ? `${nivel} ✓` : nivel}
            </Tag>
          </Tooltip>
        );
      })}
    </Space>
  );
}

// Texto legible de la liberación para el Excel (equivale a los chips de la tabla).
function liberacionTexto(tipo: TipoDocLiberacion, montoUSD: number, firmas: FirmaLiberacion[]): string {
  const est = estadoLiberacion(tipo, montoUSD, firmas.map((f) => f.nivel));
  if (est.requeridos.length === 0) return "Auto";
  return est.requeridos
    .map((nivel) => (firmas.some((f) => f.nivel === nivel) ? `${nivel} ✓` : `${nivel} pendiente`))
    .join(", ");
}

// Monto USD de un req (mismo criterio que el server: precio del req con
// fallback a catálogo, × cantidad, convertido a USD).
function montoUsdReq(r: { precio_unitario: number | string | null; moneda: string | null; cantidad: number | string; material: { precio: number | string | null; moneda_codigo: string | null } | null }): number {
  const usaReq = r.precio_unitario != null;
  const unit = usaReq ? Number(r.precio_unitario) : (r.material?.precio != null ? Number(r.material.precio) : 0);
  const mon = usaReq ? (r.moneda ?? "USD") : (r.material?.moneda_codigo ?? "USD");
  return montoEnUSD((Number.isFinite(unit) ? unit : 0) * Number(r.cantidad ?? 0), mon);
}

// ── Tipos del payload del endpoint /api/aprobaciones ──────────────────────
interface OCItem {
  id: number;
  nro_req: string | null;
  item_req: number | null;
  descripcion: string | null;
  cantidad: number | string;
  precio_unitario: number | string | null;
  comentario_aprobacion?: string | null;
  material: { codigo: string; descripcion: string } | null;
  orden_trabajo: { id: number; ot: string | number | null; tipo_codigo?: string | null } | null;
  orden_trabajo_interna?: { id: number; ot: string | number | null } | null;
  // Adjuntos cargados al crear el requerimiento — el aprobador de OC los
  // ve antes de aceptar para revisar cotizaciones/specs/fotos.
  adjuntos?: { id: number; nombre_archivo: string; r2_key: string; tamano: number }[];
}
interface OCDetalle {
  id: number;
  cantidad: number | string;
  precio_unitario: number | string;
  total: number | string;
  material: { codigo: string; descripcion: string } | null;
}
interface OCPendiente {
  id: number;
  numero_po: string;
  fecha_solicitud: string;
  fecha_entrega_esperada: string | null;
  status_oc_codigo: string | null;
  subtotal: number | string;
  impuesto: number | string;
  total: number | string;
  moneda_codigo: string | null;
  usuario_solicita: string;
  observaciones: string | null;
  proveedor: { id: number; razon_social: string; ruc: string | null } | null;
  orden_trabajo: { id: number; ot: string | number | null; tipo_codigo?: string | null } | null;
  ubicacion: { codigo: string; nombre: string } | null;
  ot_repuestos: OCItem[];
  detalles: OCDetalle[];
  // Firmas de liberación A/B/C ya estampadas.
  liberaciones?: FirmaLiberacion[];
}
interface ReqPendiente {
  id: number;
  ot_id: number;
  nro_req: string | null;
  item_req: number | null;
  tipo_codigo: string | null;
  descripcion: string | null;
  cantidad: number | string;
  unidad_medida: string | null;
  precio_unitario: number | string | null;
  precio_venta: number | string | null;
  moneda: string | null;
  fecha_solicitud: string;
  fecha_requerida: string | null;
  usuario_solicita: string;
  orden_trabajo: {
    id: number; ot: string | number | null; tipo_codigo?: string | null;
    descripcion: string | null;
    cod_rep_flota: string | null;
    cliente: { codigo: string; razon_social: string; nombre_comercial: string | null } | null;
    // Adjuntos de etapa 'po_cliente' de la OT (array con 0 o 1 id) — flag para
    // derivar la columna "Estado PO" (Con PO / Pdt de PO).
    adjuntos?: { id: number }[];
  } | null;
  // Req de OT interna (mantenimiento): orden_trabajo viene null y la OT es esta.
  orden_trabajo_interna?: { id: number; ot: string | number | null; descripcion: string | null; equipo_codigo: string | null } | null;
  observaciones: string | null;
  material: { codigo: string; descripcion: string; precio: number | string | null; moneda_codigo: string | null; stock_actual: number | string | null } | null;
  status_requerimiento: { codigo: string; nombre: string } | null;
  adjuntos?: { id: number; nombre_archivo: string; r2_key: string; tamano: number }[];
  // Si el req ya está pegado a una OC (po_id != null), mostramos un tag
  // "Con PO 4504XXX" para que el aprobador sepa que ya hay compra emitida.
  po_id?: number | null;
  nro_oc?: string | null;
  compra?: { id: number; numero_po: string; status_oc_codigo: string | null } | null;
  // Cromados: 4º de la OT o pieza repetida (lo calcula /api/aprobaciones). Solo aviso.
  avisos_cromado?: string[];
  // Firmas de liberación A/B ya estampadas.
  liberaciones?: FirmaLiberacion[];
}
interface HistorialItem {
  tipo: "OC" | "RQ";
  id: number;
  ref: string;
  descripcion: string;
  total: number | null;
  moneda: string | null;
  ot: string | null;
  ot_id: number | null;
  ot_interna?: boolean;
  usuario: string | null;
  fecha: string | null;
  nuevo_estado: string;
}

// ── OT "de" una OC / un requerimiento ────────────────────────────────────
// Las OCs no guardan ot_id en cabecera (Crear OC admite varias OTs por compra),
// así que la OT se deriva de los items. Los reqs de OT interna no tienen
// orden_trabajo: se usa orden_trabajo_interna con prefijo OI.
interface OtRef { id: number; codigo: string; interna: boolean }
const rutaOt = (o: OtRef) => (o.interna ? `/ordenes-trabajo-internas/${o.id}` : `/ordenes-trabajo/${o.id}`);
function otsDeOC(o: OCPendiente): OtRef[] {
  if (o.orden_trabajo?.ot != null) return [{ id: o.orden_trabajo.id, codigo: formatOtCodigo(o.orden_trabajo.ot, o.orden_trabajo.tipo_codigo), interna: false }];
  const vistos = new Map<string, OtRef>();
  for (const it of o.ot_repuestos ?? []) {
    if (it.orden_trabajo?.ot != null) {
      const k = `E${it.orden_trabajo.id}`;
      if (!vistos.has(k)) vistos.set(k, { id: it.orden_trabajo.id, codigo: formatOtCodigo(it.orden_trabajo.ot, it.orden_trabajo.tipo_codigo), interna: false });
    } else if (it.orden_trabajo_interna?.ot != null) {
      const k = `I${it.orden_trabajo_interna.id}`;
      if (!vistos.has(k)) vistos.set(k, { id: it.orden_trabajo_interna.id, codigo: formatOtInternaCodigo(it.orden_trabajo_interna.ot), interna: true });
    }
  }
  return [...vistos.values()];
}
const otsDeOCTexto = (o: OCPendiente) => otsDeOC(o).map((x) => x.codigo).join(", ");
function otDeReq(r: ReqPendiente): OtRef | null {
  if (r.orden_trabajo?.ot != null) return { id: r.orden_trabajo.id, codigo: formatOtCodigo(r.orden_trabajo.ot, r.orden_trabajo.tipo_codigo), interna: false };
  if (r.orden_trabajo_interna?.ot != null) return { id: r.orden_trabajo_interna.id, codigo: formatOtInternaCodigo(r.orden_trabajo_interna.ot), interna: true };
  return null;
}
interface AceptacionesPayload {
  ocs_pendientes: OCPendiente[];
  reqs_pendientes: ReqPendiente[];
  historial: HistorialItem[];
  counts: { ocs: number; reqs: number };
}

const TIPO_REQ_COLOR: Record<string, string> = { MAC: "blue", CAD: "orange", SER: "purple" };

// POST con reintentos para errores transientes en flujos bulk (aprobar/rechazar
// N requerimientos). Reintenta si:
//   - el fetch lanza (network fail, offline temporal, DNS)
//   - respuesta 5xx (error del server, casi siempre transient)
//   - respuesta 408 (timeout) o 429 (rate limit)
// NO reintenta si es 4xx (excepto 408/429): esos son errores de estado del
// item (ya aprobado, ya con OC, etc.) y reintentar no los arregla.
// Backoff progresivo: 150ms, 450ms, 1350ms — ~2s en el peor caso por item.
async function postConReintentos(
  url: string,
  init: RequestInit,
  maxIntentos = 3,
): Promise<{ ok: boolean; status: number; error?: string }> {
  let ultimoStatus = 0;
  let ultimoError: string | undefined;
  for (let intento = 0; intento < maxIntentos; intento++) {
    try {
      const res = await fetch(url, init);
      if (res.ok) return { ok: true, status: res.status };
      const esTransient = res.status >= 500 || res.status === 408 || res.status === 429;
      ultimoStatus = res.status;
      const body = await res.json().catch(() => null);
      ultimoError = body?.error ?? `HTTP ${res.status}`;
      if (!esTransient) return { ok: false, status: res.status, error: ultimoError };
    } catch (e) {
      ultimoError = e instanceof Error ? e.message : "Error de red";
    }
    if (intento < maxIntentos - 1) {
      const delay = 150 * Math.pow(3, intento);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  return { ok: false, status: ultimoStatus, error: ultimoError };
}

interface ProveedorOpt { id: number; razon_social: string; ruc: string | null }

export default function AceptacionesPage() {
  const router = useRouter();
  const { message, modal } = App.useApp();
  const { screens } = useResponsive();

  const [data, setData] = useState<AceptacionesPayload | null>(null);
  const [loading, setLoading] = useState(false);

  // Roles del usuario logueado — para pintar qué nivel de liberación puede
  // firmar (el server valida igual; esto es solo UX).
  const [misRoles, setMisRoles] = useState<string[]>([]);
  const [miNombre, setMiNombre] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.user) {
          setMisRoles(Array.isArray(d.user.roles) ? d.user.roles : []);
          setMiNombre(d.user.name ?? null);
        }
      })
      .catch(() => { /* ignore */ });
  }, []);

  // Filtros
  const [filterTipo, setFilterTipo] = useState<"ALL" | "OC" | "RQ">("ALL");
  const [filterOt, setFilterOt] = useState("");
  const [filterProveedor, setFilterProveedor] = useState<number | undefined>();
  // Rango de fechas del historial (server-side). Sin rango: últimas 25;
  // con rango: todo lo del período (tope 500).
  const [histRango, setHistRango] = useState<[Dayjs | null, Dayjs | null] | null>(null);

  // Selección bulk
  const [selOcs, setSelOcs] = useState<number[]>([]);
  const [selReqs, setSelReqs] = useState<number[]>([]);

  // Modal "Aprobar requerimiento" (con campo precio estimado opcional).
  const [aprobarModalReq, setAprobarModalReq] = useState<ReqPendiente | null>(null);
  const [aprobarPrecio, setAprobarPrecio] = useState<number | null>(null);
  const [aprobarMoneda, setAprobarMoneda] = useState<string>("USD");
  const [aprobarComentario, setAprobarComentario] = useState<string>("");
  // 3 campos en la aprobación: descripción corta + detalle largo + comentario.
  // El usuario pidió separar el contexto en piezas para tener una etiqueta
  // resumida en listados (descripcion) y un texto largo opcional (detalle).
  const [aprobarDescripcion, setAprobarDescripcion] = useState<string>("");
  const [aprobarDetalle, setAprobarDetalle] = useState<string>("");
  // Archivos a adjuntar al req durante la aprobación (capturas, cotizaciones,
  // notas escaneadas). Se suben a R2 DESPUÉS de que el req se apruebe OK.
  const [aprobarArchivos, setAprobarArchivos] = useState<UploadFile[]>([]);
  const [aprobarSaving, setAprobarSaving] = useState(false);

  // Tab activo
  const [tab, setTab] = useState<"pendientes" | "historial">("pendientes");

  // Detalle de OC (mismo modal que usa /compras) — lo abre el ojito de la
  // tabla de OCs pendientes, sin navegar fuera de la página.
  const [detalleOcId, setDetalleOcId] = useState<number | null>(null);

  // Paginación por tabla
  const [pageOC, setPageOC] = useState(1);
  const [pageRQ, setPageRQ] = useState(1);
  const [pageHist, setPageHist] = useState(1);
  const [pageSize, setPageSize] = useState(PAGINATION_PAGE_SIZE);

  // Columnas ocultas
  const { ocultas: ocultasOC, setOcultas: setOcultasOC } = useColumnasOcultas("aceptaciones-oc-cols-v1");
  const { ocultas: ocultasRQ, setOcultas: setOcultasRQ } = useColumnasOcultas("aceptaciones-rq-cols-v1");
  const { ocultas: ocultasHist, setOcultas: setOcultasHist } = useColumnasOcultas("aceptaciones-hist-cols-v1");

  // Catálogo de proveedores para filtro
  type Wrapped<T> = { data: T[] } | null;
  const provRes = useCachedFetch<Wrapped<ProveedorOpt>>("/api/proveedores?limit=10000");
  const proveedoresOpts = (provRes?.data ?? []).map((p) => ({
    value: p.id, label: `${p.razon_social}${p.ruc ? ` (${p.ruc})` : ""}`,
  }));

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set("tipo", filterTipo);
      if (filterOt) params.set("ot", filterOt);
      if (filterProveedor) params.set("proveedor_id", String(filterProveedor));
      if (histRango?.[0]) params.set("hist_desde", histRango[0].format("YYYY-MM-DD"));
      if (histRango?.[1]) params.set("hist_hasta", histRango[1].format("YYYY-MM-DD"));
      const res = await fetch(`/api/aprobaciones?${params}`);
      if (res.ok) setData(await res.json());
    } catch {
      message.error("Error al cargar aprobaciones");
    } finally {
      setLoading(false);
    }
  }, [filterTipo, filterOt, filterProveedor, histRango, message]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // ── Acciones individuales ────────────────────────────────────────────
  function aceptarOC(id: number, numero_po: string) {
    // Tres campos opcionales: descripcion (corta), detalle (largo), comentario.
    // El modal usa refs locales por simplicidad (Modal.confirm no maneja
    // estado React fácilmente).
    let descripcion = "";
    let detalle = "";
    let comentario = "";
    modal.confirm({
      title: `Aceptar OC ${numero_po}`,
      content: (
        <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 8 }}>
          <div>
            <Text style={{ fontSize: 12 }}>
              Descripción <Text type="secondary" style={{ fontWeight: 400 }}>(opcional, ≤300)</Text>
            </Text>
            <Input
              maxLength={300}
              placeholder="Resumen breve de la decisión"
              onChange={(e) => { descripcion = e.target.value; }}
              style={{ marginTop: 4 }}
            />
          </div>
          <div>
            <Text style={{ fontSize: 12 }}>
              Detalle            </Text>
            <Input.TextArea
              rows={3}
              placeholder="Motivo, contexto, instrucciones…"
              onChange={(e) => { detalle = e.target.value; }}
              style={{ marginTop: 4 }}
            />
          </div>
          <div>
            <Text style={{ fontSize: 12 }}>
              Comentario            </Text>
            <Input.TextArea
              rows={2}
              maxLength={500}
              showCount
              placeholder="Ej: aprobada con descuento negociado vía email"
              onChange={(e) => { comentario = e.target.value; }}
              style={{ marginTop: 4 }}
            />
          </div>
        </div>
      ),
      okText: "Aceptar OC",
      cancelText: "Cancelar",
      width: 520,
      onOk: () => doAceptarOC(id, numero_po, comentario, descripcion, detalle),
    });
  }
  async function doAceptarOC(
    id: number, numero_po: string,
    comentario: string, descripcion: string, detalle: string,
  ) {
    try {
      const txt = comentario.trim();
      const res = await fetch(`/api/compras/${id}/aceptar`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          comentario: txt || null,
          descripcion: descripcion.trim() || null,
          detalle: detalle.trim() || null,
        }),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok) throw new Error(j?.error ?? "Error al aceptar OC");
      // El server distingue liberación completa ("OC aceptada") de firma
      // parcial ("Nivel A liberado — pendiente: B, C").
      message.success(j?.message ? `OC ${numero_po}: ${j.message}` : `OC ${numero_po} aceptada.`);
      fetchData();
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : "Error");
    }
  }
  // Anular (rechazar) OC desde el panel de aprobaciones. Pide motivo opcional.
  // Distinto de aceptar: marca la OC como ANULADO, propaga a los OTRepuestos
  // vinculados, y registra el motivo en OTHistorial de cada OT afectada.
  function anularOC(id: number, numero_po: string) {
    let descripcion = "";
    let detalle = "";
    let motivo = "";
    modal.confirm({
      title: `Rechazar OC ${numero_po}`,
      content: (
        <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 8 }}>
          <Text type="secondary" style={{ fontSize: 11, display: "block" }}>
            La OC pasará a ANULADA. Los items vinculados también quedan anulados.
          </Text>
          <div>
            <Text style={{ fontSize: 12 }}>
              Descripción <Text type="secondary" style={{ fontWeight: 400 }}>(opcional, ≤300)</Text>
            </Text>
            <Input
              maxLength={300}
              placeholder="Resumen breve del rechazo"
              onChange={(e) => { descripcion = e.target.value; }}
              style={{ marginTop: 4 }}
            />
          </div>
          <div>
            <Text style={{ fontSize: 12 }}>
              Detalle            </Text>
            <Input.TextArea
              rows={3}
              placeholder="Contexto, acciones a tomar, próximos pasos…"
              onChange={(e) => { detalle = e.target.value; }}
              style={{ marginTop: 4 }}
            />
          </div>
          <div>
            <Text style={{ fontSize: 12 }}>
              Motivo            </Text>
            <Input.TextArea
              rows={2}
              maxLength={500}
              showCount
              placeholder="Ej: precio incorrecto, proveedor cancelado, etc."
              onChange={(e) => { motivo = e.target.value; }}
              style={{ marginTop: 4 }}
            />
          </div>
        </div>
      ),
      okText: "Rechazar OC",
      okButtonProps: { danger: true },
      cancelText: "Cancelar",
      width: 520,
      onOk: () => doAnularOC(id, numero_po, motivo, descripcion, detalle),
    });
  }
  async function doAnularOC(
    id: number, numero_po: string,
    motivo: string, descripcion: string, detalle: string,
  ) {
    try {
      const txt = motivo.trim();
      const res = await fetch(`/api/compras/${id}/anular`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          motivo: txt || null,
          descripcion: descripcion.trim() || null,
          detalle: detalle.trim() || null,
        }),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok) throw new Error(j?.error ?? "Error al rechazar OC");
      message.success(`OC ${numero_po} rechazada.`);
      fetchData();
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : "Error");
    }
  }
  async function aprobarReq(
    id: number,
    ref: string,
    body?: { precio_estimado?: number; moneda?: string; comentario?: string },
  ) {
    try {
      const res = await fetch(`/api/requerimientos/${id}/aprobar`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      const j = await res.json().catch(() => null);
      if (!res.ok) throw new Error(j?.error ?? "Error al aprobar requerimiento");
      // El server distingue liberación completa de firma parcial.
      message.success(j?.message ? `Req ${ref}: ${j.message}` : `Req ${ref} aprobado.`);
      fetchData();
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : "Error");
    }
  }

  // Abre el modal de aprobar con precio estimado.
  function openAprobarModal(r: ReqPendiente) {
    setAprobarModalReq(r);
    // Pre-cargar con el precio del item (si ya tiene), o el precio del material catálogo.
    const precioActual = r.precio_unitario != null
      ? Number(r.precio_unitario)
      : (r.material?.precio != null ? Number(r.material.precio) : null);
    setAprobarPrecio(precioActual);
    setAprobarMoneda(r.moneda ?? r.material?.moneda_codigo ?? "USD");
    setAprobarComentario("");
    setAprobarDescripcion("");
    setAprobarDetalle("");
    setAprobarArchivos([]);
  }

  async function handleConfirmAprobar() {
    if (!aprobarModalReq) return;
    setAprobarSaving(true);
    try {
      const reqId = aprobarModalReq.id;
      const ref = `${aprobarModalReq.nro_req ?? "—"}/${aprobarModalReq.item_req ?? "—"}`;
      // Construimos el body con lo que tenga valor — todo es opcional al
      // server, pero solo mandamos las claves que el usuario completó.
      const body: { precio_estimado?: number; moneda?: string; comentario?: string; descripcion?: string; detalle?: string } = {};
      if (aprobarPrecio != null && aprobarPrecio >= 0) {
        body.precio_estimado = aprobarPrecio;
        body.moneda = aprobarMoneda;
      }
      const com = aprobarComentario.trim();
      if (com.length > 0) body.comentario = com;
      const desc = aprobarDescripcion.trim();
      if (desc.length > 0) body.descripcion = desc;
      const det = aprobarDetalle.trim();
      if (det.length > 0) body.detalle = det;
      await aprobarReq(reqId, ref, Object.keys(body).length > 0 ? body : undefined);

      // Después de aprobar OK, subir cualquier archivo adjunto vía R2 +
      // registrar en /api/requerimientos/{id}/adjuntos. Si una subida falla
      // no anulamos la aprobación; solo notificamos para que el usuario
      // pueda reintentar desde el detalle.
      // RcFile (de antd Upload) extiende File — convertimos al type base
      // para uploadToR2. El cast es seguro porque RcFile es File en runtime.
      const files: File[] = aprobarArchivos
        .map((f) => f.originFileObj as File | undefined)
        .filter((f): f is File => f != null);
      if (files.length > 0) {
        let ok = 0;
        let fail = 0;
        for (const file of files) {
          try {
            const meta = await uploadToR2({
              file,
              uploadUrlEndpoint: `/api/requerimientos/${reqId}/adjuntos/upload-url`,
            });
            const r = await fetch(`/api/requerimientos/${reqId}/adjuntos`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(meta),
            });
            if (r.ok) ok++; else fail++;
          } catch {
            fail++;
          }
        }
        if (ok > 0) message.success(`${ok} adjunto(s) cargado(s).`);
        if (fail > 0) message.warning(`${fail} adjunto(s) fallaron — reintentá desde el detalle del req.`);
      }

      setAprobarModalReq(null);
    } finally {
      setAprobarSaving(false);
    }
  }
  function desaprobarReq(r: ReqPendiente) {
    let motivo = "";
    modal.confirm({
      title: `Desaprobar requerimiento ${r.nro_req ?? r.id}`,
      content: (
        <div style={{ marginTop: 8 }}>
          <Text style={{ fontSize: 12 }}>
            Motivo          </Text>
          <Input.TextArea
            rows={3}
            placeholder="Ej: falta cotización del proveedor"
            onChange={(e) => { motivo = e.target.value; }}
            style={{ marginTop: 8 }}
            maxLength={500}
            showCount
          />
        </div>
      ),
      okText: "Desaprobar", okButtonProps: { danger: true },
      onOk: async () => {
        const txt = motivo.trim();
        const res = await fetch(`/api/requerimientos/${r.id}/desaprobar`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ motivo: txt || null }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => null);
          message.error(err?.error ?? "Error.");
          return;
        }
        message.success("Desaprobado.");
        fetchData();
      },
    });
  }

  // ── Acciones bulk ───────────────────────────────────────────────────
  // Rechaza (anula) todas las OCs seleccionadas con un único motivo aplicado
  // a todas. Si hay errores parciales, sigue procesando y avisa al final.
  function bulkAnularOC() {
    if (selOcs.length === 0) return;
    let motivo = "";
    modal.confirm({
      title: `Rechazar ${selOcs.length} OC(s)`,
      content: (
        <div style={{ marginTop: 8 }}>
          <Text style={{ fontSize: 12 }}>
            Motivo          </Text>
          <Text type="secondary" style={{ fontSize: 11, display: "block" }}>
            Todas las OCs seleccionadas pasarán a ANULADAS. Los items vinculados también quedan anulados.
            Si lo dejás, el motivo se aplica a todas.
          </Text>
          <Input.TextArea
            rows={3}
            maxLength={500}
            showCount
            placeholder="Ej: precios desactualizados, cancelar el lote, etc."
            onChange={(e) => { motivo = e.target.value; }}
            style={{ marginTop: 8 }}
          />
        </div>
      ),
      okText: `Rechazar ${selOcs.length} OC(s)`,
      okButtonProps: { danger: true },
      cancelText: "Cancelar",
      width: 480,
      onOk: async () => {
        const txt = motivo.trim();
        const body = JSON.stringify({ motivo: txt || null });
        let ok = 0, errs = 0;
        for (const id of selOcs) {
          const res = await fetch(`/api/compras/${id}/anular`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body,
          });
          if (res.ok) ok++; else errs++;
        }
        if (ok > 0) message.success(`${ok} OC(s) rechazada(s).`);
        if (errs > 0) message.warning(`${errs} con error.`);
        setSelOcs([]);
        fetchData();
      },
    });
  }

  // Rechaza (desaprueba) todos los requerimientos seleccionados.
  function bulkRechazarRQ() {
    if (selReqs.length === 0) return;
    let motivo = "";
    modal.confirm({
      title: `Rechazar ${selReqs.length} requerimiento(s)`,
      content: (
        <div style={{ marginTop: 8 }}>
          <Text style={{ fontSize: 12 }}>
            Motivo          </Text>
          <Text type="secondary" style={{ fontSize: 11, display: "block" }}>
            Si lo dejás, se aplica a todos los items del lote.
          </Text>
          <Input.TextArea
            rows={3}
            maxLength={500}
            showCount
            placeholder="Ej: falta cotización del proveedor, prioridad cambió, etc."
            onChange={(e) => { motivo = e.target.value; }}
            style={{ marginTop: 8 }}
          />
        </div>
      ),
      okText: `Rechazar ${selReqs.length}`,
      okButtonProps: { danger: true },
      cancelText: "Cancelar",
      width: 480,
      onOk: async () => {
        const txt = motivo.trim();
        const body = JSON.stringify({ motivo: txt || null });
        let ok = 0, errs = 0;
        for (const id of selReqs) {
          const r = await postConReintentos(
            `/api/requerimientos/${id}/desaprobar`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body,
            },
          );
          if (r.ok) ok++; else errs++;
        }
        if (ok > 0) message.success(`${ok} requerimiento(s) rechazado(s).`);
        if (errs > 0) message.warning(`${errs} con error tras reintentos.`);
        setSelReqs([]);
        fetchData();
      },
    });
  }

  // Del lote, separa lo que el usuario puede firmar ahora (su turno) de lo que
  // espera a otro nivel: antes se mandaba todo y el server rechazaba esos en
  // silencio ("N con error"), dando la impresión de que el lote los aprobaba.
  function separarPorTurno<T extends { id: number }>(
    ids: number[], filas: T[], turno: (f: T) => { puedo: boolean; titulo: string },
  ): { mios: number[]; ajenos: string[] } {
    const mios: number[] = [];
    const ajenos: string[] = [];
    for (const id of ids) {
      const f = filas.find((x) => x.id === id);
      if (!f) continue;
      const t = turno(f);
      if (t.puedo) mios.push(id); else ajenos.push(t.titulo);
    }
    return { mios, ajenos };
  }
  function avisoAjenos(ajenos: string[], doc: string): string | null {
    if (ajenos.length === 0) return null;
    const motivos = [...new Set(ajenos)].join(" · ");
    return `${ajenos.length} ${doc} no se ${ajenos.length === 1 ? "aprobará" : "aprobarán"}: todavía no es tu turno (${motivos}).`;
  }

  function bulkAceptarOC() {
    if (selOcs.length === 0) return;
    const { mios, ajenos } = separarPorTurno(selOcs, ocs, turnoOC);
    if (mios.length === 0) {
      message.warning(avisoAjenos(ajenos, "OC(s)"));
      return;
    }
    // Mismo set de 3 campos que el modal individual; se aplican a TODAS las
    // OCs del lote por igual (auditoría: cada OC recibe el mismo trío).
    let descripcion = "";
    let detalle = "";
    let comentario = "";
    modal.confirm({
      title: `Aceptar ${mios.length} OC(s)`,
      content: (
        <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 8 }}>
          {ajenos.length > 0 && (
            <Text type="warning" style={{ fontSize: 12 }}>{avisoAjenos(ajenos, "OC(s)")}</Text>
          )}
          <Text type="secondary" style={{ fontSize: 11 }}>
            Los 3 campos son opcionales y se aplican a TODAS las OCs del lote.
          </Text>
          <div>
            <Text style={{ fontSize: 12 }}>
              Descripción <Text type="secondary" style={{ fontWeight: 400 }}>(opcional, ≤300)</Text>
            </Text>
            <Input
              maxLength={300}
              placeholder="Resumen breve aplicable a todas"
              onChange={(e) => { descripcion = e.target.value; }}
              style={{ marginTop: 4 }}
            />
          </div>
          <div>
            <Text style={{ fontSize: 12 }}>
              Detalle            </Text>
            <Input.TextArea
              rows={3}
              placeholder="Motivo, contexto, instrucciones…"
              onChange={(e) => { detalle = e.target.value; }}
              style={{ marginTop: 4 }}
            />
          </div>
          <div>
            <Text style={{ fontSize: 12 }}>
              Comentario            </Text>
            <Input.TextArea
              rows={2}
              maxLength={500}
              showCount
              placeholder="Ej: aprobadas tras revisión semanal"
              onChange={(e) => { comentario = e.target.value; }}
              style={{ marginTop: 4 }}
            />
          </div>
        </div>
      ),
      okText: "Aceptar todas",
      cancelText: "Cancelar",
      width: 520,
      onOk: async () => {
        const body = JSON.stringify({
          comentario: comentario.trim() || null,
          descripcion: descripcion.trim() || null,
          detalle: detalle.trim() || null,
        });
        let ok = 0;
        const errores: string[] = [];
        for (const id of mios) {
          const res = await fetch(`/api/compras/${id}/aceptar`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body,
          });
          if (res.ok) ok++;
          else errores.push((await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`);
        }
        if (ok > 0) message.success(`${ok} OC(s) aceptada(s).`);
        if (errores.length > 0) message.error(`${errores.length} no se aceptaron: ${[...new Set(errores)].join(" · ")}`, 8);
        setSelOcs([]); fetchData();
      },
    });
  }
  async function bulkAprobarRQ() {
    if (selReqs.length === 0) return;
    const { mios, ajenos } = separarPorTurno(selReqs, reqs, turnoRQ);
    if (mios.length === 0) {
      message.warning(avisoAjenos(ajenos, "requerimiento(s)"));
      return;
    }
    // Pedimos comentario opcional ANTES de disparar la cascada de aprobar.
    // El mismo comentario va a TODOS los items del lote (los aprobaciones
    // posteriores pueden tocar el comentario uno por uno si hace falta).
    let comentario = "";
    modal.confirm({
      title: `Aprobar ${mios.length} requerimiento(s)`,
      content: (
        <div style={{ marginTop: 8 }}>
          {ajenos.length > 0 && (
            <Text type="warning" style={{ fontSize: 12, display: "block", marginBottom: 8 }}>
              {avisoAjenos(ajenos, "requerimiento(s)")}
            </Text>
          )}
          <Text style={{ fontSize: 12 }}>
            Comentario / recomendación{" "}
                     </Text>
          <Text type="secondary" style={{ fontSize: 11, display: "block" }}>
            Si lo dejás, se aplica a todos los items del lote.
          </Text>
          <Input.TextArea
            rows={3}
            maxLength={500}
            showCount
            placeholder="Ej: aprobar pero revisar fechas con cliente"
            onChange={(e) => { comentario = e.target.value; }}
            style={{ marginTop: 8 }}
          />
        </div>
      ),
      okText: "Aprobar todos",
      cancelText: "Cancelar",
      width: 480,
      onOk: async () => {
        const txt = comentario.trim();
        const body = txt ? { comentario: txt } : undefined;
        let ok = 0;
        const errores: string[] = [];
        for (const id of mios) {
          const r = await postConReintentos(
            `/api/requerimientos/${id}/aprobar`,
            {
              method: "POST",
              headers: body ? { "Content-Type": "application/json" } : {},
              body: body ? JSON.stringify(body) : undefined,
            },
          );
          if (r.ok) ok++; else errores.push(r.error ?? `HTTP ${r.status}`);
        }
        if (ok > 0) message.success(`${ok} requerimiento(s) aprobado(s).`);
        if (errores.length > 0) message.error(`${errores.length} no se aprobaron: ${[...new Set(errores)].join(" · ")}`, 8);
        setSelReqs([]);
        fetchData();
      },
    });
  }

  // ── Popover preview de items de OC ──────────────────────────────────
  function popoverOC(o: OCPendiente) {
    // Trabajamos con los OCItem completos (no proyectamos) para tener acceso
    // a `adjuntos` y `id` del req original al renderizar.
    const usaOCRepuestos = o.ot_repuestos.length > 0;
    // Adjuntos agregados de TODOS los items del req — al aprobar OC el usuario
    // quiere verlos arriba sin abrir cada item. Cada uno conserva su id de req
    // para descargar vía R2FileLink.
    const adjuntosAgregados = usaOCRepuestos
      ? o.ot_repuestos.flatMap((it) =>
          (it.adjuntos ?? []).map((a) => ({ ...a, refReq: `${it.nro_req ?? "—"}/${it.item_req ?? "—"}` })),
        )
      : [];
    return (
      <div style={{ maxWidth: 540, fontSize: 12 }}>
        <div style={{ fontWeight: 600, color: brand.navy, marginBottom: 6 }}>
          {o.numero_po} — {o.proveedor?.razon_social ?? "Sin proveedor"}
        </div>
        <Row gutter={[8, 4]} style={{ marginBottom: 6 }}>
          <Col span={12}><span style={{ color: "#888" }}>OT:</span> <b>{otsDeOCTexto(o) || "—"}</b></Col>
          <Col span={12}><span style={{ color: "#888" }}>Almacén:</span> <b>{o.ubicacion?.nombre ?? "—"}</b></Col>
          <Col span={12}><span style={{ color: "#888" }}>F. Solicitud:</span> <b>{formatDateOnly(o.fecha_solicitud)}</b></Col>
          <Col span={12}><span style={{ color: "#888" }}>F. Entrega Esp:</span> <b>{o.fecha_entrega_esperada ? formatDateOnly(o.fecha_entrega_esperada) : "—"}</b></Col>
          <Col span={24}><span style={{ color: "#888" }}>Total:</span> <b style={{ color: brand.navy }}>{o.moneda_codigo ?? "USD"} {Number(o.total).toFixed(2)}</b></Col>
        </Row>
        <Divider style={{ margin: "6px 0" }} />
        <div style={{ fontWeight: 600, marginBottom: 4 }}>
          Items ({usaOCRepuestos ? o.ot_repuestos.length : o.detalles.length}):
        </div>
        <div style={{ maxHeight: 260, overflowY: "auto" }}>
          {usaOCRepuestos
            ? o.ot_repuestos.map((it) => {
                const ref = `${it.nro_req ?? "—"}/${it.item_req ?? "—"}`;
                const cod = it.material?.codigo ?? "—";
                const desc = it.material?.descripcion ?? it.descripcion ?? "—";
                const cant = Number(it.cantidad);
                const pu = it.precio_unitario != null ? Number(it.precio_unitario) : null;
                return (
                  <div key={it.id} style={{ padding: "2px 0", borderBottom: "1px dashed #eee", fontSize: 11 }}>
                    <div style={{ display: "flex", gap: 6 }}>
                      <Tag style={{ fontSize: 10, margin: 0 }}>{ref}</Tag>
                      <span style={{ color: "#888", minWidth: 70 }}>{cod}</span>
                      <span style={{ flex: 1 }}>{desc}</span>
                      <span style={{ minWidth: 60, textAlign: "right" }}>{cant}</span>
                      {pu != null && <span style={{ minWidth: 70, textAlign: "right", color: brand.navy }}>{pu.toFixed(2)}</span>}
                    </div>
                    {it.comentario_aprobacion && (
                      <div style={{ marginLeft: 4, marginTop: 2, color: brand.cyan, fontStyle: "italic", fontSize: 10 }}>
                        💬 {it.comentario_aprobacion}
                      </div>
                    )}
                  </div>
                );
              })
            : o.detalles.map((d) => (
                <div key={d.id} style={{ display: "flex", gap: 6, padding: "2px 0", borderBottom: "1px dashed #eee", fontSize: 11 }}>
                  <Tag style={{ fontSize: 10, margin: 0 }}>—</Tag>
                  <span style={{ color: "#888", minWidth: 70 }}>{d.material?.codigo ?? "—"}</span>
                  <span style={{ flex: 1 }}>{d.material?.descripcion ?? "—"}</span>
                  <span style={{ minWidth: 60, textAlign: "right" }}>{Number(d.cantidad)}</span>
                  <span style={{ minWidth: 70, textAlign: "right", color: brand.navy }}>{Number(d.precio_unitario).toFixed(2)}</span>
                </div>
              ))}
        </div>
        {adjuntosAgregados.length > 0 && (
          <>
            <Divider style={{ margin: "6px 0" }} />
            <div style={{ fontWeight: 600, marginBottom: 4 }}>Adjuntos ({adjuntosAgregados.length}):</div>
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              {adjuntosAgregados.map((a) => (
                <div key={a.id} style={{ fontSize: 11 }}>
                  <Tag style={{ fontSize: 9, margin: 0, marginRight: 4 }}>{a.refReq}</Tag>
                  <R2FileLink resource="req-adjunto" resourceId={a.id} r2Key={a.r2_key}>
                    📎 {a.nombre_archivo} ({(a.tamano / 1024).toFixed(1)} KB)
                  </R2FileLink>
                </div>
              ))}
            </div>
          </>
        )}
        {o.observaciones && (
          <>
            <Divider style={{ margin: "6px 0" }} />
            <Text type="secondary" style={{ fontSize: 11, fontStyle: "italic" }}>{o.observaciones}</Text>
          </>
        )}
      </div>
    );
  }

  // ── Popover preview de un requerimiento ─────────────────────────────
  function popoverRQ(r: ReqPendiente) {
    const precioCat = r.material?.precio != null ? Number(r.material.precio) : null;
    // Total estimado: precio del req con fallback a catálogo (mismo criterio
    // que la columna "P. Estimado Total" de la tabla).
    const unitTotal = r.precio_unitario != null ? Number(r.precio_unitario) : precioCat;
    const monTotal = r.precio_unitario != null ? (r.moneda ?? "USD") : (r.material?.moneda_codigo ?? "USD");
    return (
      <div style={{ maxWidth: 400, fontSize: 12 }}>
        <div style={{ fontWeight: 600, color: brand.navy, marginBottom: 6 }}>
          {r.nro_req ?? "—"}/{r.item_req ?? "—"} — {r.material?.descripcion ?? r.descripcion ?? "—"}
        </div>
        <Row gutter={[8, 4]}>
          <Col span={12}><span style={{ color: "#888" }}>OT:</span> <b>{otDeReq(r)?.codigo ?? "—"}</b></Col>
          <Col span={12}><span style={{ color: "#888" }}>Cliente:</span> <b>{r.orden_trabajo?.cliente?.nombre_comercial ?? r.orden_trabajo?.cliente?.razon_social ?? (r.orden_trabajo_interna ? `Taller · ${r.orden_trabajo_interna.equipo_codigo ?? "OT interna"}` : "—")}</b></Col>
          <Col span={12}><span style={{ color: "#888" }}>Tipo:</span> <Tag color={TIPO_REQ_COLOR[r.tipo_codigo ?? ""] ?? "default"} style={{ margin: 0 }}>{r.tipo_codigo ?? "—"}</Tag></Col>
          <Col span={12}><span style={{ color: "#888" }}>Código:</span> <b>{r.material?.codigo ?? "—"}</b></Col>
          <Col span={12}><span style={{ color: "#888" }}>Cantidad:</span> <b>{Number(r.cantidad)} {r.unidad_medida ?? ""}</b></Col>
          <Col span={12}>
            <span style={{ color: "#888" }}>Stock:</span>{" "}
            <b style={{ color: Number(r.material?.stock_actual ?? 0) > 0 ? "#52c41a" : "#ff4d4f" }}>
              {r.material?.stock_actual != null ? Number(r.material.stock_actual) : "—"}
            </b>
          </Col>
          <Col span={12}>
            <span style={{ color: "#888" }}>Precio catálogo:</span>{" "}
            <b>{precioCat != null ? `${r.material?.moneda_codigo ?? "USD"} ${precioCat.toFixed(2)}` : "—"}</b>
          </Col>
          <Col span={12}>
            <span style={{ color: "#888" }}>Total estimado:</span>{" "}
            <b style={{ color: brand.navy }}>
              {unitTotal != null ? `${monTotal} ${(unitTotal * Number(r.cantidad)).toFixed(2)}` : "—"}
            </b>
          </Col>
          <Col span={12}><span style={{ color: "#888" }}>F. Solicitud:</span> <b>{formatDateOnly(r.fecha_solicitud)}</b></Col>
          <Col span={12}><span style={{ color: "#888" }}>F. Requerida:</span> <b>{r.fecha_requerida ? formatDateOnly(r.fecha_requerida) : "—"}</b></Col>
          <Col span={24}><span style={{ color: "#888" }}>Solicita:</span> <b>{r.usuario_solicita}</b></Col>
          {r.observaciones && (
            <Col span={24}>
              <span style={{ color: "#888" }}>Observaciones:</span>{" "}
              <span style={{ fontStyle: "italic" }}>{r.observaciones}</span>
            </Col>
          )}
          {r.adjuntos && r.adjuntos.length > 0 && (
            <Col span={24}>
              <div style={{ color: "#888", marginBottom: 4 }}>Adjuntos ({r.adjuntos.length}):</div>
              <Space size={4} wrap>
                {r.adjuntos.map((a) => (
                  <Tag key={a.id} style={{ fontSize: 10, margin: 0 }}>
                    <R2FileLink resource="req-adjunto" resourceId={a.id} r2Key={a.r2_key}>
                      📎 {a.nombre_archivo} ({(a.tamano / 1024).toFixed(1)} KB)
                    </R2FileLink>
                  </Tag>
                ))}
              </Space>
            </Col>
          )}
        </Row>
      </div>
    );
  }

  // ── Columnas: OCs pendientes ────────────────────────────────────────
  // Memoizados para que useTablaFiltrada no se reinicie en cada render
  // (el `?? []` crearía una referencia nueva cuando data aún es null).
  const ocs = useMemo(() => data?.ocs_pendientes ?? [], [data]);
  const reqs = useMemo(() => data?.reqs_pendientes ?? [], [data]);
  const historial = data?.historial ?? [];

  // ¿Le toca firmar al usuario actual? (turno secuencial A→B→C). El server
  // valida igual — esto solo habilita/deshabilita el botón con un tooltip claro.
  function turnoOC(o: OCPendiente): { puedo: boolean; titulo: string } {
    const montoUSD = montoEnUSD(Number(o.total ?? 0), o.moneda_codigo);
    const est = estadoLiberacion("OC", montoUSD, (o.liberaciones ?? []).map((f) => f.nivel));
    if (est.requeridos.length === 0) {
      const puedo = o.usuario_solicita === miNombre || tieneAlgunNivel("OC", misRoles);
      return {
        puedo,
        titulo: puedo
          ? "Liberar OC (< US$ 1,000 — autoliberación del elaborador)"
          : "OC < US$ 1,000: la libera quien la elaboró o un aprobador",
      };
    }
    const sig = est.siguiente!;
    const puedo = puedeFirmarNivel("OC", sig, misRoles);
    return {
      puedo,
      titulo: puedo
        ? `Firmar código de liberación ${sig} (${nombreNivel("OC", sig)})`
        : `Turno del nivel ${sig} (${nombreNivel("OC", sig)}) — tu usuario no tiene ese rol`,
    };
  }
  function turnoRQ(r: ReqPendiente): { puedo: boolean; titulo: string } {
    const montoUSD = montoUsdReq(r);
    const est = estadoLiberacion("REQ", montoUSD, (r.liberaciones ?? []).map((f) => f.nivel));
    const sig = est.siguiente;
    if (!sig) return { puedo: true, titulo: "Aprobar requerimiento" };
    const puedo = puedeFirmarNivel("REQ", sig, misRoles);
    return {
      puedo,
      titulo: puedo
        ? `Firmar código de liberación ${sig} (${nombreNivel("REQ", sig)})`
        : `Turno del nivel ${sig} (${nombreNivel("REQ", sig)}) — tu usuario no tiene ese rol`,
    };
  }

  // Filas visibles tras los filtros de columna de cada tabla — para el export.
  const { filtradas: ocsFiltradas, onChange: onChangeTablaOC } = useTablaFiltrada(ocs);
  const { filtradas: reqsFiltradas, onChange: onChangeTablaRQ } = useTablaFiltrada(reqs);

  const ocColumns: ColumnasConExcel<OCPendiente> = [
    { ...numeracionColumn<OCPendiente>({ current: pageOC, pageSize }), excel: false },
    {
      key: "numero_po", title: "Nro OC", width: 130,
      excel: { label: "Nro OC", value: (o) => o.numero_po },
      ...filtroPorColumna(ocs, "numero_po"),
      sorter: (a, b) => a.numero_po.localeCompare(b.numero_po),
      render: (_, o) => <Tag color={brand.navy}>{o.numero_po}</Tag>,
    },
    {
      key: "proveedor", title: "Proveedor", width: 200, ellipsis: true,
      excel: { label: "Proveedor", value: (o) => o.proveedor?.razon_social ?? "" },
      filters: [...new Set(ocs.map((o) => o.proveedor?.razon_social).filter(Boolean) as string[])].sort().map((v) => ({ text: v, value: v })),
      filterSearch: true,
      onFilter: (value, o) => o.proveedor?.razon_social === value,
      render: (_, o) => o.proveedor?.razon_social ?? <Text type="secondary">—</Text>,
    },
    {
      key: "ot", title: "OT", width: 110,
      excel: { label: "OT", value: (o) => otsDeOCTexto(o) },
      filters: [...new Set(ocs.flatMap((o) => otsDeOC(o).map((x) => x.codigo)))].sort().map((v) => ({ text: v, value: v })),
      filterSearch: true,
      onFilter: (value, o) => otsDeOC(o).some((x) => x.codigo === value),
      render: (_, o) => {
        const ots = otsDeOC(o);
        if (!ots.length) return <Text type="secondary">—</Text>;
        return <Space size={2} wrap>{ots.map((x) => <a key={`${x.interna ? "I" : "E"}${x.id}`} onClick={() => router.push(rutaOt(x))}><Tag style={{ margin: 0 }}>{x.codigo}</Tag></a>)}</Space>;
      },
    },
    {
      key: "items", title: "Items", width: 90, align: "center",
      excel: { label: "Items", value: (o) => o.ot_repuestos.length || o.detalles.length },
      sorter: (a, b) => a.ot_repuestos.length - b.ot_repuestos.length,
      render: (_, o) => {
        const adjCount = o.ot_repuestos.reduce(
          (acc, it) => acc + (it.adjuntos?.length ?? 0),
          0,
        );
        return (
          <Space size={4}>
            <Tag>{o.ot_repuestos.length || o.detalles.length}</Tag>
            {adjCount > 0 && (
              <Tooltip title={`${adjCount} adjunto(s) cargado(s) en los requerimientos — visibles en el popover de la OC`}>
                <Tag color="blue" style={{ margin: 0, fontSize: 10 }}>📎 {adjCount}</Tag>
              </Tooltip>
            )}
          </Space>
        );
      },
    },
    {
      key: "total", title: "Total", width: 130, align: "right",
      excel: [
        { label: "Total", key: "total", value: (o) => Number(o.total), z: "#,##0.00" },
        { label: "Moneda", key: "moneda", value: (o) => o.moneda_codigo ?? "USD" },
      ],
      sorter: (a, b) => Number(a.total) - Number(b.total),
      render: (_, o) => <span style={{ fontWeight: 600, color: brand.navy }}>{o.moneda_codigo ?? "USD"} {Number(o.total).toFixed(2)}</span>,
    },
    {
      key: "liberacion", title: "Liberación", width: 130, align: "center",
      excel: { label: "Liberación", value: (o) => liberacionTexto("OC", montoEnUSD(Number(o.total ?? 0), o.moneda_codigo), o.liberaciones ?? []) },
      render: (_, o) => (
        <LiberacionChips
          tipo="OC"
          montoUSD={montoEnUSD(Number(o.total ?? 0), o.moneda_codigo)}
          firmas={o.liberaciones ?? []}
        />
      ),
    },
    {
      key: "fecha_solicitud", title: "F. Solicitud", width: 100,
      // Fechas como Date real (celda fecha en Excel); dateOnlyLocal evita el corrimiento de día en Lima.
      excel: { label: "F. Solicitud", value: (o) => dateOnlyLocal(o.fecha_solicitud) },
      sorter: (a, b) => a.fecha_solicitud.localeCompare(b.fecha_solicitud),
      render: (_, o) => <Text style={{ fontSize: 11 }}>{formatDateOnlyShort(o.fecha_solicitud)}</Text>,
    },
    {
      key: "fecha_entrega", title: "F. Entrega Esp.", width: 110,
      excel: { label: "F. Entrega Esp.", value: (o) => dateOnlyLocal(o.fecha_entrega_esperada) },
      render: (_, o) => o.fecha_entrega_esperada ? <Text style={{ fontSize: 11 }}>{formatDateOnlyShort(o.fecha_entrega_esperada)}</Text> : <Text type="secondary">—</Text>,
    },
    {
      key: "usuario", title: "Solicita", width: 130, ellipsis: true,
      excel: { label: "Solicita", value: (o) => o.usuario_solicita },
      ...filtroPorColumna(ocs, "usuario_solicita"),
      render: (_, o) => o.usuario_solicita,
    },
    {
      key: "acciones", title: "Acciones", width: 220, fixed: "right", align: "center",
      excel: false,
      render: (_, o) => {
        const turno = turnoOC(o);
        return (
        <Space size={4}>
          <Tooltip title={turno.titulo}>
            {/* Clic directo abre el modal de aceptación con los 3 campos
                (descripción + detalle + comentario). Con el esquema A/B/C el
                botón firma el SIGUIENTE nivel pendiente del usuario; queda
                deshabilitado si no es su turno (el server valida igual). */}
            <Button
              type="primary"
              size="small"
              icon={<CheckOutlined />}
              disabled={!turno.puedo}
              onClick={() => aceptarOC(o.id, o.numero_po)}
            >
              Aprobar
            </Button>
          </Tooltip>
          <Tooltip title="Rechazar OC (la anula)">
            <Button
              danger size="small" icon={<CloseOutlined />}
              onClick={() => anularOC(o.id, o.numero_po)}
            >
              Rechazar
            </Button>
          </Tooltip>
          <Tooltip title={`Ver detalle de la OC ${o.numero_po}`}>
            <Button
              type="text"
              size="small"
              icon={<EyeOutlined />}
              onClick={() => setDetalleOcId(o.id)}
            />
          </Tooltip>
        </Space>
        );
      },
    },
  ];

  // ── Columnas: RQs pendientes ────────────────────────────────────────
  const rqColumns: ColumnasConExcel<ReqPendiente> = [
    { ...numeracionColumn<ReqPendiente>({ current: pageRQ, pageSize }), excel: false },
    {
      key: "nro_req", title: "Nro Req / Item", width: 140,
      excel: { label: "Nro Req / Item", value: (r) => `${r.nro_req ?? "—"}/${r.item_req ?? "—"}` },
      ...filtroPorColumna(reqs, "nro_req"),
      render: (_, r) => (
        <Text strong style={{ fontSize: 12 }}>{r.nro_req ?? "—"}/{r.item_req ?? "—"}</Text>
      ),
    },
    {
      key: "tipo", title: "Tipo", width: 70, align: "center",
      excel: { label: "Tipo", value: (r) => r.tipo_codigo ?? "" },
      filters: [...new Set(reqs.map((r) => r.tipo_codigo).filter(Boolean) as string[])].map((v) => ({ text: v, value: v })),
      onFilter: (value, r) => r.tipo_codigo === value,
      render: (_, r) => <Tag color={TIPO_REQ_COLOR[r.tipo_codigo ?? ""] ?? "default"} style={{ margin: 0 }}>{r.tipo_codigo ?? "—"}</Tag>,
    },
    {
      key: "ot", title: "OT", width: 110,
      excel: { label: "OT", value: (r) => otDeReq(r)?.codigo ?? "" },
      filters: [...new Set(reqs.map((r) => otDeReq(r)?.codigo).filter(Boolean) as string[])].sort().map((v) => ({ text: v, value: v })),
      filterSearch: true,
      onFilter: (value, r) => otDeReq(r)?.codigo === value,
      render: (_, r) => {
        const x = otDeReq(r);
        return x ? <a onClick={() => router.push(rutaOt(x))}><Tag>{x.codigo}</Tag></a> : <Text type="secondary">—</Text>;
      },
    },
    {
      key: "cliente", title: "Mina / Cliente", width: 160, ellipsis: true,
      excel: { label: "Mina / Cliente", value: (r) => r.orden_trabajo?.cliente?.nombre_comercial ?? r.orden_trabajo?.cliente?.razon_social ?? "" },
      filters: [...new Set(reqs.map((r) =>
        r.orden_trabajo?.cliente?.nombre_comercial ?? r.orden_trabajo?.cliente?.razon_social,
      ).filter(Boolean) as string[])].sort().map((v) => ({ text: v, value: v })),
      filterSearch: true,
      onFilter: (value, r) =>
        (r.orden_trabajo?.cliente?.nombre_comercial ?? r.orden_trabajo?.cliente?.razon_social) === value,
      render: (_, r) => {
        const c = r.orden_trabajo?.cliente;
        if (!c) return <Text type="secondary">—</Text>;
        return (
          <Tooltip title={c.razon_social}>
            <Tag color="purple" style={{ margin: 0 }}>
              📍 {c.nombre_comercial ?? c.razon_social}
            </Tag>
          </Tooltip>
        );
      },
    },
    {
      key: "flota", title: "Flota", width: 130, ellipsis: true,
      excel: { label: "Flota", value: (r) => r.orden_trabajo?.cod_rep_flota ?? "" },
      filters: [...new Set(reqs.map((r) => r.orden_trabajo?.cod_rep_flota).filter(Boolean) as string[])].sort().map((v) => ({ text: v, value: v })),
      filterSearch: true,
      onFilter: (value, r) => r.orden_trabajo?.cod_rep_flota === value,
      render: (_, r) => r.orden_trabajo?.cod_rep_flota
        ? <Tag color="geekblue" style={{ margin: 0 }}>{r.orden_trabajo.cod_rep_flota}</Tag>
        : <Text type="secondary">—</Text>,
    },
    {
      // Estado del PO del Cliente: deriva de si la OT tiene un adjunto de etapa
      // 'po_cliente' (mismo criterio que la columna "Estado PO" del listado de
      // OTs externas). Reemplazó a la antigua columna "OC" (compra a proveedor).
      key: "estado_po", title: "Estado PO", width: 120, align: "center",
      excel: { label: "Estado PO", value: (r) => ((r.orden_trabajo?.adjuntos?.length ?? 0) > 0 ? "Con PO" : "Pdt de PO") },
      filters: [
        { text: "Con PO", value: "con" },
        { text: "Pdt de PO", value: "sin" },
      ],
      onFilter: (value, r) => (value === "con") === ((r.orden_trabajo?.adjuntos?.length ?? 0) > 0),
      render: (_, r) => {
        const conPo = (r.orden_trabajo?.adjuntos?.length ?? 0) > 0;
        return (
          <Tag color={conPo ? "green" : "orange"} style={{ margin: 0 }}>
            {conPo ? "Con PO" : "Pdt de PO"}
          </Tag>
        );
      },
    },
    {
      key: "descripcion_ot", title: "Descripción OT", width: 220, ellipsis: true,
      excel: { label: "Descripción OT", value: (r) => r.orden_trabajo?.descripcion ?? "" },
      render: (_, r) => r.orden_trabajo?.descripcion
        ? <Tooltip title={r.orden_trabajo.descripcion}><span style={{ fontSize: 12 }}>{r.orden_trabajo.descripcion}</span></Tooltip>
        : <Text type="secondary">—</Text>,
    },
    {
      key: "descripcion", title: "Material / Descripción", ellipsis: true,
      excel: [
        { label: "Código material", key: "cod_material", value: (r) => r.material?.codigo ?? "" },
        { label: "Material / Descripción", key: "descripcion", value: (r) => r.material?.descripcion ?? r.descripcion ?? "" },
        { label: "Observaciones", key: "observaciones", value: (r) => r.observaciones ?? "" },
        { label: "Aviso cromado", key: "avisos_cromado", value: (r) => (r.avisos_cromado ?? []).join(" ") },
      ],
      render: (_, r) => (
        <div style={{ lineHeight: 1.2 }}>
          {r.material?.codigo && <Tag style={{ fontSize: 10, marginRight: 4 }}>{r.material.codigo}</Tag>}
          {r.material?.descripcion ?? r.descripcion ?? "—"}
          {(r.avisos_cromado?.length ?? 0) > 0 && (
            <div style={{ marginTop: 4 }}>
              <Tooltip title={r.avisos_cromado!.join(" ")}>
                <Tag color="warning" icon={<WarningOutlined />} style={{ fontSize: 11, whiteSpace: "normal", margin: 0 }}>
                  {r.avisos_cromado!.length === 1 ? r.avisos_cromado![0] : `${r.avisos_cromado!.length} avisos de cromado: ${r.avisos_cromado!.join(" ")}`}
                </Tag>
              </Tooltip>
            </div>
          )}
          {r.observaciones && (
            <div style={{ fontSize: 11, color: "#888", fontStyle: "italic", marginTop: 2 }}>
              {r.observaciones}
            </div>
          )}
          {r.adjuntos && r.adjuntos.length > 0 && (
            <div style={{ marginTop: 4 }}>
              <Space size={4} wrap>
                {r.adjuntos.map((a) => (
                  <Tooltip key={a.id} title={`${a.nombre_archivo} (${(a.tamano / 1024).toFixed(1)} KB)`}>
                    <Tag style={{ fontSize: 10, margin: 0 }}>
                      <R2FileLink resource="req-adjunto" resourceId={a.id} r2Key={a.r2_key}>
                        📎 {a.nombre_archivo.length > 20 ? `${a.nombre_archivo.slice(0, 17)}...` : a.nombre_archivo}
                      </R2FileLink>
                    </Tag>
                  </Tooltip>
                ))}
              </Space>
            </div>
          )}
        </div>
      ),
    },
    {
      key: "cantidad", title: "Cant.", width: 90, align: "right",
      excel: [
        { label: "Cant.", key: "cantidad", value: (r) => Number(r.cantidad) },
        { label: "UM", key: "um", value: (r) => r.unidad_medida ?? "" },
      ],
      sorter: (a, b) => Number(a.cantidad) - Number(b.cantidad),
      render: (_, r) => `${Number(r.cantidad).toLocaleString()} ${r.unidad_medida ?? ""}`,
    },
    {
      key: "stock", title: "Stock", width: 80, align: "right",
      excel: { label: "Stock", value: (r) => r.material?.stock_actual != null ? Number(r.material.stock_actual) : "" },
      render: (_, r) => {
        if (r.material?.stock_actual == null) return <Text type="secondary">—</Text>;
        const st = Number(r.material.stock_actual);
        return <span style={{ color: st > 0 ? "#52c41a" : "#ff4d4f", fontWeight: 600 }}>{st}</span>;
      },
    },
    {
      key: "precio_unit_req", title: "P. Unit. Req", width: 110, align: "right",
      excel: { label: "P. Unit. Req", value: (r) => r.precio_unitario != null ? Number(r.precio_unitario) : "", z: "#,##0.00" },
      // Precio de compra/costo unitario que carga el solicitante al crear el req
      // (OTRepuesto.precio_unitario). Se muestra en la moneda del req, con
      // fallback a "USD" si viene null.
      sorter: (a, b) => Number(a.precio_unitario ?? 0) - Number(b.precio_unitario ?? 0),
      render: (_, r) => {
        if (r.precio_unitario == null) return <Text type="secondary">—</Text>;
        return <span>{r.moneda ?? "USD"} {Number(r.precio_unitario).toFixed(2)}</span>;
      },
    },
    {
      key: "precio_venta_req", title: "P. Venta Req", width: 110, align: "right",
      excel: { label: "P. Venta Req", value: (r) => r.precio_venta != null ? Number(r.precio_venta) : "", z: "#,##0.00" },
      // Precio de venta al cliente que carga el solicitante (OTRepuesto.precio_venta).
      // Puede estar vacío si el flujo del req todavía no cotizó venta.
      sorter: (a, b) => Number(a.precio_venta ?? 0) - Number(b.precio_venta ?? 0),
      render: (_, r) => {
        if (r.precio_venta == null) return <Text type="secondary">—</Text>;
        return <span>{r.moneda ?? "USD"} {Number(r.precio_venta).toFixed(2)}</span>;
      },
    },
    {
      key: "precio_cat", title: "P. catálogo", width: 110, align: "right",
      excel: { label: "P. catálogo", value: (r) => r.material?.precio != null ? Number(r.material.precio) : "", z: "#,##0.00" },
      render: (_, r) => {
        if (r.material?.precio == null) return <Text type="secondary">—</Text>;
        return <span>{r.material.moneda_codigo ?? "USD"} {Number(r.material.precio).toFixed(2)}</span>;
      },
    },
    {
      key: "total_estimado", title: "P. Estimado Total", width: 140, align: "right",
      excel: [
        { label: "P. Estimado Total", key: "total", z: "#,##0.00", value: (r: ReqPendiente) => {
          const unit = r.precio_unitario != null ? Number(r.precio_unitario) : (r.material?.precio != null ? Number(r.material.precio) : null);
          return unit != null ? unit * Number(r.cantidad) : "";
        } },
        { label: "Moneda", key: "moneda", value: (r: ReqPendiente) => (r.precio_unitario != null ? (r.moneda ?? "USD") : (r.material?.moneda_codigo ?? "USD")) },
      ],
      // Total = cantidad × precio del req; si el solicitante no cargó precio,
      // cae al precio de catálogo (mismo criterio que los KPIs del listado).
      // Antes solo usaba catálogo y los servicios / no catalogados quedaban "—".
      sorter: (a, b) => {
        const ua = Number(a.precio_unitario ?? a.material?.precio ?? 0);
        const ub = Number(b.precio_unitario ?? b.material?.precio ?? 0);
        return ua * Number(a.cantidad ?? 0) - ub * Number(b.cantidad ?? 0);
      },
      render: (_, r) => {
        const usaReq = r.precio_unitario != null;
        const unit = usaReq ? Number(r.precio_unitario) : (r.material?.precio != null ? Number(r.material.precio) : null);
        if (unit == null) return <Text type="secondary">—</Text>;
        const mon = usaReq ? (r.moneda ?? "USD") : (r.material?.moneda_codigo ?? "USD");
        return (
          <Text strong style={{ color: brand.navy }}>
            {mon} {(unit * Number(r.cantidad)).toFixed(2)}
          </Text>
        );
      },
    },
    {
      key: "liberacion", title: "Liberación", width: 110, align: "center",
      excel: { label: "Liberación", value: (r) => liberacionTexto("REQ", montoUsdReq(r), r.liberaciones ?? []) },
      render: (_, r) => (
        <LiberacionChips tipo="REQ" montoUSD={montoUsdReq(r)} firmas={r.liberaciones ?? []} />
      ),
    },
    {
      key: "fecha_solicitud", title: "F. Solicitud", width: 100,
      excel: [
        { label: "F. Solicitud", key: "solicitud", value: (r: ReqPendiente) => dateOnlyLocal(r.fecha_solicitud) },
        { label: "F. Requerida", key: "requerida", value: (r: ReqPendiente) => dateOnlyLocal(r.fecha_requerida) },
      ],
      sorter: (a, b) => a.fecha_solicitud.localeCompare(b.fecha_solicitud),
      render: (_, r) => <Text style={{ fontSize: 11 }}>{formatDateOnlyShort(r.fecha_solicitud)}</Text>,
    },
    {
      key: "usuario", title: "Solicita", width: 130, ellipsis: true,
      excel: { label: "Solicita", value: (r) => r.usuario_solicita },
      ...filtroPorColumna(reqs, "usuario_solicita"),
      render: (_, r) => r.usuario_solicita,
    },
    {
      key: "acciones", title: "Acciones", width: 220, fixed: "right", align: "center",
      excel: false,
      render: (_, r) => {
        const turno = turnoRQ(r);
        return (
        <Space size={4}>
          <Tooltip title={turno.titulo}>
            <Button
              type="primary" size="small" icon={<CheckOutlined />}
              disabled={!turno.puedo}
              onClick={() => openAprobarModal(r)}
            >
              Aprobar
            </Button>
          </Tooltip>
          <Tooltip title="Rechazar (desaprobar) requerimiento">
            <Button
              danger size="small" icon={<CloseOutlined />}
              onClick={() => desaprobarReq(r)}
            >
              Rechazar
            </Button>
          </Tooltip>
          <Tooltip title={r.nro_req ? `Ver detalle del req ${r.nro_req}` : "Ver requerimientos"}>
            {/* Al detalle por ítem del requerimiento (filtrado por nro_req),
                no a la OT — la OT ya tiene su propio link en la columna OT. */}
            <Button
              type="text"
              size="small"
              icon={<EyeOutlined />}
              onClick={() =>
                router.push(
                  r.nro_req
                    ? `/requerimientos/detalle?nro_req=${encodeURIComponent(r.nro_req)}`
                    : "/requerimientos/detalle",
                )
              }
            />
          </Tooltip>
        </Space>
        );
      },
    },
  ];

  // ── Columnas: historial ─────────────────────────────────────────────
  const histColumns: ColumnsType<HistorialItem> = [
    numeracionColumn<HistorialItem>({ current: pageHist, pageSize }),
    {
      key: "tipo", title: "Tipo", width: 70, align: "center",
      filters: [{ text: "OC", value: "OC" }, { text: "RQ", value: "RQ" }],
      onFilter: (value, h) => h.tipo === value,
      render: (_, h) => <Tag color={h.tipo === "OC" ? "blue" : "purple"} style={{ margin: 0 }}>{h.tipo}</Tag>,
    },
    {
      key: "ref", title: "Referencia", width: 140,
      render: (_, h) => <Text strong>{h.ref}</Text>,
    },
    {
      key: "ot", title: "OT", width: 110,
      render: (_, h) => h.ot
        ? <a onClick={() => h.ot_id && router.push(h.ot_interna ? `/ordenes-trabajo-internas/${h.ot_id}` : `/ordenes-trabajo/${h.ot_id}`)}><Tag>{h.ot}</Tag></a>
        : <Text type="secondary">—</Text>,
    },
    {
      key: "descripcion", title: "Descripción", ellipsis: true,
      render: (_, h) => h.descripcion,
    },
    {
      key: "total", title: "Total", width: 130, align: "right",
      render: (_, h) => h.total != null ? <span style={{ color: brand.navy }}>{h.moneda ?? "USD"} {h.total.toFixed(2)}</span> : <Text type="secondary">—</Text>,
    },
    {
      key: "nuevo_estado", title: "Estado", width: 110, align: "center",
      render: (_, h) => <Tag color="green">{h.nuevo_estado}</Tag>,
    },
    {
      key: "usuario", title: "Aceptó/Aprobó", width: 140, ellipsis: true,
      render: (_, h) => h.usuario ?? <Text type="secondary">—</Text>,
    },
    {
      key: "fecha", title: "Fecha", width: 130,
      sorter: (a, b) => (a.fecha ?? "").localeCompare(b.fecha ?? ""),
      render: (_, h) => h.fecha ? dayjs(h.fecha).format("DD/MM/YY HH:mm") : <Text type="secondary">—</Text>,
    },
  ];

  const { columnas: ocColumnsRz, components: ocComponents, resetAnchos: resetOcAnchos, TableDragWrapper: OcDragWrapper } =
    useColumnasRedimensionables<OCPendiente>(ocColumns, "aceptaciones-oc-cols-widths-v1", { data: ocs });
  const { columnas: rqColumnsRz, components: rqComponents, resetAnchos: resetRqAnchos, TableDragWrapper: RqDragWrapper } =
    useColumnasRedimensionables<ReqPendiente>(rqColumns, "aceptaciones-rq-cols-widths-v1", { data: reqs });
  const { columnas: histColumnsRz, components: histComponents, resetAnchos: resetHistAnchos, TableDragWrapper: HistDragWrapper } =
    useColumnasRedimensionables<HistorialItem>(histColumns, "aceptaciones-hist-cols-widths-v1", { data: historial });

  const totalPendientes = useMemo(() => ocs.length + reqs.length, [ocs, reqs]);

  // Sumas de los items seleccionados, agrupadas por moneda. Para OCs se usa el
  // `total`; para RQs, `cantidad * precio` (precio del req, fallback catálogo;
  // sin ninguno suma 0). Devuelve un array de strings tipo "USD 1,234.56".
  function formatSumasPorMoneda(sumas: Record<string, number>): string {
    const entries = Object.entries(sumas).filter(([, v]) => v > 0);
    if (entries.length === 0) return "";
    return entries
      .map(([m, v]) => `${m} ${v.toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
      .join(" + ");
  }
  const montoSelOcs = useMemo(() => {
    const sumas: Record<string, number> = {};
    for (const id of selOcs) {
      const oc = ocs.find((o) => o.id === id);
      if (!oc) continue;
      const m = oc.moneda_codigo ?? "USD";
      sumas[m] = (sumas[m] ?? 0) + Number(oc.total ?? 0);
    }
    return formatSumasPorMoneda(sumas);
  }, [selOcs, ocs]);
  const montoSelReqs = useMemo(() => {
    const sumas: Record<string, number> = {};
    for (const id of selReqs) {
      const r = reqs.find((x) => x.id === id);
      if (!r) continue;
      // Mismo criterio que "P. Estimado Total": precio del req, fallback catálogo.
      const usaReq = r.precio_unitario != null;
      const unit = usaReq ? Number(r.precio_unitario) : Number(r.material?.precio ?? 0);
      const m = usaReq ? (r.moneda ?? "USD") : (r.material?.moneda_codigo ?? "USD");
      sumas[m] = (sumas[m] ?? 0) + Number(r.cantidad ?? 0) * unit;
    }
    return formatSumasPorMoneda(sumas);
  }, [selReqs, reqs]);

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, flexWrap: "wrap", gap: 12 }}>
        <Title level={3} style={{ margin: 0 }}>
          <FileProtectOutlined style={{ marginRight: 8 }} />
          Aceptaciones
        </Title>
        <Button icon={<ReloadOutlined />} onClick={fetchData} loading={loading}>Actualizar</Button>
      </div>

      {/* Filtros */}
      <Card size="small" style={{ marginBottom: 12 }} styles={{ body: { padding: 12 } }}>
        <Row gutter={[8, 8]} align="middle">
          <Col xs={24} md={8}>
            <Segmented
              block
              value={filterTipo}
              onChange={(v) => setFilterTipo(v as typeof filterTipo)}
              options={[
                { value: "ALL", label: "Todos" },
                { value: "OC", label: "Solo OC" },
                { value: "RQ", label: "Solo RQ" },
              ]}
            />
          </Col>
          <Col xs={12} md={5}>
            <Input
              placeholder="OT"
              value={filterOt}
              onChange={(e) => setFilterOt(e.target.value)}
              allowClear
            />
          </Col>
          <Col xs={12} md={7}>
            <Select
              placeholder="Proveedor (sólo OC)"
              value={filterProveedor}
              onChange={setFilterProveedor}
              options={proveedoresOpts}
              allowClear showSearch optionFilterProp="label"
              style={{ width: "100%" }}
            />
          </Col>
          <Col xs={24} md={4}>
            <Button block icon={<ReloadOutlined />} onClick={() => { setFilterTipo("ALL"); setFilterOt(""); setFilterProveedor(undefined); }}>
              Limpiar
            </Button>
          </Col>
        </Row>
      </Card>

      <Tabs
        activeKey={tab}
        onChange={(k) => setTab(k as typeof tab)}
        items={[
          {
            key: "pendientes",
            label: (
              <span>
                <ClockCircleOutlined /> Pendientes
                <Badge count={totalPendientes} style={{ background: brand.navy, marginLeft: 8 }} showZero />
              </span>
            ),
            children: (
              <>
                {/* OCs pendientes */}
                {(filterTipo === "ALL" || filterTipo === "OC") && (
                  <Card
                    size="small"
                    style={{ marginBottom: 12 }}
                    title={
                      <Space>
                        <ShoppingCartOutlined />
                        <span>Órdenes de Compra pendientes</span>
                        <Tag color="orange">{ocs.length}</Tag>
                      </Space>
                    }
                    extra={
                      <Space wrap>
                        {selOcs.length > 0 && montoSelOcs && (
                          <Tag color="blue" style={{ fontWeight: 600 }}>
                            Total seleccionado: {montoSelOcs}
                          </Tag>
                        )}
                        {selOcs.length > 0 && (
                          // Sin Popconfirm intermedio — `bulkAceptarOC` ya
                          // abre el modal con los 3 campos (descripción +
                          // detalle + comentario) que sirve de confirmación.
                          <Button
                            type="primary"
                            icon={<CheckOutlined />}
                            size="small"
                            onClick={bulkAceptarOC}
                          >
                            Aprobar seleccionadas ({selOcs.length})
                          </Button>
                        )}
                        {selOcs.length > 0 && (
                          <Button danger icon={<CloseOutlined />} size="small" onClick={bulkAnularOC}>
                            Rechazar seleccionadas ({selOcs.length})
                          </Button>
                        )}
                        <ColumnasToggleButton<OCPendiente>
                          columns={ocColumns}
                          ocultas={ocultasOC}
                          setOcultas={setOcultasOC}
                          obligatorias={["__num", "numero_po", "acciones"]}
                        />
                        {/* El endpoint /api/aprobaciones no devuelve { data }, así que
                            la descarga usa las filas ya filtradas en la tabla. */}
                        <ExportarExcelButton<OCPendiente>
                          endpoint="/api/aprobaciones"
                          filename="OCs-pendientes"
                          currentRows={ocsFiltradas}
                          tablaLayout={{ ocultas: ocultasOC }}
                          columns={columnasParaExcel(ocColumnsRz)}
                        />
                        <Button onClick={resetOcAnchos}>Restablecer anchos</Button>
                      </Space>
                    }
                  >
                    {ocs.length === 0 ? (
                      <Empty description="No hay OCs pendientes." />
                    ) : (
                      <OcDragWrapper>
                                              <Table<OCPendiente>
                          rowKey="id"
                          columns={visibleColumns(ocColumnsRz, ocultasOC)}
                          components={ocComponents}
                          dataSource={ocs}
                          loading={loading}
                          size="small"
                          rowSelection={{
                            selectedRowKeys: selOcs,
                            onChange: (keys) => setSelOcs(keys as number[]),
                          }}
                          pagination={paginacionEstandar({
                            current: pageOC, pageSize, total: ocs.length,
                            onChange: (p, s) => { setPageOC(p); setPageSize(s); },
                            label: "OC pendientes",
                            placement: ["topEnd", "bottomEnd"],
                          })}
                          scroll={{ x: 1100 }}
                          sticky={{ offsetHeader: 56, offsetScroll: 0 }}
                          onChange={onChangeTablaOC}
                        />
                      </OcDragWrapper>
                    )}
                  </Card>
                )}

                {/* RQs pendientes */}
                {(filterTipo === "ALL" || filterTipo === "RQ") && (
                  <Card
                    size="small"
                    title={
                      <Space>
                        <InboxOutlined />
                        <span>Requerimientos pendientes</span>
                        <Tag color="blue">{reqs.length}</Tag>
                      </Space>
                    }
                    extra={
                      <Space wrap>
                        {selReqs.length > 0 && montoSelReqs && (
                          <Tag color="blue" style={{ fontWeight: 600 }}>
                            Total seleccionado: {montoSelReqs}
                          </Tag>
                        )}
                        {selReqs.length > 0 && (
                          <Popconfirm
                            title={`¿Aprobar ${selReqs.length} requerimiento(s) seleccionado(s)?`}
                            onConfirm={bulkAprobarRQ}
                            okText="Aprobar" cancelText="Cancelar"
                          >
                            <Button type="primary" icon={<CheckOutlined />} size="small">
                              Aprobar seleccionados ({selReqs.length})
                            </Button>
                          </Popconfirm>
                        )}
                        {selReqs.length > 0 && (
                          <Button danger icon={<CloseOutlined />} size="small" onClick={bulkRechazarRQ}>
                            Rechazar seleccionados ({selReqs.length})
                          </Button>
                        )}
                        <ColumnasToggleButton<ReqPendiente>
                          columns={rqColumns}
                          ocultas={ocultasRQ}
                          setOcultas={setOcultasRQ}
                          obligatorias={["__num", "nro_req", "acciones"]}
                        />
                        {/* Igual que en OCs: la descarga usa las filas filtradas de la tabla. */}
                        <ExportarExcelButton<ReqPendiente>
                          endpoint="/api/aprobaciones"
                          filename="Requerimientos-pendientes"
                          currentRows={reqsFiltradas}
                          tablaLayout={{ ocultas: ocultasRQ }}
                          columns={columnasParaExcel(rqColumnsRz)}
                        />
                        <Button onClick={resetRqAnchos}>Restablecer anchos</Button>
                      </Space>
                    }
                  >
                    {reqs.length === 0 ? (
                      <Empty description="No hay requerimientos pendientes." />
                    ) : (
                      <RqDragWrapper>
                                              <Table<ReqPendiente>
                          rowKey="id"
                          columns={visibleColumns(rqColumnsRz, ocultasRQ)}
                          components={rqComponents}
                          dataSource={reqs}
                          loading={loading}
                          size="small"
                          rowSelection={{
                            selectedRowKeys: selReqs,
                            onChange: (keys) => setSelReqs(keys as number[]),
                          }}
                          pagination={paginacionEstandar({
                            current: pageRQ, pageSize, total: reqs.length,
                            onChange: (p, s) => { setPageRQ(p); setPageSize(s); },
                            label: "requerimientos pendientes",
                            placement: ["topEnd", "bottomEnd"],
                          })}
                          scroll={{ x: 1300 }}
                          sticky={{ offsetHeader: 56, offsetScroll: 0 }}
                          onChange={onChangeTablaRQ}
                        />
                      </RqDragWrapper>
                    )}
                  </Card>
                )}
              </>
            ),
          },
          {
            key: "historial",
            label: (
              <span>
                <HistoryOutlined /> Historial
                <Badge count={historial.length} style={{ background: "#52c41a", marginLeft: 8 }} showZero />
              </span>
            ),
            children: (
              <Card
                size="small"
                title={
                  <Space>
                    <HistoryOutlined />
                    <span>Últimas aceptaciones / aprobaciones</span>
                  </Space>
                }
                extra={
                  <Space wrap>
                    <DatePicker.RangePicker
                      size="small"
                      value={histRango}
                      onChange={(v) => setHistRango(v)}
                      format="DD/MM/YYYY"
                      allowClear
                      placeholder={["Desde", "Hasta"]}
                    />
                    <Tooltip title="Sin rango se muestran las últimas 25 aprobaciones; con rango, todo lo del período (hasta 500).">
                      <Text type="secondary" style={{ fontSize: 11 }}>
                        {histRango?.[0] || histRango?.[1] ? `${historial.length} en el período` : "últimas 25"}
                      </Text>
                    </Tooltip>
                    <ColumnasToggleButton<HistorialItem>
                      columns={histColumns}
                      ocultas={ocultasHist}
                      setOcultas={setOcultasHist}
                      obligatorias={["__num", "tipo", "ref"]}
                    />
                    <Button onClick={resetHistAnchos}>Restablecer anchos</Button>
                  </Space>
                }
              >
                {historial.length === 0 ? (
                  <Empty description="Sin historial todavía." />
                ) : (
                  <HistDragWrapper>
                                      <Table<HistorialItem>
                      rowKey={(h) => `${h.tipo}-${h.id}`}
                      columns={visibleColumns(histColumnsRz, ocultasHist)}
                      components={histComponents}
                      dataSource={historial}
                      loading={loading}
                      size="small"
                      pagination={paginacionEstandar({
                        current: pageHist, pageSize, total: historial.length,
                        onChange: (p, s) => { setPageHist(p); setPageSize(s); },
                        label: "movimientos",
                        placement: ["topEnd", "bottomEnd"],
                      })}
                      scroll={{ x: 1100 }}
                      sticky={{ offsetHeader: 56, offsetScroll: 0 }}
                    />
                  </HistDragWrapper>
                )}
              </Card>
            ),
          },
        ]}
      />

      {/* Modal aprobar requerimiento — incluye campo precio estimado opcional. */}
      <Modal
        title={aprobarModalReq
          ? `Aprobar requerimiento ${aprobarModalReq.nro_req ?? "—"}/${aprobarModalReq.item_req ?? "—"}`
          : "Aprobar"}
        open={aprobarModalReq != null}
        onCancel={() => setAprobarModalReq(null)}
        onOk={handleConfirmAprobar}
        confirmLoading={aprobarSaving}
        okText="Aprobar"
        cancelText="Cancelar"
        width={modalWidth(screens, 520)}
        destroyOnHidden
      >
        {aprobarModalReq && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ fontSize: 13, color: "#666" }}>
              <div>
                <b>{aprobarModalReq.tipo_codigo}</b> —{" "}
                {aprobarModalReq.material?.descripcion ?? aprobarModalReq.descripcion ?? "—"}
              </div>
              <div style={{ marginTop: 4 }}>
                Cantidad:{" "}
                <b>
                  {Number(aprobarModalReq.cantidad).toLocaleString()}{" "}
                  {aprobarModalReq.unidad_medida ?? ""}
                </b>
              </div>
              {otDeReq(aprobarModalReq) && (
                <div style={{ marginTop: 4 }}>
                  OT: <Tag>{otDeReq(aprobarModalReq)!.codigo}</Tag>
                  {aprobarModalReq.orden_trabajo?.cod_rep_flota && (
                    <Tag color="geekblue">{aprobarModalReq.orden_trabajo.cod_rep_flota}</Tag>
                  )}
                </div>
              )}
            </div>
            <div>
              <Text strong style={{ display: "block", marginBottom: 4 }}>
                Precio estimado              </Text>
              <Space>
                <Input
                  type="number"
                  step="0.01"
                  min={0}
                  value={aprobarPrecio ?? ""}
                  onChange={(e) => {
                    const v = e.target.value;
                    setAprobarPrecio(v === "" ? null : Number(v));
                  }}
                  placeholder="0.00"
                  style={{ width: 180 }}
                />
                <Select showSearch optionFilterProp="label"
                  value={aprobarMoneda}
                  onChange={setAprobarMoneda}
                  style={{ width: 100 }}
                  options={[
                    { value: "USD", label: "USD" },
                    { value: "SOL", label: "SOL" },
                  ]}
                />
              </Space>
              <div style={{ fontSize: 11, color: "#888", marginTop: 4 }}>
                Si lo dejás vacío, se aprueba sin tocar el precio actual del item.
              </div>
            </div>
            <div>
              <Text strong style={{ display: "block", marginBottom: 4 }}>
                Descripción <Text type="secondary" style={{ fontWeight: 400 }}>(opcional, ≤300)</Text>
              </Text>
              <Input
                maxLength={300}
                placeholder="Resumen breve para identificar la decisión en listados"
                value={aprobarDescripcion}
                onChange={(e) => setAprobarDescripcion(e.target.value)}
              />
            </div>
            <div>
              <Text strong style={{ display: "block", marginBottom: 4 }}>
                Detalle              </Text>
              <Input.TextArea
                rows={4}
                placeholder="Motivo, contexto, instrucciones para logística o el técnico…"
                value={aprobarDetalle}
                onChange={(e) => setAprobarDetalle(e.target.value)}
              />
            </div>
            <div>
              <Text strong style={{ display: "block", marginBottom: 4 }}>
                Comentario / recomendación{" "}
                             </Text>
              <Input.TextArea
                rows={3}
                maxLength={500}
                showCount
                placeholder="Ej: priorizar compra antes del 15, validar marca con técnico, etc."
                value={aprobarComentario}
                onChange={(e) => setAprobarComentario(e.target.value)}
              />
              <div style={{ fontSize: 11, color: "#888", marginTop: 4 }}>
                Si lo dejás, queda visible en la tabla de Requerimientos.
              </div>
            </div>

            {/* Adjuntos ya cargados al crear el req (read-only). */}
            {aprobarModalReq.adjuntos && aprobarModalReq.adjuntos.length > 0 && (
              <div>
                <Text strong style={{ display: "block", marginBottom: 4 }}>
                  Adjuntos del requerimiento ({aprobarModalReq.adjuntos.length})
                </Text>
                <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                  {aprobarModalReq.adjuntos.map((a) => (
                    <div key={a.id} style={{ fontSize: 12 }}>
                      <R2FileLink resource="req-adjunto" resourceId={a.id} r2Key={a.r2_key}>
                        📎 {a.nombre_archivo} ({(a.tamano / 1024).toFixed(1)} KB)
                      </R2FileLink>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Nuevos adjuntos a sumar durante la aprobación. Se suben a R2
                y registran en BD DESPUÉS del aprobar OK (no antes — si el
                aprobar falla, no querés archivos huérfanos en R2). */}
            <div>
              <Text strong style={{ display: "block", marginBottom: 4 }}>
                <PaperClipOutlined /> Adjuntar capturas / archivos{" "}
                             </Text>
              <Upload
                fileList={aprobarArchivos}
                onChange={({ fileList }) => setAprobarArchivos(fileList)}
                beforeUpload={() => false} // evita upload automático — lo hacemos a mano después de aprobar
                multiple
                accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx"
              >
                <Button icon={<PaperClipOutlined />} size="small">Seleccionar archivos</Button>
              </Upload>
              <div style={{ fontSize: 11, color: "#888", marginTop: 4 }}>
                Imágenes, PDFs o documentos. Se cargan en Cloudflare como adjuntos del requerimiento
                — visibles después en la tabla y al aceptar la OC.
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Detalle de OC — abierto por el ojito de la tabla de OCs pendientes. */}
      <CompraDetalleModal
        compraId={detalleOcId}
        open={!!detalleOcId}
        onClose={() => setDetalleOcId(null)}
        onUpdated={fetchData}
      />
    </div>
  );
}
