"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Typography, Card, Table, Tag, Space, Button, Input, Select, DatePicker, Row, Col,
  Modal, Form, message, Tooltip, Popconfirm, Empty, Alert, InputNumber, Segmented,
  Popover, Divider, Flex, Switch,
} from "antd";
import {
  SearchOutlined, ReloadOutlined, CheckOutlined, CloseOutlined, StopOutlined,
  EditOutlined, FileAddOutlined, InboxOutlined, SendOutlined,
  ClockCircleOutlined,
  InfoCircleOutlined, EyeOutlined, UnorderedListOutlined,
  TruckOutlined, DollarOutlined,
} from "@ant-design/icons";
import type { ColumnsType, ColumnType } from "antd/es/table";
import dayjs from "dayjs";
import isoWeek from "dayjs/plugin/isoWeek";
import { brand } from "@/lib/theme";
import { useResponsive, modalWidth } from "@/lib/responsive";

dayjs.extend(isoWeek);
import { useCachedFetch } from "@/lib/useCachedFetch";
import { formatDateOnly, formatDateOnlyShort, dateOnlyLocal } from "@/lib/dates";
import { formatOtCodigo, formatOtInternaCodigo } from "@/lib/ot-formato";
import { R2FileLink } from "@/components/R2FileLink";
import FabricanteSelect from "@/components/FabricanteSelect";
import { ExportarExcelButton, type ExportColumn } from "@/components/ExportarExcelButton";
import { RequerimientosDetalleEmbebido } from "@/app/(dashboard)/requerimientos/detalle/page";
import { puedeEscribirApi } from "@/lib/acceso-rutas";
import {
  numeracionColumn,
  columnasParaExcel,
  type ExcelSpec,
  paginacionEstandar,
  PAGINATION_PAGE_SIZE,
  useColumnasOcultas,
  ColumnasToggleButton,
  visibleColumns,
  useColumnasRedimensionables,
  useRangoFechasPersistente,
  usePersistedState,
  RangoFechasFiltro,
  dentroDeRango,
  filtroPorColumna,
  useAbortableFetch,
} from "@/lib/tables";

const { Title, Text } = Typography;

interface RequerimientoRow {
  id: number;
  ot_id: number;
  nro_req: string | null;
  item_req: number | null;
  tipo_codigo: string;
  material_id: number | null;
  material_codigo: string | null;
  descripcion: string | null;
  cantidad: string;
  unidad_medida: string | null;
  // Precio con el que se PIDIÓ el item.
  precio_unitario: string | null;
  // Precio y cantidad REALES de la OC — el editor de OC no pisa el
  // requerimiento, los guarda en columnas paralelas. Null si aún no hay OC.
  oc_precio_unitario?: string | number | null;
  oc_cantidad?: string | number | null;
  moneda: string | null;
  proveedor_id: number | null;
  fecha_solicitud: string;
  fecha_requerida: string | null;
  fecha_entrega_esperada: string | null;
  status_requerimiento_codigo: string | null;
  status_cotizacion_codigo: string | null;
  status_oc_codigo: string | null;
  status_requerimiento: { codigo: string; nombre: string } | null;
  status_cotizacion: { codigo: string; nombre: string } | null;
  status_oc: { codigo: string; nombre: string } | null;
  usuario_aprueba: string | null;
  // Quién creó el requerimiento (nombre del usuario al registrarlo).
  usuario_solicita?: string | null;
  fecha_aprobacion: string | null;
  // Comentario / recomendación del aprobador, opcional. Visible como columna
  // en la tabla (truncada + tooltip) y en el popover de "aprobado por".
  comentario_aprobacion?: string | null;
  // Ubicación física en el almacén HP&K (zona + celda).
  almacen_zona?: { codigo: string; nombre: string } | null;
  almacen_posicion?: { codigo: string } | null;
  proveedor: { id: number; razon_social: string } | null;
  compra: { id: number; numero_po: string; moneda_codigo?: string | null; proveedor?: { razon_social: string; nombre_comercial: string | null } | null } | null;
  po_id: number | null;
  es_adicional: boolean | null;
  // Ítem libre agregado en el editor de OC (no es un requerimiento). Solo
  // llega al Excel (completarFilasExcel), nunca a la tabla.
  solo_para_oc?: boolean | null;
  orden_trabajo: {
    id: number;
    // OrdenTrabajo.ot es INTEGER en BD (NNNNYY); union por defensa.
    ot: number | string | null;
    tipo_codigo: string | null;
    descripcion: string | null;
    cod_rep_flota: string | null;
    cliente: { codigo: string; razon_social: string; nombre_comercial: string | null } | null;
    codigo_reparacion: { codigo: string; descripcion: string } | null;
  } | null;
  // Para items que pertenecen a una OT interna (la API ahora devuelve esta
  // relación). Si orden_trabajo es null, se usa este como fallback.
  // OrdenTrabajoInterna.ot es INTEGER (NNNNYY) — se renderea con
  // formatOtInternaCodigo (OIXXXXYY).
  orden_trabajo_interna?: {
    id: number;
    ot: number | string | null;
    descripcion: string | null;
  } | null;
  material: {
    codigo: string; descripcion: string; unidad_medida_codigo: string | null;
    stock_actual: string | number | null; precio: string | number | null; moneda_codigo: string | null;
    // Ubicación del material en el almacén de stock — texto libre del catálogo
    // ("A5 - CAJA 1", "C4"). Es dónde vive el material, distinto de la
    // zona/celda del requerimiento (que es dónde quedaron SUS unidades al
    // recepcionar la OC).
    ubicacion?: string | null;
  } | null;
  // Unidades del material que están en almacén pero ya asignadas a una OT
  // (llegaron de una OC y esperan despacho). El stock realmente tomable es
  // stock_actual − _stock_reservado. Ver src/lib/stock-reservado.ts.
  _stock_reservado?: number;
  _stock_reservado_ots?: string[];
  observaciones?: string | null;
  adjuntos?: { id: number; nombre_archivo: string; r2_key: string; tamano: number }[];
}

interface CatalogOpt { codigo: string; nombre: string; orden?: number | null }
interface ProveedorOpt { id: number; razon_social: string; ruc: string | null }

// Dónde encontrar físicamente el item. Dos fuentes, distintas a propósito:
//   - `req`: zona + celda asignadas a ESTE requerimiento al recepcionar su OC
//     (esas unidades puntuales). Deja de aplicar si ya se entregó al técnico.
//   - `catalogo`: la ubicación del material en el almacén de stock
//     (Material.ubicacion, texto libre tipo "A5 - CAJA 1"). Es la que sirve
//     cuando el item todavía no tiene OC pero hay stock para tomar.
// Devuelve null si no hay ninguna de las dos.
function ubicacionAlmacenDe(r: RequerimientoRow): { texto: string; detalle: string; origen: "req" | "catalogo" } | null {
  const entregado = (r.status_oc?.codigo ?? r.status_oc_codigo) === "ENTREGADO";
  if (!entregado && r.almacen_zona) {
    const pos = r.almacen_posicion?.codigo;
    return {
      texto: `${r.almacen_zona.codigo}${pos ? `/${pos}` : ""}`,
      detalle: `${r.almacen_zona.codigo} — ${r.almacen_zona.nombre}${pos ? ` · celda ${pos}` : ""}`,
      origen: "req",
    };
  }
  const ubic = (r.material?.ubicacion ?? "").trim();
  if (ubic) {
    return {
      texto: ubic,
      detalle: `Ubicación del material en el almacén de stock: ${ubic}`,
      origen: "catalogo",
    };
  }
  return null;
}

// Precio EFECTIVO del item: el de la OC si ya fue comprado, sino el del
// requerimiento. Sin esto, un item comprado a 628.94 seguía figurando al
// precio con que se pidió (a veces un placeholder de 0.10).
function precioEfectivo(r: RequerimientoRow): number | null {
  if (r.oc_precio_unitario != null) return Number(r.oc_precio_unitario);
  return r.precio_unitario != null ? Number(r.precio_unitario) : null;
}
// Cantidad efectiva (override de la OC si existe).
function cantidadEfectiva(r: RequerimientoRow): number {
  return Number(r.oc_cantidad ?? r.cantidad ?? 0);
}
// PEN es el código legacy de soles: se agrupa con SOL.
const monedaNorm = (m: string | null | undefined) => {
  const u = (m ?? "USD").toUpperCase();
  return u === "PEN" ? "SOL" : u;
};
// Costo de lo PEDIDO (requerimiento), solo en la columna de su moneda.
function costoPedido(r: RequerimientoRow, moneda: "USD" | "SOL"): number | "" {
  // Un ítem libre de OC no se pidió: solo tiene costo OC.
  if (r.solo_para_oc) return "";
  if (r.precio_unitario == null || monedaNorm(r.moneda) !== moneda) return "";
  return Number(r.cantidad ?? 0) * Number(r.precio_unitario);
}
// Costo según la OC (cantidad/precio/moneda de la OC). Vacío si no tiene OC.
function costoOC(r: RequerimientoRow, moneda: "USD" | "SOL"): number | "" {
  if (r.po_id == null) return "";
  const pe = precioEfectivo(r);
  if (pe == null || monedaNorm(monedaEfectiva(r)) !== moneda) return "";
  return pe * cantidadEfectiva(r);
}
// Moneda del precio efectivo: si el precio viene de la OC, va en la moneda de
// la OC (un item pedido en USD puede comprarse en SOL). Mismo criterio que la
// pestaña Costos de la OT (src/lib/costos-ot.ts).
function monedaEfectiva(r: RequerimientoRow): string {
  if (r.oc_precio_unitario != null) return r.compra?.moneda_codigo ?? r.moneda ?? "";
  return r.moneda ?? "";
}

// Stock que este requerimiento puede realmente tomar del almacén: el físico
// menos lo que ya tiene dueño (material recibido de una OC para otra OT que
// todavía no se despachó al técnico).
function stockLibreDe(r: RequerimientoRow): number {
  return Math.max(0, Number(r.material?.stock_actual ?? 0) - Number(r._stock_reservado ?? 0));
}

const TIPO_COLOR: Record<string, string> = { MAC: "blue", CAD: "orange", SER: "purple" };
const REQ_COLOR: Record<string, string> = { SIN_APROBACION: "default", APROBADO: "success", DESAPROBADO: "error", ANULADO: "default", CERRADO: "blue" };
const COT_COLOR: Record<string, string> = { PEND_COT: "default", PEND_APROB: "processing", APROBADO: "success", COMPLETO: "success", ANULADO: "error" };
const OC_COLOR: Record<string, string> = { PEND_OC: "default", PROCESO: "processing", ENTREGADO: "success", COMPLETO: "success", INCOMPLETO: "warning", ANULADO: "error", DEVOLUCION: "warning" };

// KPI compacto que muestra el conteo global y por item lado a lado.
function KpiRqItem({
  title, icon, color, rq, items,
}: {
  title: string;
  icon: React.ReactNode;
  color: string;
  rq: number;
  items: number;
}) {
  return (
    <div>
      <div style={{ fontSize: 12, color: "rgba(0,0,0,0.65)", marginBottom: 4, display: "flex", alignItems: "center", gap: 4 }}>
        {icon}<span>{title}</span>
      </div>
      <Row gutter={4} align="middle">
        <Col span={12}>
          <div style={{ lineHeight: 1.1 }}>
            <div style={{ fontSize: 18, fontWeight: 700, color }}>{rq}</div>
            <div style={{ fontSize: 10, color: "rgba(0,0,0,0.45)" }}>global</div>
          </div>
        </Col>
        <Col span={12}>
          <div style={{ lineHeight: 1.1 }}>
            <div style={{ fontSize: 18, fontWeight: 700, color }}>{items}</div>
            <div style={{ fontSize: 10, color: "rgba(0,0,0,0.45)" }}>item</div>
          </div>
        </Col>
      </Row>
    </div>
  );
}

function fmtMonto(v: number) {
  return v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// Bloque para una moneda específica (USD o SOL): total grande + catálogo + real.
function BloqueMoneda({
  codigo, simbolo, color,
  total, catalogo, real,
}: {
  codigo: string;
  simbolo: string;
  color: string;
  total: number;
  catalogo: number;
  real: number;
}) {
  return (
    <div style={{ borderLeft: `3px solid ${color}`, paddingLeft: 8, lineHeight: 1.1 }}>
      <div style={{ fontSize: 10, color: "rgba(0,0,0,0.55)", fontWeight: 600, letterSpacing: 0.4 }}>
        {codigo}
      </div>
      <div style={{ fontSize: 18, fontWeight: 700, color }}>
        {simbolo} {fmtMonto(total)}
      </div>
      <div style={{ fontSize: 10, color: "rgba(0,0,0,0.55)", marginTop: 2 }}>
        Catálogo: <b>{fmtMonto(catalogo)}</b>
      </div>
      <div style={{ fontSize: 10, color: "rgba(0,0,0,0.55)" }}>
        Real (PO): <b>{fmtMonto(real)}</b>
      </div>
    </div>
  );
}

// KPI especial: precio global. Sin PO → catálogo, con PO → real.
// Cuenta SOLO USD y SOL por separado (no se mezclan entre sí).
function KpiPrecioGlobal({
  total, catalogo, real,
}: {
  total: Record<string, number>;
  catalogo: Record<string, number>;
  real: Record<string, number>;
}) {
  const usdTotal = total.USD ?? 0;
  const usdCat = catalogo.USD ?? 0;
  const usdReal = real.USD ?? 0;
  const solTotal = total.SOL ?? 0;
  const solCat = catalogo.SOL ?? 0;
  const solReal = real.SOL ?? 0;

  // Detecta monedas inesperadas para no esconder datos.
  const otras = Object.keys(total).filter((k) => k !== "USD" && k !== "SOL" && (total[k] ?? 0) > 0);

  return (
    <div>
      <div style={{ fontSize: 12, color: "rgba(0,0,0,0.65)", marginBottom: 8, display: "flex", alignItems: "center", gap: 4 }}>
        <DollarOutlined style={{ color: brand.navy }} />
        <Tooltip title="Sin PO: precio de catálogo (material). Con PO: precio real de la OC. Cada moneda se cuenta por separado.">
          <span>Precio global</span>
        </Tooltip>
      </div>
      <Row gutter={12} align="top">
        <Col span={12}>
          <BloqueMoneda
            codigo="USD"
            simbolo="$"
            color={brand.navy}
            total={usdTotal}
            catalogo={usdCat}
            real={usdReal}
          />
        </Col>
        <Col span={12}>
          <BloqueMoneda
            codigo="SOL"
            simbolo="S/"
            color="#52c41a"
            total={solTotal}
            catalogo={solCat}
            real={solReal}
          />
        </Col>
      </Row>
      {otras.length > 0 && (
        <div style={{ marginTop: 6, fontSize: 10, color: "rgba(0,0,0,0.55)" }}>
          Otras monedas detectadas:{" "}
          {otras.map((m) => `${m} ${fmtMonto(total[m] ?? 0)}`).join(" · ")}
        </div>
      )}
    </div>
  );
}

export default function RequerimientosPage() {
  const router = useRouter();
  const [rows, setRows] = useState<RequerimientoRow[]>([]);
  const [, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGINATION_PAGE_SIZE);
  const { ocultas, setOcultas } = useColumnasOcultas("requerimientos-list-cols-v1");
  // Grupos efectivamente visibles después de TODOS los filtros (rangos +
  // filtros de columna). La setea Table.onChange; el export aplana sus items.
  // Usamos un tipo mínimo porque la interfaz `GrupoReq` está declarada
  // más abajo en este mismo componente — un tipo estructural sirve igual.
  const [vistaActual, setVistaActual] = useState<readonly { items: RequerimientoRow[] }[] | null>(null);
  // Modo de visualización: agrupado por requerimiento (cada fila es un nro_req,
  // se expande para ver items) o plano por item (cada fila es un OTRepuesto).
  // Persistido en localStorage para que la elección sobreviva a refresh.
  const [vistaModo, setVistaModo] = usePersistedState<"grupos" | "items">("requerimientos-vista-modo", "grupos");
  // Filas visibles de la vista "Por ítem" (las reporta el embebido) → Excel.
  const [filasVistaItems, setFilasVistaItems] = useState<RequerimientoRow[]>([]);
  const onFilasVistaItems = useCallback((rs: unknown[]) => setFilasVistaItems(rs as RequerimientoRow[]), []);
  const { rango: rangoSol, setRango: setRangoSol } = useRangoFechasPersistente("req-list-rango-sol");
  const { rango: rangoReq, setRango: setRangoReq } = useRangoFechasPersistente("req-list-rango-req");
  const [semanaSel, setSemanaSel] = useState<dayjs.Dayjs | null>(null);
  // Sobre qué fecha aplica el filtro de semana: solicitud o requerida.
  const [semanaCampo, setSemanaCampo] = useState<"solicitud" | "requerida">("solicitud");

  // Selección de semana (estilo planificación): filtra al rango lunes–domingo
  // de la semana ISO elegida, sobre Fecha solicitud o Fecha requerida según el toggle.
  const aplicarSemana = useCallback((d: dayjs.Dayjs | null, campo: "solicitud" | "requerida") => {
    const rango = d ? { desde: d.startOf("isoWeek"), hasta: d.endOf("isoWeek") } : { desde: null, hasta: null };
    if (campo === "solicitud") {
      setRangoSol(rango);
      setRangoReq({ desde: null, hasta: null });
    } else {
      setRangoReq(rango);
      setRangoSol({ desde: null, hasta: null });
    }
  }, [setRangoSol, setRangoReq]);

  const onSemanaChange = useCallback((d: dayjs.Dayjs | null) => {
    setSemanaSel(d);
    aplicarSemana(d, semanaCampo);
  }, [aplicarSemana, semanaCampo]);

  const onSemanaCampoChange = useCallback((campo: "solicitud" | "requerida") => {
    setSemanaCampo(campo);
    if (semanaSel) aplicarSemana(semanaSel, campo);
  }, [semanaSel, aplicarSemana]);

  // Filtros
  // Filtros persistidos por usuario.
  // La búsqueda NO se persiste (mismo criterio que /despachos): un texto viejo
  // rehidratado esconde filas sin que el usuario recuerde por qué.
  const [search, setSearch] = useState<string>("");
  const [filterOt, setFilterOt] = usePersistedState<string>("req-list-filter-ot", "");
  const [filterStatusReq, setFilterStatusReq] = usePersistedState<string | undefined>("req-list-status-req", undefined);
  // NOTA (2026-09-08): se eliminó filterStatusCot — su Select se retiró el
  // 2026-08-27 (ver nota de catálogos) pero el estado persistido seguía
  // mandándose al API: quien lo dejó activado veía la lista filtrada
  // invisiblemente y sin forma de quitarlo desde la UI.
  const [filterStatusOc, setFilterStatusOc] = usePersistedState<string | undefined>("req-list-status-oc", undefined);
  const [filterTipo, setFilterTipo] = usePersistedState<string | undefined>("req-list-tipo", undefined);
  const [filterProveedor, setFilterProveedor] = usePersistedState<number | undefined>("req-list-proveedor", undefined);
  const [filterFechas, setFilterFechas] = useState<[dayjs.Dayjs | null, dayjs.Dayjs | null] | null>(null);
  const [soloAprobadosSinOC, setSoloAprobadosSinOC] = usePersistedState<boolean>("req-list-solo-aprob-sin-oc", false);

  // Selección
  const [selectedKeys, setSelectedKeys] = useState<number[]>([]);

  // Roles
  const [roles, setRoles] = useState<string[]>([]);
  const isAdmin = roles.includes("admin");
  // Logística también puede anular (antes solo devolvía a revisión; 2026-11-10).
  const puedeAnular = isAdmin || puedeEscribirApi(roles, "/api/requerimientos/0/precio", "PATCH");

  const [messageApi, contextHolder] = message.useMessage();
  const { screens } = useResponsive();
  const [modalApi, modalCtx] = Modal.useModal();

  // Editar modal (admin)
  const [editOpen, setEditOpen] = useState(false);
  const [editingRow, setEditingRow] = useState<RequerimientoRow | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editForm] = Form.useForm<{
    descripcion: string;
    cantidad: number;
    unidad_medida?: string;
    material_codigo?: string;
    fabricante_codigo?: string;
    fecha_requerida?: dayjs.Dayjs | null;
    observaciones?: string;
  }>();

  // Catálogos cacheados
  type Wrapped<T> = { data: T[] } | null;
  const srRes = useCachedFetch<Wrapped<CatalogOpt>>("/api/catalogos?tabla=statusRequerimiento");
  const soRes = useCachedFetch<Wrapped<CatalogOpt>>("/api/catalogos?tabla=statusOc");
  // NOTA (2026-08-27): acá se cargaban también los catálogos de
  // statusCotizacion y ubicacion. Sus únicos consumidores (statusCotOpts,
  // cotLabel, ubicacionesOpts) estaban muertos, así que eran dos requests por
  // carga de pantalla para nada. Si vuelve el filtro por estado de cotización
  // o por ubicación, hay que traerlos de nuevo.
  const provRes = useCachedFetch<Wrapped<ProveedorOpt>>("/api/proveedores?limit=10000");
  const matsRes = useCachedFetch<Wrapped<{ codigo: string; descripcion: string; fabricante_codigo: string | null; unidad_medida_codigo: string | null }>>("/api/materiales?limit=10000");
  const materiales = matsRes?.data ?? [];

  const statusReqOpts = (srRes?.data ?? []).map((s) => ({ value: s.codigo, label: s.nombre }));
  const statusOcOpts = (soRes?.data ?? []).map((s) => ({ value: s.codigo, label: s.nombre }));
  const proveedoresOpts = (provRes?.data ?? []).map((p) => ({ value: p.id, label: `${p.razon_social}${p.ruc ? ` (${p.ruc})` : ""}` }));

  useEffect(() => {
    fetch("/api/me").then((r) => r.ok ? r.json() : null).then((d) => { if (Array.isArray(d?.user?.roles)) setRoles(d.user.roles); }).catch(() => { /* noop */ });
  }, []);

  // NOTA (2026-08-27): acá vivía el fetch a /api/requerimientos/stats. Las
  // tarjetas de KPI que lo consumían se sacaron en 42daeb6 ("KPIs removidos"),
  // pero el fetch quedó: cada carga y cada cambio de filtro disparaba un
  // agregado pesado sobre toda la tabla cuyo resultado no se renderizaba en
  // ningún lado. El endpoint sigue existiendo (y ya corregido) por si se
  // vuelven a montar los KPIs.

  const abortable = useAbortableFetch();
  const fetchData = useCallback(async () => {
    const controller = abortable.start();
    setLoading(true);
    try {
      // Carga TODOS los requerimientos de una sola vez (limit alto). Sin esto,
      // con limit=100 default el usuario solo veía la primera página y algunos
      // items externos no aparecían. La paginación pasa a ser client-side.
      const params = new URLSearchParams({ page: "1", limit: "10000" });
      if (search) params.set("search", search);
      if (filterOt) params.set("ot", filterOt);
      if (filterStatusReq) params.set("status_req", filterStatusReq);
      if (filterStatusOc) params.set("status_oc", filterStatusOc);
      if (filterTipo) params.set("tipo", filterTipo);
      if (filterProveedor) params.set("proveedor_id", String(filterProveedor));
      // Mandar solo el día (YYYY-MM-DD): estas columnas son @db.Date
      // (medianoche UTC). Con toISOString() la medianoche de Lima llega como
      // T05:00Z y el gte excluía las filas del propio día "Desde".
      if (filterFechas?.[0]) params.set("fecha_desde", filterFechas[0].format("YYYY-MM-DD"));
      if (filterFechas?.[1]) params.set("fecha_hasta", filterFechas[1].format("YYYY-MM-DD"));
      if (rangoSol.desde) params.set("sol_desde", rangoSol.desde.format("YYYY-MM-DD"));
      if (rangoSol.hasta) params.set("sol_hasta", rangoSol.hasta.format("YYYY-MM-DD"));
      if (rangoReq.desde) params.set("req_desde", rangoReq.desde.format("YYYY-MM-DD"));
      if (rangoReq.hasta) params.set("req_hasta", rangoReq.hasta.format("YYYY-MM-DD"));
      if (soloAprobadosSinOC) params.set("solo_aprobados_sin_oc", "1");

      const res = await fetch(`/api/requerimientos?${params}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (res.ok) {
        const j = await res.json();
        // Los borradores no salen en esta lista (son del solicitante y aún no se enviaron).
        setRows(((j.data ?? []) as RequerimientoRow[]).filter((r) => r.status_requerimiento_codigo !== "BORRADOR"));
        setTotal(j.total ?? 0);
      }
    } catch (e) {
      if (abortable.isAbort(e)) return;
      throw e;
    } finally {
      if (abortable.isCurrent(controller)) setLoading(false);
    }
  }, [search, filterOt, filterStatusReq, filterStatusOc, filterTipo, filterProveedor, filterFechas, rangoSol, rangoReq, soloAprobadosSinOC, abortable]);

  useEffect(() => { fetchData(); }, [fetchData]);

  function clearFilters() {
    setSearch(""); setFilterOt(""); setFilterStatusReq(undefined);
    setFilterStatusOc(undefined); setFilterTipo(undefined); setFilterProveedor(undefined);
    setFilterFechas(null); setSoloAprobadosSinOC(false); setPage(1);
    setSemanaSel(null); setRangoSol({ desde: null, hasta: null }); setRangoReq({ desde: null, hasta: null });
  }

  // Filtros activos, incluidos los que se RECUERDAN entre sesiones (pestaña de
  // estado, OT, estado OC, tipo, proveedor, rangos de fecha). Se muestran sobre
  // la tabla: sin esto el usuario buscaba una OT, veía menos filas de las que
  // esperaba y el Excel bajaba "solo 121" sin saber por qué (OI003126, 2026-11-24).
  const fmtRango = (r: { desde: dayjs.Dayjs | null; hasta: dayjs.Dayjs | null }) =>
    `${r.desde ? r.desde.format("DD/MM/YY") : "…"} – ${r.hasta ? r.hasta.format("DD/MM/YY") : "…"}`;
  const filtrosActivos: string[] = [
    ...(search ? [`Búsqueda: "${search}"`] : []),
    ...(filterStatusReq ? [`Estado REQ: ${filterStatusReq}`] : []),
    ...(filterOt ? [`OT: ${filterOt}`] : []),
    ...(filterStatusOc ? [`Estado OC: ${filterStatusOc}`] : []),
    ...(filterTipo ? [`Tipo: ${filterTipo}`] : []),
    ...(filterProveedor ? ["Proveedor"] : []),
    ...(soloAprobadosSinOC ? ["Listos para OC"] : []),
    ...(rangoSol.desde || rangoSol.hasta ? [`F. Solicitud: ${fmtRango(rangoSol)}`] : []),
    ...(rangoReq.desde || rangoReq.hasta ? [`F. Requerida: ${fmtRango(rangoReq)}`] : []),
  ];

  // Selección candidata para acciones bulk
  const selectedRows = useMemo(() => rows.filter((r) => selectedKeys.includes(r.id)), [rows, selectedKeys]);
  const elegiblesAprobar = selectedRows.filter((r) => r.status_requerimiento_codigo === "SIN_APROBACION");

  // ── Helpers que iteran un endpoint POST por cada item ──
  async function bulkPost(items: RequerimientoRow[], path: (id: number) => string, label: string) {
    let ok = 0, errs = 0;
    // Motivos distintos de los rechazos (ej. "Falta la medida en ... cromado"):
    // antes solo se decía "N con error" y no se sabía qué corregir.
    const motivos = new Set<string>();
    for (const r of items) {
      const res = await fetch(path(r.id), { method: "POST" });
      if (res.ok) ok++;
      else {
        errs++;
        const j = await res.json().catch(() => null);
        if (j?.error) motivos.add(String(j.error));
      }
    }
    if (ok > 0) messageApi.success(`${label}: ${ok} item(s).`);
    if (errs > 0) {
      const lista = [...motivos].slice(0, 3);
      messageApi.warning({ content: `${errs} con error.${lista.length ? " " + lista.join(" · ") : ""}`, duration: 8 });
    }
    return { ok, errs };
  }
  async function aprobarItems(items: RequerimientoRow[]) {
    await bulkPost(items, (id) => `/api/requerimientos/${id}/aprobar`, "Aprobados");
    setSelectedKeys([]); fetchData();
  }
  async function enviarItems(items: RequerimientoRow[]) {
    await bulkPost(items, (id) => `/api/requerimientos/${id}/enviar-a-aprobacion`, "Enviados a aprobación");
    setSelectedKeys([]); fetchData();
  }
  async function anularItems(items: RequerimientoRow[]) {
    let ok = 0, errs = 0;
    for (const r of items) {
      const res = await fetch(`/api/requerimientos/${r.id}/anular`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (res.ok) ok++; else errs++;
    }
    if (ok > 0) messageApi.success(`Anulados ${ok} item(s).`);
    if (errs > 0) messageApi.warning(`${errs} con error.`);
    setSelectedKeys([]); fetchData();
  }
  // Wrapper para mantener el botón global compatible con la firma anterior.
  async function aprobarBulk() { await aprobarItems(elegiblesAprobar); }

  // ── Acciones admin por fila ──
  async function aprobar(r: RequerimientoRow) {
    const res = await fetch(`/api/requerimientos/${r.id}/aprobar`, { method: "POST" });
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      messageApi.error(err?.error ?? "Error.");
      return;
    }
    messageApi.success(`${r.nro_req ?? "Item"} aprobado.`);
    fetchData();
  }
  function desaprobar(r: RequerimientoRow) {
    let motivo = "";
    modalApi.confirm({
      title: `Desaprobar ${r.nro_req ?? "requerimiento"}`,
      content: (
        <Input.TextArea rows={3} placeholder="Motivo (opcional)" onChange={(e) => { motivo = e.target.value; }} />
      ),
      okText: "Desaprobar", okButtonProps: { danger: true },
      onOk: async () => {
        const res = await fetch(`/api/requerimientos/${r.id}/desaprobar`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ motivo: motivo || null }),
        });
        if (!res.ok) { const err = await res.json().catch(() => null); messageApi.error(err?.error ?? "Error."); return; }
        messageApi.success(`Desaprobado.`); fetchData();
      },
    });
  }
  function anular(r: RequerimientoRow) {
    let motivo = "";
    modalApi.confirm({
      title: `Anular ${r.nro_req ?? "requerimiento"}`,
      content: (
        <Input.TextArea rows={3} placeholder="Motivo (opcional)" onChange={(e) => { motivo = e.target.value; }} />
      ),
      okText: "Anular", okButtonProps: { danger: true },
      onOk: async () => {
        const res = await fetch(`/api/requerimientos/${r.id}/anular`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ motivo: motivo || null }),
        });
        if (!res.ok) { const err = await res.json().catch(() => null); messageApi.error(err?.error ?? "Error."); return; }
        messageApi.success(`Anulado.`); fetchData();
      },
    });
  }
  function abrirEditar(r: RequerimientoRow) {
    setEditingRow(r);
    editForm.setFieldsValue({
      descripcion: r.descripcion ?? "",
      cantidad: Number(r.cantidad),
      unidad_medida: r.unidad_medida ?? undefined,
      material_codigo: r.material_codigo ?? undefined,
      fabricante_codigo: undefined, // OTRepuesto no tiene fabricante directo
      fecha_requerida: r.fecha_requerida ? dayjs(dateOnlyLocal(r.fecha_requerida)) : null,
      observaciones: undefined,
    });
    setEditOpen(true);
  }
  async function onSaveEdit() {
    if (!editingRow) return;
    const values = await editForm.validateFields().catch(() => null);
    if (!values) return;
    setEditSaving(true);
    try {
      const payload = {
        ...values,
        fecha_requerida: values.fecha_requerida ? values.fecha_requerida.format("YYYY-MM-DD") : null,
      };
      const res = await fetch(`/api/requerimientos/${editingRow.id}`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        messageApi.error(err?.error ?? "Error al guardar.");
        return;
      }
      messageApi.success("Actualizado.");
      setEditOpen(false);
      fetchData();
    } finally {
      setEditSaving(false);
    }
  }

  // ── Agrupación por nro_req ──
  // Cada grupo es un "Requerimiento" (header) con N items adentro.
  interface GrupoReq {
    key: string;
    nro_req: string | null;
    ot_id: number;
    orden_trabajo: RequerimientoRow["orden_trabajo"];
    fecha_solicitud: string | null;
    fecha_requerida: string | null;
    fecha_entrega_esperada: string | null;
    // Fecha de aprobación del requerimiento: la más reciente entre los items
    // del grupo (un grupo puede tener items aprobados en distintos momentos).
    fecha_aprobacion: string | null;
    total_items: number;
    cantidad_total: number;
    // Total estimado del grupo = Σ (cantidad × material.precio).
    // Si los items tienen monedas distintas, se reporta el total de cada una.
    total_estimado_usd: number;
    total_estimado_sol: number;
    items: RequerimientoRow[];
    // Agregados de status (códigos únicos presentes)
    estados_req: string[];
    estados_cot: string[];
    estados_oc: string[];
    numero_po: string | null; // si todos los items comparten la misma OC
    proveedor_nombre: string | null; // si todos comparten proveedor
    // Quién hizo el requerimiento; si los items los cargaron distintos
    // usuarios, se listan todos separados por " / ".
    solicitantes: string | null;
  }

  function earliest(a: string | null, b: string | null): string | null {
    if (!a) return b;
    if (!b) return a;
    return new Date(a) < new Date(b) ? a : b;
  }
  function latest(a: string | null, b: string | null): string | null {
    if (!a) return b;
    if (!b) return a;
    return new Date(a) > new Date(b) ? a : b;
  }

  const grupos = useMemo<GrupoReq[]>(() => {
    const map = new Map<string, RequerimientoRow[]>();
    for (const r of rows) {
      // Key compuesta: incluye ot_id + ot_interna para que reqs con el mismo
      // nro_req pero de distintas OTs (externa vs interna) no se fusionen.
      // Antes se usaba sólo `r.nro_req` y los items externos se "perdían" al
      // colisionar con internos del mismo nro.
      const otiId = r.orden_trabajo_interna?.id ?? "_";
      const baseKey = r.nro_req ?? `__sin_req_${r.id}`;
      const key = `${r.ot_id ?? "_"}|${otiId}|${baseKey}`;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(r);
    }
    return Array.from(map.entries()).map(([key, items]) => {
      items.sort((a, b) => (a.item_req ?? 0) - (b.item_req ?? 0));
      const first = items[0];
      const setUniq = (vals: (string | undefined | null)[]) =>
        Array.from(new Set(vals.filter((v): v is string => !!v)));
      const cantidad_total = items.reduce((s, i) => s + Number(i.cantidad), 0);
      // Precio estimado por moneda (USD vs SOL). Tomamos material.precio del catálogo.
      let total_estimado_usd = 0;
      let total_estimado_sol = 0;
      for (const i of items) {
        const precioCat = Number(i.material?.precio ?? 0);
        if (!Number.isFinite(precioCat) || precioCat <= 0) continue;
        const subt = precioCat * Number(i.cantidad);
        const mon = (i.material?.moneda_codigo ?? "USD").toUpperCase();
        if (mon === "SOL" || mon === "PEN") total_estimado_sol += subt;
        else total_estimado_usd += subt;
      }
      const numerosPo = setUniq(items.map((i) => i.compra?.numero_po ?? null));
      const proveedores = setUniq(items.map((i) => i.proveedor?.razon_social ?? null));
      let fSol: string | null = null;
      let fReq: string | null = null;
      let fEnt: string | null = null;
      let fAprob: string | null = null;
      for (const i of items) {
        // Fecha WO/Solicitud: la más LEJADA del grupo (último pedido emitido).
        fSol = latest(fSol, i.fecha_solicitud);
        // Fecha requerida: la más CERCANA del grupo (la más urgente).
        fReq = earliest(fReq, i.fecha_requerida);
        // Fecha entrega esperada: la más cercana (la primera entrega prevista).
        fEnt = earliest(fEnt, i.fecha_entrega_esperada);
        // Fecha aprobación: la más LEJADA del grupo (la última en aprobarse).
        fAprob = latest(fAprob, i.fecha_aprobacion);
      }
      return {
        key,
        // Tomamos el nro_req del primer item (todos en el grupo lo comparten
        // por construcción de la key compuesta arriba).
        nro_req: first.nro_req,
        ot_id: first.ot_id,
        orden_trabajo: first.orden_trabajo,
        fecha_solicitud: fSol,
        fecha_requerida: fReq,
        fecha_entrega_esperada: fEnt,
        fecha_aprobacion: fAprob,
        total_items: items.length,
        cantidad_total,
        total_estimado_usd,
        total_estimado_sol,
        items,
        estados_req: setUniq(items.map((i) => i.status_requerimiento?.codigo)),
        estados_cot: setUniq(items.map((i) => i.status_cotizacion?.codigo)),
        estados_oc: setUniq(items.map((i) => i.status_oc?.codigo)),
        numero_po: numerosPo.length === 1 ? numerosPo[0] : null,
        proveedor_nombre: proveedores.length === 1 ? proveedores[0] : null,
        solicitantes: setUniq(items.map((i) => i.usuario_solicita?.trim() || null)).join(" / ") || null,
      };
    });
  }, [rows]);

  // Helper: render un grupo de status como Tag(s). Si todos coinciden, un tag; si hay mezcla, "Mixto".
  function renderStatusResumen(
    codes: string[],
    palette: Record<string, string>,
    label: (c: string) => string,
  ) {
    if (codes.length === 0) return <Text type="secondary" style={{ fontSize: 10 }}>—</Text>;
    if (codes.length === 1) {
      const c = codes[0];
      return <Tag color={palette[c] ?? "default"} style={{ margin: 0, fontSize: 10 }}>{label(c)}</Tag>;
    }
    return (
      <Tooltip title={codes.map(label).join(" / ")}>
        <Tag color="warning" style={{ margin: 0, fontSize: 10 }}>Mixto ({codes.length})</Tag>
      </Tooltip>
    );
  }

  // Diccionarios de label desde catálogo cacheado (fallback al código si no está)
  const reqLabel = (c: string) =>
    (srRes?.data ?? []).find((s) => s.codigo === c)?.nombre ?? c;
  const ocLabel = (c: string) =>
    (soRes?.data ?? []).find((s) => s.codigo === c)?.nombre ?? c;

  // Data filtrada que se va a renderizar — la usamos como base para los filtros tipo Excel.
  const gruposFiltrados = useMemo(() => grupos.filter((g) =>
    dentroDeRango(g, "fecha_solicitud", rangoSol) &&
    dentroDeRango(g, "fecha_requerida", rangoReq)
  ), [grupos, rangoSol, rangoReq]);

  // Reset vistaActual cuando cambian los grupos base — el Table reaplica
  // sus filtros de columna sobre el nuevo dataset y vuelve a llamar onChange.
  useEffect(() => { setVistaActual(null); }, [gruposFiltrados]);

  // Items visibles aplanados (filtros server-side + rangos + filtros de
  // columna de la tabla ya aplicados) — fuente del export a Excel.
  const itemsVisibles = useMemo(() => {
    const base: readonly { items: RequerimientoRow[] }[] = vistaActual ?? gruposFiltrados;
    return base.flatMap((g) => g.items);
  }, [vistaActual, gruposFiltrados]);

  // La tabla tiene filtros de columna (embudo) aplicados: muestra menos
  // grupos de los que trae la carga.
  const hayFiltroColumna = vistaActual != null && vistaActual.length !== gruposFiltrados.length;

  // Conteo de RQ + items visibles. El KPI "Total" lo usa para reflejar lo que
  // realmente se está viendo en la tabla — los stats del backend solo conocen
  // los filtros server-side (búsqueda, status, fechas), no los filtros de
  // columna in-table ni los rangos client-side. Sin esto, el user veía
  // "Total: 87" mientras la tabla mostraba solo 2 filas filtradas.
  const visiblesCount = useMemo(() => {
    const base = vistaActual ?? gruposFiltrados;
    const items = base.flatMap((g) => g.items);
    return { rqs: base.length, items: items.length };
  }, [vistaActual, gruposFiltrados]);

  // Helper local: filtros únicos sobre una proyección arbitraria (rutas anidadas).
  function filtroProyectado(
    data: GrupoReq[],
    pick: (g: GrupoReq) => string | null | undefined,
  ) {
    const set = new Set<string>();
    for (const g of data) {
      const v = pick(g);
      if (v == null || v === "") continue;
      set.add(String(v));
    }
    return {
      filters: [...set].sort((a, b) => a.localeCompare(b)).map((v) => ({ text: v, value: v })),
      filterSearch: true as const,
      onFilter: (value: boolean | React.Key, record: GrupoReq) =>
        String(pick(record) ?? "") === value,
    };
  }

  // Columnas del nivel "grupo" (header de cada nro_req). Cada una declara su
  // `excel`: el Excel sale de ESTA lista (mismo orden, respeta ocultas) con una
  // fila por item, por eso `excel.value` recibe el item (RequerimientoRow).
  type ColumnasGrupoConExcel = (ColumnType<GrupoReq> & {
    excel?: false | ExcelSpec<RequerimientoRow> | ExcelSpec<RequerimientoRow>[];
  })[];
  const otCodigoDe = (r: RequerimientoRow) => r.orden_trabajo?.ot != null
    ? formatOtCodigo(r.orden_trabajo.ot, r.orden_trabajo.tipo_codigo, "")
    : formatOtInternaCodigo(r.orden_trabajo_interna?.ot, "");
  const groupColumns: ColumnasGrupoConExcel = [
    { ...numeracionColumn<GrupoReq>({ current: page, pageSize }), excel: false },
    {
      title: "OT", key: "ot", width: 110, align: "center",
      excel: { label: "OT", value: otCodigoDe },
      ...filtroProyectado(gruposFiltrados, (g) => {
        if (g.orden_trabajo?.ot != null) {
          return formatOtCodigo(g.orden_trabajo.ot, g.orden_trabajo.tipo_codigo, "");
        }
        return formatOtInternaCodigo(g.items[0]?.orden_trabajo_interna?.ot, "");
      }),
      sorter: (a, b) => {
        const va = a.orden_trabajo?.ot != null
          ? formatOtCodigo(a.orden_trabajo.ot, a.orden_trabajo.tipo_codigo, "")
          : formatOtInternaCodigo(a.items[0]?.orden_trabajo_interna?.ot, "");
        const vb = b.orden_trabajo?.ot != null
          ? formatOtCodigo(b.orden_trabajo.ot, b.orden_trabajo.tipo_codigo, "")
          : formatOtInternaCodigo(b.items[0]?.orden_trabajo_interna?.ot, "");
        return va.localeCompare(vb);
      },
      render: (_, g) => {
        // OT externa: formato según tipo (REP raw, BIE→V######, SER→S######).
        if (g.orden_trabajo?.ot != null) {
          const label = formatOtCodigo(g.orden_trabajo.ot, g.orden_trabajo.tipo_codigo);
          return (
            <a onClick={() => router.push(`/ordenes-trabajo/${g.ot_id}`)} style={{ fontSize: 11 }}>
              <Tag color={brand.navy} style={{ margin: 0 }}>{label}</Tag>
            </a>
          );
        }
        // OT interna (cuando la externa es null) — OIXXXXYY.
        const oti = g.items[0]?.orden_trabajo_interna;
        if (oti?.ot != null) {
          const label = formatOtInternaCodigo(oti.ot);
          return (
            <a onClick={() => router.push(`/ordenes-trabajo-internas/${oti.id}`)} style={{ fontSize: 11 }}>
              <Tag color={brand.cyan} style={{ margin: 0 }}>{label}</Tag>
            </a>
          );
        }
        return <Tag>#{g.ot_id}</Tag>;
      },
    },
    {
      title: "Nro Req", key: "nro", width: 160, align: "center",
      excel: { label: "Nro REQ", value: (r) => r.nro_req ?? "" },
      ...filtroPorColumna(gruposFiltrados, "nro_req"),
      sorter: (a, b) => (a.nro_req ?? "").localeCompare(b.nro_req ?? ""),
      render: (_, g) => (
        <Flex vertical gap={4} style={{ lineHeight: 1.2 }}>
          <Text strong style={{ fontSize: 12 }}>{g.nro_req ?? "(sin nro)"}</Text>
          <Text type="secondary" style={{ fontSize: 11 }}>{g.total_items} item(s)</Text>
        </Flex>
      ),
    },
    {
      title: "Solicitado por", key: "solicitante", width: 150, ellipsis: true, align: "left",
      excel: { label: "Solicitado por", value: (r) => r.usuario_solicita ?? "" },
      ...filtroProyectado(gruposFiltrados, (g) => g.solicitantes),
      sorter: (a, b) => (a.solicitantes ?? "").localeCompare(b.solicitantes ?? ""),
      render: (_, g) => g.solicitantes
        ? <Tooltip title={g.solicitantes}><Text style={{ fontSize: 11 }}>{g.solicitantes}</Text></Tooltip>
        : <Text type="secondary">—</Text>,
    },
    {
      title: "Cliente / Cod. Rep.", key: "cliente", width: 200, ellipsis: true, align: "left",
      excel: [
        { key: "cliente", label: "Cliente", value: (r) => r.orden_trabajo?.cliente?.nombre_comercial ?? r.orden_trabajo?.cliente?.razon_social ?? "" },
        { key: "codrep", label: "Cod. Rep.", value: (r) => r.orden_trabajo?.codigo_reparacion?.codigo ?? "" },
      ],
      ...filtroProyectado(gruposFiltrados, (g) =>
        g.orden_trabajo?.cliente?.nombre_comercial ?? g.orden_trabajo?.cliente?.razon_social ?? null,
      ),
      sorter: (a, b) =>
        (a.orden_trabajo?.cliente?.nombre_comercial ?? a.orden_trabajo?.cliente?.razon_social ?? "")
          .localeCompare(b.orden_trabajo?.cliente?.nombre_comercial ?? b.orden_trabajo?.cliente?.razon_social ?? ""),
      render: (_, g) => (
        <div style={{ lineHeight: 1.2 }}>
          <div style={{ fontSize: 12 }}>{g.orden_trabajo?.cliente?.nombre_comercial ?? g.orden_trabajo?.cliente?.razon_social ?? "—"}</div>
          {g.orden_trabajo?.codigo_reparacion?.codigo && (
            <Text type="secondary" style={{ fontSize: 10 }}>{g.orden_trabajo.codigo_reparacion.codigo}</Text>
          )}
        </div>
      ),
    },
    {
      title: "Descripción OT", key: "desc_ot", width: 220, ellipsis: true, align: "left",
      excel: { label: "Descripción OT", value: (r) => r.orden_trabajo?.descripcion ?? r.orden_trabajo_interna?.descripcion ?? "" },
      ...filtroProyectado(gruposFiltrados, (g) => g.orden_trabajo?.descripcion ?? null),
      sorter: (a, b) => (a.orden_trabajo?.descripcion ?? "").localeCompare(b.orden_trabajo?.descripcion ?? ""),
      render: (_, g) => g.orden_trabajo?.descripcion
        ? <Text style={{ fontSize: 11 }}>{g.orden_trabajo.descripcion}</Text>
        : <Text type="secondary">—</Text>,
    },
    {
      title: "Flota", key: "flota", width: 130, ellipsis: true, align: "left",
      excel: { label: "Flota", value: (r) => r.orden_trabajo?.cod_rep_flota ?? "" },
      ...filtroProyectado(gruposFiltrados, (g) => g.orden_trabajo?.cod_rep_flota ?? null),
      sorter: (a, b) => (a.orden_trabajo?.cod_rep_flota ?? "").localeCompare(b.orden_trabajo?.cod_rep_flota ?? ""),
      render: (_, g) => g.orden_trabajo?.cod_rep_flota
        ? <Tag color="geekblue" style={{ margin: 0 }}>{g.orden_trabajo.cod_rep_flota}</Tag>
        : <Text type="secondary">—</Text>,
    },
    {
      title: "Proveedor", key: "prov", width: 140, ellipsis: true, align: "left",
      excel: { label: "Proveedor", value: (r) => r.proveedor?.razon_social ?? "" },
      ...filtroPorColumna(gruposFiltrados, "proveedor_nombre"),
      sorter: (a, b) => (a.proveedor_nombre ?? "").localeCompare(b.proveedor_nombre ?? ""),
      render: (_, g) => g.proveedor_nombre ?? <Text type="secondary">—</Text>,
    },
    {
      title: "REQ", key: "req", width: 110, align: "center",
      excel: { label: "Estado REQ", value: (r) => r.solo_para_oc ? "Libre de OC" : (r.status_requerimiento?.nombre ?? r.status_requerimiento_codigo ?? "") },
      // Filtros estáticos por estado conocido (resumen mixto no mapea a un solo valor).
      filters: [
        { text: "Sin aprobación", value: "SIN_APROBACION" },
        { text: "Aprobado", value: "APROBADO" },
        { text: "Desaprobado", value: "DESAPROBADO" },
        { text: "Anulado", value: "ANULADO" },
      ],
      onFilter: (value, g) => g.estados_req.includes(String(value)),
      render: (_, g) => renderStatusResumen(g.estados_req, REQ_COLOR, reqLabel),
    },
    {
      title: "Precio Estimado", key: "precio_estimado", width: 130, align: "right",
      excel: [
        // Mismo cálculo que la celda (precio de catálogo × cantidad), por item.
        { key: "monto", label: "Precio estimado (catálogo)", z: "#,##0.00", value: (r) => {
          const pc = Number(r.material?.precio ?? 0);
          return Number.isFinite(pc) && pc > 0 ? pc * Number(r.cantidad) : "";
        } },
        { key: "moneda", label: "Moneda estimado", value: (r) => Number(r.material?.precio ?? 0) > 0 ? (r.material?.moneda_codigo ?? "USD").toUpperCase() : "" },
      ],
      sorter: (a, b) =>
        (a.total_estimado_usd + a.total_estimado_sol) - (b.total_estimado_usd + b.total_estimado_sol),
      render: (_, g) => {
        const hasUsd = g.total_estimado_usd > 0;
        const hasSol = g.total_estimado_sol > 0;
        if (!hasUsd && !hasSol) return <Text type="secondary">—</Text>;
        return (
          <Flex vertical gap={2} align="end" style={{ lineHeight: 1.1 }}>
            {hasUsd && <Text style={{ fontSize: 11 }}>USD {fmtMonto(g.total_estimado_usd)}</Text>}
            {hasSol && <Text style={{ fontSize: 11 }}>SOL {fmtMonto(g.total_estimado_sol)}</Text>}
          </Flex>
        );
      },
    },
    {
      title: "OC", key: "oc", width: 140, align: "center",
      excel: [
        { key: "estado", label: "Estado OC", value: (r) => r.status_oc?.nombre ?? r.status_oc_codigo ?? "" },
        { key: "nro", label: "Nro OC", value: (r) => r.compra?.numero_po ?? "" },
        // Proveedor al que se emitió la OC (puede no ser el sugerido en el requerimiento).
        { key: "prov_oc", label: "Proveedor OC", value: (r) => r.compra?.proveedor?.nombre_comercial || r.compra?.proveedor?.razon_social || "" },
      ],
      filters: [
        { text: "Pendiente OC", value: "PEND_OC" },
        { text: "En proceso", value: "PROCESO" },
        { text: "Entregado", value: "ENTREGADO" },
        { text: "Completo", value: "COMPLETO" },
        { text: "Incompleto", value: "INCOMPLETO" },
        { text: "Anulado", value: "ANULADO" },
        { text: "Devolución", value: "DEVOLUCION" },
      ],
      onFilter: (value, g) => g.estados_oc.includes(String(value)),
      render: (_, g) => (
        <Flex vertical gap={2} align="center" style={{ lineHeight: 1 }}>
          {renderStatusResumen(g.estados_oc, OC_COLOR, ocLabel)}
          {g.numero_po && (
            <a onClick={() => router.push(`/compras`)} style={{ fontSize: 10 }} title="Ver compras">
              <Text code style={{ fontSize: 10 }}>{g.numero_po}</Text>
            </a>
          )}
        </Flex>
      ),
    },
    {
      title: (
        <Tooltip title="Fecha WO más lejada del grupo (último pedido emitido)">
          <span>F. Solicitud</span>
        </Tooltip>
      ),
      key: "fsol", width: 100, align: "center",
      // Fechas como Date real; dateOnlyLocal toma el día UTC (= lo que muestra la tabla).
      excel: { label: "F. Solicitud", value: (r) => dateOnlyLocal(r.fecha_solicitud) },
      ...filtroProyectado(gruposFiltrados, (g) => g.fecha_solicitud ? formatDateOnlyShort(g.fecha_solicitud) : null),
      sorter: (a, b) => (a.fecha_solicitud ? new Date(a.fecha_solicitud).getTime() : 0)
        - (b.fecha_solicitud ? new Date(b.fecha_solicitud).getTime() : 0),
      render: (_, g) => g.fecha_solicitud
        ? <Text style={{ fontSize: 11 }}>{formatDateOnlyShort(g.fecha_solicitud)}</Text>
        : <Text type="secondary">—</Text>,
    },
    {
      title: (
        <Tooltip title="Fecha en que se aprobó el requerimiento (la más reciente del grupo)">
          <span>F. Aprobación</span>
        </Tooltip>
      ),
      key: "faprob", width: 110, align: "center",
      excel: { label: "F. Aprobación", value: (r) => dateOnlyLocal(r.fecha_aprobacion) },
      ...filtroProyectado(gruposFiltrados, (g) => g.fecha_aprobacion ? formatDateOnlyShort(g.fecha_aprobacion) : null),
      sorter: (a, b) => (a.fecha_aprobacion ? new Date(a.fecha_aprobacion).getTime() : 0)
        - (b.fecha_aprobacion ? new Date(b.fecha_aprobacion).getTime() : 0),
      render: (_, g) => g.fecha_aprobacion
        ? <Text style={{ fontSize: 11 }}>{formatDateOnlyShort(g.fecha_aprobacion)}</Text>
        : <Text type="secondary">—</Text>,
    },
    {
      title: (
        <Tooltip title="Fecha requerida más cercana del grupo (la más urgente)">
          <span>F. Requerida</span>
        </Tooltip>
      ),
      key: "freq", width: 100, align: "center",
      excel: { label: "F. Requerida", value: (r) => dateOnlyLocal(r.fecha_requerida) },
      ...filtroProyectado(gruposFiltrados, (g) => g.fecha_requerida ? formatDateOnlyShort(g.fecha_requerida) : null),
      sorter: (a, b) => (a.fecha_requerida ? new Date(a.fecha_requerida).getTime() : 0)
        - (b.fecha_requerida ? new Date(b.fecha_requerida).getTime() : 0),
      render: (_, g) => g.fecha_requerida
        ? <Text style={{ fontSize: 11 }}>{formatDateOnlyShort(g.fecha_requerida)}</Text>
        : <Text type="secondary">—</Text>,
    },
    {
      title: "F. Entrega", key: "fent", width: 100, align: "center",
      excel: { label: "F. Entrega", value: (r) => dateOnlyLocal(r.fecha_entrega_esperada) },
      ...filtroProyectado(gruposFiltrados, (g) => g.fecha_entrega_esperada ? formatDateOnlyShort(g.fecha_entrega_esperada) : null),
      sorter: (a, b) => (a.fecha_entrega_esperada ? new Date(a.fecha_entrega_esperada).getTime() : 0)
        - (b.fecha_entrega_esperada ? new Date(b.fecha_entrega_esperada).getTime() : 0),
      render: (_, g) => g.fecha_entrega_esperada
        ? <Text style={{ fontSize: 11 }}>{formatDateOnlyShort(g.fecha_entrega_esperada)}</Text>
        : <Text type="secondary">—</Text>,
    },
    {
      title: "Acciones", key: "actions_grupo", width: 200, fixed: "right", align: "center",
      excel: false,
      render: (_, g) => {
        const borrador = g.items.filter((i) => i.status_requerimiento_codigo === "BORRADOR");
        const sinAprob = g.items.filter((i) => i.status_requerimiento_codigo === "SIN_APROBACION");
        const anulables = g.items.filter(
          (i) => i.status_requerimiento_codigo !== "ANULADO" &&
                 i.status_requerimiento_codigo !== "DESAPROBADO" &&
                 i.po_id == null,
        );
        const verDetalleHref = g.nro_req
          ? `/requerimientos/detalle?nro_req=${encodeURIComponent(g.nro_req)}`
          : `/requerimientos/detalle?ot_id=${g.ot_id}`;
        return (
          <Space size={2} wrap>
            <Tooltip title="Ver detalle completo del requerimiento (con dividir, asignar proveedor, generar OC)">
              <Button
                size="small"
                type="primary"
                icon={<EyeOutlined />}
                onClick={() => router.push(verDetalleHref)}
              />
            </Tooltip>
            {borrador.length > 0 && (
              <Tooltip title={`Enviar ${borrador.length} item(s) a aprobación`}>
                <Popconfirm
                  title={`Enviar ${borrador.length} item(s) a aprobación?`}
                  onConfirm={() => enviarItems(borrador)}
                  okText="Enviar" cancelText="Cancelar"
                >
                  <Button size="small" icon={<SendOutlined />}>{borrador.length}</Button>
                </Popconfirm>
              </Tooltip>
            )}
            {isAdmin && sinAprob.length > 0 && (
              <Tooltip title={`Aprobar ${sinAprob.length} item(s) del grupo`}>
                <Popconfirm
                  title={`Aprobar ${sinAprob.length} item(s)?`}
                  onConfirm={() => aprobarItems(sinAprob)}
                  okText="Aprobar" cancelText="Cancelar"
                >
                  <Button size="small" type="primary" icon={<CheckOutlined />}>{sinAprob.length}</Button>
                </Popconfirm>
              </Tooltip>
            )}
            {puedeAnular && anulables.length > 0 && (
              <Tooltip title={`Anular ${anulables.length} item(s) del grupo`}>
                <Popconfirm
                  title={`Anular ${anulables.length} item(s) del requerimiento ${g.nro_req}?`}
                  onConfirm={() => anularItems(anulables)}
                  okText="Anular" cancelText="Cancelar" okButtonProps={{ danger: true }}
                >
                  <Button size="small" danger icon={<StopOutlined />} />
                </Popconfirm>
              </Tooltip>
            )}
          </Space>
        );
      },
    },
  ];

  // Hacer las columnas redimensionables (drag horizontal en el borde derecho del header).
  const { columnas: groupColumnsResizable, components: tableComponents , TableDragWrapper } =
    useColumnasRedimensionables<GrupoReq>(groupColumns, "requerimientos-list-cols-widths-v1", { data: gruposFiltrados });

  // Columnas del nivel "item" (filas dentro de un grupo expandido)
  // Popover de detalle del item (en hover sobre Material / Descripción).
  const popoverItemContent = (r: RequerimientoRow) => (
    <div style={{ maxWidth: 360, fontSize: 12 }}>
      <div style={{ fontWeight: 600, color: brand.navy, marginBottom: 6 }}>
        {r.material?.descripcion || r.descripcion || "Sin descripción"}
      </div>
      <Row gutter={[8, 4]}>
        <Col span={12}><span style={{ color: "#888" }}>OT:</span> <b>{r.orden_trabajo?.ot ?? "-"}</b></Col>
        <Col span={12}><span style={{ color: "#888" }}>REQ/Item:</span> <b>{r.nro_req ?? "-"}/{r.item_req ?? "-"}</b></Col>
        <Col span={12}><span style={{ color: "#888" }}>Código:</span> <b>{r.material?.codigo ?? r.material_codigo ?? "-"}</b></Col>
        <Col span={12}><span style={{ color: "#888" }}>Tipo:</span> <b>{r.tipo_codigo}</b></Col>
        <Col span={12}>
          <span style={{ color: "#888" }}>Cant:</span>{" "}
          <b>{Number(r.cantidad).toLocaleString()} {r.unidad_medida ?? ""}</b>
        </Col>
        <Col span={12}>
          {/* Stock LIBRE: el físico menos lo reservado a otras OTs. Es lo
              único que este req puede tomar de almacén. */}
          <span style={{ color: "#888" }}>Stock libre:</span>{" "}
          <b style={{ color: stockLibreDe(r) > 0 ? "#52c41a" : "#ff4d4f" }}>
            {r.material?.stock_actual != null ? stockLibreDe(r) : "-"}
          </b>
          {(r._stock_reservado ?? 0) > 0 && (
            <span style={{ color: "#888", fontSize: 11 }}>
              {" "}(de {Number(r.material?.stock_actual ?? 0)}, {r._stock_reservado} reservados
              {(r._stock_reservado_ots ?? []).length ? ` a ${(r._stock_reservado_ots ?? []).join(", ")}` : ""})
            </span>
          )}
        </Col>
        <Col span={24}>
          {/* Dónde ir a buscarlo. Si hay stock y no se muestra ubicación, es
              que el material no la tiene cargada en el catálogo. */}
          <span style={{ color: "#888" }}>Ubicación en almacén:</span>{" "}
          {(() => {
            const u = ubicacionAlmacenDe(r);
            if (!u) {
              return stockLibreDe(r) > 0
                ? <Text type="secondary">sin ubicación registrada</Text>
                : <Text type="secondary">-</Text>;
            }
            return (
              <>
                <b style={{ color: brand.navy }}>{u.texto}</b>{" "}
                <Text type="secondary" style={{ fontSize: 11 }}>
                  {u.origen === "req" ? "(zona/celda de este req)" : "(almacén de stock)"}
                </Text>
              </>
            );
          })()}
        </Col>
        <Col span={12}>
          <span style={{ color: "#888" }}>P. Unit:</span>{" "}
          <b>{precioEfectivo(r) != null ? `${precioEfectivo(r)!.toFixed(2)} ${r.moneda ?? ""}` : "-"}</b>
        </Col>
        <Col span={12}>
          <span style={{ color: "#888" }}>Subtotal:</span>{" "}
          <b>
            {precioEfectivo(r) != null
              ? `${(precioEfectivo(r)! * cantidadEfectiva(r)).toFixed(2)} ${r.moneda ?? ""}`
              : "-"}
          </b>
        </Col>
        <Col span={24}>
          <span style={{ color: "#888" }}>Cliente:</span>{" "}
          {r.orden_trabajo?.cliente?.nombre_comercial ?? r.orden_trabajo?.cliente?.razon_social ?? "-"}
        </Col>
        <Col span={24}><span style={{ color: "#888" }}>Proveedor:</span> {r.proveedor?.razon_social ?? "-"}</Col>
        <Col span={24}>
          <span style={{ color: "#888" }}>F. Solicitud:</span>{" "}
          {r.fecha_solicitud ? formatDateOnly(r.fecha_solicitud) : "-"}
        </Col>
        <Col span={24}>
          <span style={{ color: "#888" }}>F. Requerida:</span>{" "}
          {r.fecha_requerida ? formatDateOnly(r.fecha_requerida) : "-"}
        </Col>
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
      <Divider style={{ margin: "8px 0" }} />
      <Space size={4} wrap>
        {r.status_requerimiento && (
          <Tag color={REQ_COLOR[r.status_requerimiento.codigo] ?? "default"}>
            REQ: {r.status_requerimiento.nombre}
          </Tag>
        )}
        {r.status_oc && (
          <Tag color={OC_COLOR[r.status_oc.codigo] ?? "default"}>
            OC: {r.status_oc.nombre}
          </Tag>
        )}
        {r.compra?.numero_po && <Tag color="blue">PO: {r.compra.numero_po}</Tag>}
      </Space>
    </div>
  );

  const itemColumns: ColumnsType<RequerimientoRow> = [
    {
      title: "Item", key: "item", width: 60, align: "center",
      render: (_, r) => (
        <Flex vertical gap={2} align="center" style={{ lineHeight: 1.1 }}>
          <Text strong style={{ fontSize: 11 }}>#{r.item_req}</Text>
          {r.es_adicional && <Tag color="gold" style={{ fontSize: 9, margin: 0 }}>ADIC</Tag>}
        </Flex>
      ),
    },
    {
      title: "Tipo", dataIndex: "tipo_codigo", width: 60, align: "center",
      render: (v: string) => <Tag color={TIPO_COLOR[v] ?? "default"} style={{ margin: 0 }}>{v}</Tag>,
    },
    {
      title: "Material / Descripción", key: "desc", ellipsis: true,
      render: (_, r) => (
        <Popover content={popoverItemContent(r)} placement="right" mouseEnterDelay={0.3} trigger="hover">
          <div style={{ lineHeight: 1.2, cursor: "help" }}>
            <div style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 4 }}>
              <InfoCircleOutlined style={{ color: brand.cyan, fontSize: 11 }} />
              {r.material_codigo && <Tag style={{ fontSize: 10, marginRight: 4 }}>{r.material_codigo}</Tag>}
              {r.descripcion}
            </div>
            {r.observaciones && (
              <div style={{ fontSize: 10, color: "#888", fontStyle: "italic", marginTop: 2 }}>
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
                          📎 {a.nombre_archivo.length > 18 ? `${a.nombre_archivo.slice(0, 15)}...` : a.nombre_archivo}
                        </R2FileLink>
                      </Tag>
                    </Tooltip>
                  ))}
                </Space>
              </div>
            )}
          </div>
        </Popover>
      ),
    },
    {
      title: "Qty", key: "qty", width: 90, align: "right",
      render: (_, r) => `${Number(r.cantidad).toLocaleString()} ${r.unidad_medida ?? ""}`,
    },
    {
      // Precio efectivo: el de la OC cuando el item ya fue comprado.
      title: "Precio", key: "precio", width: 100, align: "right",
      render: (_, r) => {
        const pe = precioEfectivo(r);
        if (pe == null) return <Text type="secondary">—</Text>;
        const orig = r.precio_unitario != null ? Number(r.precio_unitario) : null;
        const difiere = r.oc_precio_unitario != null && orig != null && Math.abs(pe - orig) > 0.0001;
        const txt = `${pe.toFixed(2)} ${r.moneda ?? ""}`;
        return difiere
          ? <Tooltip title={`Precio de la OC. Al pedirlo figuraba ${orig.toFixed(2)}.`}>{txt}</Tooltip>
          : txt;
      },
    },
    {
      title: "Proveedor", key: "prov", width: 140, ellipsis: true,
      render: (_, r) => r.proveedor?.razon_social ?? <Text type="secondary">—</Text>,
    },
    {
      title: "REQ", key: "req", width: 110, align: "center",
      render: (_, r) => {
        if (!r.status_requerimiento) return "—";
        const tag = (
          <Tag color={REQ_COLOR[r.status_requerimiento.codigo] ?? "default"} style={{ margin: 0, fontSize: 10 }}>
            {r.status_requerimiento.nombre}
          </Tag>
        );
        // Para APROBADO: tooltip con quién aprobó, fecha y comentario.
        if (
          r.status_requerimiento.codigo === "APROBADO"
          && (r.usuario_aprueba || r.fecha_aprobacion || r.comentario_aprobacion)
        ) {
          return (
            <Tooltip
              title={
                <div style={{ fontSize: 12, lineHeight: 1.4, maxWidth: 280 }}>
                  <div><b>Aprobado por:</b> {r.usuario_aprueba ?? "—"}</div>
                  {r.fecha_aprobacion && (
                    <div><b>Fecha:</b> {formatDateOnly(r.fecha_aprobacion)}</div>
                  )}
                  {r.comentario_aprobacion && (
                    <div style={{ marginTop: 4, paddingTop: 4, borderTop: "1px solid rgba(255,255,255,0.2)" }}>
                      <b>Comentario:</b> {r.comentario_aprobacion}
                    </div>
                  )}
                </div>
              }
            >
              {tag}
            </Tooltip>
          );
        }
        return tag;
      },
    },
    {
      title: "Comentario aprob.",
      key: "comentario_aprobacion",
      width: 180,
      ellipsis: true,
      render: (_, r) => {
        const c = r.comentario_aprobacion;
        if (!c) return <Text type="secondary" style={{ fontSize: 11 }}>—</Text>;
        return (
          <Tooltip title={<div style={{ maxWidth: 320, whiteSpace: "pre-wrap" }}>{c}</div>}>
            <span style={{ fontSize: 11, fontStyle: "italic", color: brand.textSecondary }}>{c}</span>
          </Tooltip>
        );
      },
    },
    {
      title: "OC", key: "oc", width: 130, align: "center",
      render: (_, r) => (
        <Flex vertical gap={2} align="center" style={{ lineHeight: 1 }}>
          {r.status_oc ? (
            <Tag color={OC_COLOR[r.status_oc.codigo] ?? "default"} style={{ margin: 0, fontSize: 10 }}>
              {r.status_oc.nombre}
            </Tag>
          ) : <Text type="secondary">—</Text>}
          {r.compra?.numero_po && (
            <a onClick={() => router.push(`/compras`)} style={{ fontSize: 10 }} title="Ver compras">
              <Text code style={{ fontSize: 10 }}>{r.compra.numero_po}</Text>
            </a>
          )}
        </Flex>
      ),
    },
    {
      title: "Ubicación", key: "ubic_almacen", width: 110, align: "center",
      render: (_, r) => {
        // Item ENTREGADO: ya salió del almacén — la ubicación deja de aplicar
        // (pedido 2026-08-20).
        const entregado = (r.status_oc?.codigo ?? r.status_oc_codigo) === "ENTREGADO";
        if (entregado) {
          return (
            <Tooltip title="Entregado — ya no está en almacén">
              <Text type="secondary">—</Text>
            </Tooltip>
          );
        }
        // Sin zona/celda propia (típico de un req todavía sin OC), cae a la
        // ubicación del material en el almacén de stock: es la que sirve para
        // ir a buscarlo cuando hay stock disponible. Se distingue por color.
        const u = ubicacionAlmacenDe(r);
        if (!u) return <Text type="secondary">—</Text>;
        return (
          <Tooltip title={u.detalle}>
            <Tag color={u.origen === "req" ? "geekblue" : "cyan"} style={{ margin: 0, fontSize: 10 }}>
              {u.texto}
            </Tag>
          </Tooltip>
        );
      },
    },
    {
      title: "F. Aprobación", key: "faprob", width: 110,
      render: (_, r) => r.fecha_aprobacion
        ? <Text style={{ fontSize: 11 }}>{formatDateOnlyShort(r.fecha_aprobacion)}</Text>
        : <Text type="secondary">—</Text>,
    },
    {
      title: "F. Requerida", key: "freq", width: 100,
      render: (_, r) => r.fecha_requerida
        ? <Text style={{ fontSize: 11 }}>{formatDateOnlyShort(r.fecha_requerida)}</Text>
        : <Text type="secondary">—</Text>,
    },
    {
      title: "F. Entrega", key: "fent", width: 100,
      render: (_, r) => r.fecha_entrega_esperada
        ? <Text style={{ fontSize: 11 }}>{formatDateOnlyShort(r.fecha_entrega_esperada)}</Text>
        : <Text type="secondary">—</Text>,
    },
    {
      title: "", key: "actions", width: 150, fixed: "right",
      render: (_, r) => {
        const sr = r.status_requerimiento_codigo;
        const tieneOC = r.po_id != null;
        const canEdit = isAdmin && sr !== "ANULADO" && sr !== "DESAPROBADO" && !tieneOC;
        const canApprove = isAdmin && sr === "SIN_APROBACION";
        const canAnular = puedeAnular && !tieneOC && sr !== "ANULADO";
        return (
          <Space size={0}>
            {canApprove && (
              <Tooltip title="Aprobar">
                <Popconfirm title={`Aprobar item ${r.item_req}?`} onConfirm={() => aprobar(r)} okText="Aprobar" cancelText="Cancelar">
                  <Button type="text" size="small" icon={<CheckOutlined style={{ color: brand.success }} />} />
                </Popconfirm>
              </Tooltip>
            )}
            {canApprove && (
              <Tooltip title="Desaprobar">
                <Button type="text" size="small" icon={<CloseOutlined style={{ color: brand.error }} />} onClick={() => desaprobar(r)} />
              </Tooltip>
            )}
            {canEdit && (
              <Tooltip title="Editar">
                <Button type="text" size="small" icon={<EditOutlined />} onClick={() => abrirEditar(r)} />
              </Tooltip>
            )}
            {canAnular && (
              <Tooltip title="Anular">
                <Button type="text" size="small" icon={<StopOutlined />} onClick={() => anular(r)} />
              </Tooltip>
            )}
          </Space>
        );
      },
    },
  ];

  // Ítems libres de OC: se agregan al Excel (no a la tabla) para que el total
  // cuadre con la pestaña Costos de la OT, que sí los cuenta. Se traen los de
  // las OCs que aparecen en las filas exportadas; van al final, marcados
  // "Libre de OC" y solo con Costo OC.
  const completarFilasExcel = useCallback(async (filas: RequerimientoRow[]) => {
    const poIds = [...new Set(filas.map((r) => r.po_id).filter((x): x is number => x != null))];
    if (poIds.length === 0) return filas;
    const libres: RequerimientoRow[] = [];
    for (let i = 0; i < poIds.length; i += 300) {
      const lote = poIds.slice(i, i + 300).join(",");
      const res = await fetch(`/api/requerimientos?limit=10000&slim=1&libres_de_po=${lote}`);
      if (!res.ok) throw new Error("libres");
      const j = await res.json();
      libres.push(...((j.data ?? []) as RequerimientoRow[]));
    }
    // Solo los imputados a una OT que ya está en el Excel: una OC compartida
    // puede tener ítems libres de otra OT (que no se está exportando).
    const otDe = (r: RequerimientoRow) => r.ot_id != null ? `E${r.ot_id}` : `I${r.orden_trabajo_interna?.id ?? ""}`;
    const otsExportadas = new Set(filas.map(otDe));
    const vivos = libres.filter((r) => r.status_requerimiento_codigo !== "ANULADO"
      && r.status_requerimiento_codigo !== "DESAPROBADO"
      && otsExportadas.has(otDe(r)));
    if (vivos.length > 0) messageApi.info(`Se agregaron ${vivos.length} ítem(s) libre(s) de OC al Excel (marcados "Libre de OC").`);
    return [...filas, ...vivos.map((r) => ({ ...r, solo_para_oc: true }))];
  }, [messageApi]);

  // Detalle de cada item (la tabla lo muestra al entrar al requerimiento).
  // Cantidad, precio y moneda son los de la OC si los modificó: coherentes con
  // la pestaña Costos de la OT. Se agregan al final del Excel.
  const excelDetalleItem: ExportColumn<RequerimientoRow>[] = [
    { key: "det.item", label: "Item", value: (r) => r.item_req ?? "" },
    { key: "det.tipo", label: "Tipo", value: (r) => r.tipo_codigo },
    { key: "det.codigo", label: "Código", value: (r) => r.material?.codigo ?? r.material_codigo ?? "" },
    { key: "det.material", label: "Material", value: (r) => r.material?.descripcion ?? r.descripcion ?? "" },
    { key: "det.cant", label: "Cantidad", value: (r) => cantidadEfectiva(r) },
    { key: "det.um", label: "UM", value: (r) => r.unidad_medida ?? r.material?.unidad_medida_codigo ?? "" },
    { key: "det.punit", label: "P. Unit", value: (r) => precioEfectivo(r) ?? "", z: "#,##0.00" },
    { key: "det.moneda", label: "Moneda", value: (r) => monedaEfectiva(r) },
    // Montos separados por moneda: cada columna se puede sumar directo (antes
    // "Subtotal" mezclaba USD y SOL y la suma no significaba nada).
    //   Costo pedido = lo del requerimiento (cantidad × precio pedidos, su moneda).
    //   Costo OC     = lo de la OC (cantidad/precio/moneda de la OC); vacío sin OC.
    { key: "det.costo_req_usd", label: "Costo pedido USD", z: "#,##0.00", value: (r) => costoPedido(r, "USD") },
    { key: "det.costo_req_sol", label: "Costo pedido SOL", z: "#,##0.00", value: (r) => costoPedido(r, "SOL") },
    { key: "det.costo_oc_usd", label: "Costo OC USD", z: "#,##0.00", value: (r) => costoOC(r, "USD") },
    { key: "det.costo_oc_sol", label: "Costo OC SOL", z: "#,##0.00", value: (r) => costoOC(r, "SOL") },
    { key: "det.cant_req", label: "Cantidad pedida (req)", value: (r) => Number(r.cantidad), defaultSelected: false },
    { key: "det.punit_req", label: "P. Unit pedido (req)", value: (r) => r.precio_unitario != null ? Number(r.precio_unitario) : "", z: "#,##0.00", defaultSelected: false },
    { key: "det.moneda_req", label: "Moneda pedido (req)", value: (r) => r.moneda ?? "", defaultSelected: false },
    { key: "det.ubic", label: "Ubicación almacén", value: (r) => ubicacionAlmacenDe(r)?.texto ?? "", defaultSelected: false },
    { key: "det.coment", label: "Comentario aprob.", value: (r) => r.comentario_aprobacion ?? "" },
  ];

  return (
    <div>
      {contextHolder}
      {modalCtx}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, flexWrap: "wrap", gap: 12 }}>
        <Title level={3} style={{ margin: 0 }}>
          <InboxOutlined style={{ marginRight: 8 }} />
          Requerimientos
        </Title>
        <Space wrap>
          {/* La tabla baja todo el dataset (limit 10000) y filtra client-side,
              así que `itemsVisibles` ya respeta búsqueda, rangos y filtros de
              columna; el export aplana los items de los grupos visibles. */}
          <ExportarExcelButton<RequerimientoRow>
            // sin_borradores: la descarga completa (sin "filtros actuales") trae
            // lo mismo que la tabla — los borradores aún no se enviaron.
            endpoint="/api/requerimientos?sin_borradores=1"
            filename="Requerimientos"
            sheetName="Requerimientos"
            // En "Por ítem" se exporta lo que se ve en ESA vista (la reporta
            // el embebido); en "Por requerimiento", los ítems de los grupos visibles.
            currentRows={vistaModo === "items" ? filasVistaItems : itemsVisibles}
            completarFilas={completarFilasExcel}
            // v3: el Excel sale de las columnas de la tabla (misma lista, orden
            // y ocultas) + el detalle de cada item al final.
            // v4: Subtotal se reemplazó por Costo pedido / Costo OC en USD y SOL
            // (con la selección guardada de v3 las columnas nuevas no salían).
            // v5: se agregó "Proveedor OC".
            storageKey="excel-export-Requerimientos-v5"
            tablaLayout={{ ocultas }}
            columns={columnasParaExcel<RequerimientoRow>(
              groupColumnsResizable as unknown as ColumnsType<RequerimientoRow>,
              excelDetalleItem,
            )}
          />
          <ColumnasToggleButton<GrupoReq>
            columns={groupColumns}
            ocultas={ocultas}
            setOcultas={setOcultas}
            obligatorias={["__num", "ot", "actions_grupo"]}
          />
        </Space>
      </div>

      {/* Selector de vista por estado del requerimiento */}
      <Card size="small" style={{ marginBottom: 12 }} styles={{ body: { padding: 12 } }}>
        <Segmented
          block
          value={filterStatusReq ?? "__all"}
          onChange={(v) => {
            setFilterStatusReq(v === "__all" ? undefined : (v as string));
            setPage(1);
          }}
          options={[
            { value: "__all", label: "Todos" },
            { value: "SIN_APROBACION", label: "Sin aprobación" },
            { value: "APROBADO", label: "Aprobados" },
            { value: "OBSERVADO", label: "Observados" },
            { value: "DESAPROBADO", label: "Desaprobados" },
            { value: "ANULADO", label: "Anulados" },
          ]}
        />
      </Card>

      {/* Filtros — solo en vista "Por requerimiento". En "Por ítem" se usa
          el set de filtros del embebido (evita duplicar el panel). */}
      {vistaModo !== "items" && (
      <Card size="small" style={{ marginBottom: 12 }} styles={{ body: { padding: 12 } }}>
        <Row gutter={[8, 8]}>
          <Col xs={24} md={6}>
            <Input
              placeholder="Buscar (descripción, OT, nro req, OC, material)…"
              prefix={<SearchOutlined />}
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              allowClear
            />
          </Col>
          <Col xs={12} md={4}>
            <Input
              placeholder="OT"
              value={filterOt}
              onChange={(e) => { setFilterOt(e.target.value); setPage(1); }}
              allowClear
            />
          </Col>
          <Col xs={12} md={3}>
            <Select showSearch optionFilterProp="label"
              placeholder="Estado OC"
              value={filterStatusOc}
              onChange={(v) => { setFilterStatusOc(v); setPage(1); }}
              options={statusOcOpts}
              allowClear style={{ width: "100%" }}
            />
          </Col>
          <Col xs={12} md={3}>
            <Select showSearch optionFilterProp="label"
              placeholder="Tipo"
              value={filterTipo}
              onChange={(v) => { setFilterTipo(v); setPage(1); }}
              options={[
                { value: "MAC", label: "MAC" },
                { value: "CAD", label: "CAD" },
                { value: "SER", label: "SER" },
              ]}
              allowClear style={{ width: "100%" }}
            />
          </Col>
          <Col xs={24} md={6}>
            <Select
              placeholder="Proveedor"
              value={filterProveedor}
              onChange={(v) => { setFilterProveedor(v); setPage(1); }}
              options={proveedoresOpts}
              allowClear showSearch
              optionFilterProp="label"
              style={{ width: "100%" }}
            />
          </Col>
          <Col xs={24} md={6}>
            <Space>
              <Tooltip title="Muestra solo los requerimientos aprobados que aún no tienen orden de compra emitida — listos para generar OC.">
                <Switch
                  checked={soloAprobadosSinOC}
                  onChange={(v) => { setSoloAprobadosSinOC(v); setPage(1); }}
                  checkedChildren="Listos para OC"
                  unCheckedChildren="Listos para OC"
                />
              </Tooltip>
              <Button icon={<ReloadOutlined />} onClick={clearFilters}>Limpiar</Button>
            </Space>
          </Col>
        </Row>
      </Card>
      )}

      {/* Qué se está viendo: conteo real + filtros activos (algunos se
          recuerdan entre sesiones y pasaban desapercibidos). */}
      {vistaModo !== "items" && (filtrosActivos.length > 0 || hayFiltroColumna) && (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          title={
            <span>
              Mostrando <b>{visiblesCount.rqs}</b> requerimiento(s) · <b>{visiblesCount.items}</b> ítem(s)
              {" "}(el Excel baja estas filas)
            </span>
          }
          description={
            <Space size={[4, 4]} wrap>
              <Text type="secondary" style={{ fontSize: 12 }}>Filtros activos:</Text>
              {filtrosActivos.map((f) => <Tag key={f} style={{ margin: 0 }}>{f}</Tag>)}
              {hayFiltroColumna && (
                <Tooltip title="Hay filtros puestos desde el embudo de alguna columna. Se quitan desde esa misma columna.">
                  <Tag color="warning" style={{ margin: 0 }}>Filtros de columna</Tag>
                </Tooltip>
              )}
              {filtrosActivos.length > 0 && (
                <Button size="small" type="link" onClick={clearFilters}>Limpiar filtros</Button>
              )}
            </Space>
          }
        />
      )}

      {/* Bulk toolbar */}
      {selectedKeys.length > 0 && (
        <Card
          size="small"
          styles={{ body: { padding: 10 } }}
          style={{ marginBottom: 12, borderColor: brand.cyan, background: "#E6FFFB" }}
        >
          <Row align="middle" gutter={12}>
            <Col flex="auto">
              <Space>
                <Tag color={brand.cyan} style={{ fontWeight: 600 }}>{selectedKeys.length} seleccionado(s)</Tag>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  Aprobables: {elegiblesAprobar.length}
                </Text>
              </Space>
            </Col>
            <Col>
              <Space>
                {isAdmin && elegiblesAprobar.length > 0 && (
                  <Popconfirm
                    title={`Aprobar ${elegiblesAprobar.length} requerimiento(s)`}
                    onConfirm={aprobarBulk}
                    okText="Aprobar" cancelText="Cancelar"
                  >
                    <Button type="primary" icon={<CheckOutlined />}>
                      Aprobar ({elegiblesAprobar.length})
                    </Button>
                  </Popconfirm>
                )}
                <Button onClick={() => setSelectedKeys([])}>Cancelar</Button>
              </Space>
            </Col>
          </Row>
        </Card>
      )}

      {!isAdmin && (
        <Alert
          type="info" showIcon style={{ marginBottom: 12 }}
          title="Modo lectura para aprobar"
          description={puedeAnular
            ? "Solo administradores pueden aprobar/desaprobar requerimientos. Logística puede anular los que no tienen OC."
            : "Solo administradores pueden aprobar/desaprobar/anular requerimientos. Vos podés ver y filtrar."}
        />
      )}

      {/* Semana + rangos de fechas — también solo en vista "Por requerimiento" */}
      {vistaModo !== "items" && (
        <>
          <Row gutter={[12, 8]} style={{ marginBottom: 8 }} align="middle">
            <Col xs={24} md={14}>
              <Space size={6} wrap>
                <Text type="secondary" style={{ fontSize: 12 }}>Semana:</Text>
                <DatePicker
                  picker="week"
                  value={semanaSel}
                  onChange={onSemanaChange}
                  placeholder="Elegí una semana"
                  format={(v) => `Semana ${v.isoWeek()}, ${v.isoWeekYear()}`}
                  style={{ minWidth: 180 }}
                  allowClear
                />
                <Segmented
                  size="small"
                  value={semanaCampo}
                  onChange={(v) => onSemanaCampoChange(v as "solicitud" | "requerida")}
                  options={[
                    { value: "solicitud", label: "Solicitud" },
                    { value: "requerida", label: "Requerida" },
                  ]}
                />
                {semanaSel && (
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    {semanaSel.startOf("isoWeek").format("DD/MM")} – {semanaSel.endOf("isoWeek").format("DD/MM/YY")}
                  </Text>
                )}
              </Space>
            </Col>
            <Col xs={24} md={10}>
              <Text type="secondary" style={{ fontSize: 11 }}>
                La semana filtra por <b>Fecha {semanaCampo}</b> (rango lun–dom).
              </Text>
            </Col>
          </Row>
          <Row gutter={[12, 8]} style={{ marginBottom: 12 }}>
            <Col xs={24} md={12}>
              <RangoFechasFiltro label="Fecha solicitud" value={rangoSol} onChange={(r) => { setRangoSol(r); setSemanaSel(null); }} />
            </Col>
            <Col xs={24} md={12}>
              <RangoFechasFiltro label="Fecha requerida" value={rangoReq} onChange={setRangoReq} />
            </Col>
          </Row>
        </>
      )}

      {/* Toggle vista: agrupada por requerimiento vs plana por ítem. */}
      <div style={{ marginBottom: 8, display: "flex", justifyContent: "flex-end" }}>
        <Segmented
          size="small"
          value={vistaModo}
          onChange={(v) => setVistaModo(v as "grupos" | "items")}
          options={[
            { value: "grupos", label: "Por requerimiento" },
            { value: "items", label: "Por ítem" },
          ]}
        />
      </div>

      {vistaModo === "items" ? (
        // En modo "Por ítem" embedeamos la vista completa de detalle (la
        // misma que vive en /requerimientos/detalle) sin navegar de página.
        // Trae todas las acciones por ítem: consumir almacén, caja chica,
        // vincular material, dividir, generar OC, etc.
        // Pasamos el estado seleccionado en el Segmented superior como
        // override para que los tabs (Todos/Aprobados/...) filtren también
        // en el modo Por ítem (antes el embebido corría su propio Select
        // y los tabs no hacían nada).
        <RequerimientosDetalleEmbebido estadoOverride={filterStatusReq} onFilasVisibles={onFilasVistaItems} />
      ) : rows.length === 0 && !loading ? (
        <Empty description="No hay requerimientos con esos filtros." />
      ) : (
        <TableDragWrapper>
          <Table<GrupoReq>
            rowKey="key"
            columns={visibleColumns(groupColumnsResizable, ocultas)}
            components={tableComponents}
            dataSource={gruposFiltrados}
            loading={loading}
            size="small"
            pagination={paginacionEstandar({
              current: page,
              pageSize,
              // Total = requerimientos VISIBLES (las filas de la tabla son
              // grupos). Antes se pasaba el total de ítems del servidor: el
              // contador no coincidía con lo visible ni con el Excel y el
              // paginador ofrecía páginas vacías.
              total: visiblesCount.rqs,
              onChange: (p, s) => { setPage(p); setPageSize(s); },
              label: `requerimiento(s) · ${visiblesCount.items} ítem(s)`,
              placement: ["topEnd", "bottomEnd"],
            })}
            scroll={{ x: 1650 }}
            sticky={{ offsetHeader: 56, offsetScroll: 0 }}
            onChange={(_p, _f, _s, extra) => setVistaActual(extra.currentDataSource)}
          />
        </TableDragWrapper>
      )}

      {/* Modal Editar (admin) */}
      <Modal
        title={`Editar ${editingRow?.nro_req ?? ""}`}
        open={editOpen}
        onCancel={() => setEditOpen(false)}
        onOk={onSaveEdit}
        confirmLoading={editSaving}
        okText="Guardar" cancelText="Cancelar"
        width={modalWidth(screens, 620)}
        destroyOnHidden
      >
        <Form form={editForm} layout="vertical">
          {editingRow?.tipo_codigo === "MAC" && (
            <Form.Item name="material_codigo" label="Material">
              <Select
                showSearch optionFilterProp="label" allowClear
                options={materiales.map((m) => ({
                  value: m.codigo,
                  label: `${m.codigo} — ${m.descripcion}${m.fabricante_codigo ? ` [${m.fabricante_codigo}]` : ""}`,
                }))}
              />
            </Form.Item>
          )}
          <Form.Item name="descripcion" label="Descripción" rules={[{ required: true, max: 500 }]}>
            <Input.TextArea rows={2} maxLength={500} />
          </Form.Item>
          <Row gutter={12}>
            <Col xs={24} sm={8}>
              <Form.Item name="cantidad" label="Cantidad" rules={[{ required: true }]}>
                <InputNumber min={0.01} step={1} style={{ width: "100%" }} />
              </Form.Item>
            </Col>
            <Col xs={12} sm={8}>
              <Form.Item name="unidad_medida" label="Unidad">
                <Input placeholder="UNIDAD" />
              </Form.Item>
            </Col>
            <Col xs={12} sm={8}>
              <Form.Item name="fabricante_codigo" label="Fabricante">
                <FabricanteSelect />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="fecha_requerida" label="Fecha requerida">
                <DatePicker style={{ width: "100%" }} format="DD/MM/YYYY" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="observaciones" label="Observaciones">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
