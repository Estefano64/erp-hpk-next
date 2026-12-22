"use client";

import { Suspense, useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Typography,
  Table,
  Button,
  Input,
  Select,
  Tag,
  Row,
  Col,
  Card,
  Space,
  Modal,
  Form,
  DatePicker,
  App,
  Statistic,
  Tooltip,
  Popconfirm,
  Alert,
  Spin,
  Empty,
  Segmented,
} from "antd";
import {
  ArrowLeftOutlined,
  SearchOutlined,
  ReloadOutlined,
  FileDoneOutlined,
  TagOutlined,
  ShoppingCartOutlined,
  FilterOutlined,
  DollarOutlined,
  ScissorOutlined,
  PlusOutlined,
  MinusOutlined,
  InfoCircleOutlined,
  SettingOutlined,
  InboxOutlined,
  LinkOutlined,
  CopyOutlined,
  DeleteOutlined,
  SendOutlined,
  CheckOutlined,
  CloseOutlined,
  StopOutlined,
  FileAddOutlined,
  RollbackOutlined,
  ClockCircleOutlined,
} from "@ant-design/icons";
import type { ColumnsType, TableRowSelection } from "antd/es/table/interface";
import {
  numeracionColumn,
  useColumnasRedimensionables,
  useRangoFechas,
  RangoFechasFiltro,
  dentroDeRango,
  paginacionEstandar,
  usePersistedState,
} from "@/lib/tables";
import { Popover, InputNumber, Divider, Checkbox, Switch, Upload, Collapse } from "antd";
import {
  UploadOutlined,
  PaperClipOutlined,
} from "@ant-design/icons";
import { brand } from "@/lib/theme";
import { esServicioCromado, sugerenciaOCCromado } from "@/lib/medidas-cromado";
import { puedeEscribirApi } from "@/lib/acceso-rutas";
import { uploadToR2 } from "@/lib/r2-client";
import { useResponsive, modalWidth } from "@/lib/responsive";
import dayjs, { Dayjs } from "dayjs";

import { dateOnlyLocal, formatDateOnly } from "@/lib/dates";
import { mensajeErrorApi } from "@/lib/api-error";
import { formatOtCodigo, formatOtInternaCodigo } from "@/lib/ot-formato";
import { R2FileLink } from "@/components/R2FileLink";
import {
  ServicioEstadoCell, ServicioLlegadaModal, ServicioSalidaModal, ServicioSeguimientoDrawer, useServicioSeguimiento, type ServicioSer,
} from "@/components/modules/servicios/ServicioSeguimiento";
import { puedeLlegadaDirecta } from "@/lib/servicios-externos";
const { Title, Text } = Typography;
const { TextArea } = Input;

// Shape devuelto por /api/requerimientos (HEAD: anidado)
interface RequerimientoApi {
  id: number;
  // ot_id puede ser null para items pertenecientes a una OT INTERNA
  // (la fuente del id en ese caso es orden_trabajo_interna_id).
  ot_id: number | null;
  orden_trabajo_interna_id?: number | null;
  material_id: number | null;
  material_codigo: string | null;
  nro_req: string | null;
  item_req: number | null;
  tipo_codigo: string | null;
  cantidad: string | number;
  descripcion: string | null;
  fabricante_codigo: string | null;
  unidad_medida: string | null;
  fecha_solicitud: string | null;
  fecha_requerida: string | null;
  precio_unitario: string | number | null;
  // Valores REALES de la OC (el editor de OC no pisa el requerimiento). Si el
  // item ya está en una OC, este es el precio que se pagó.
  oc_precio_unitario?: string | number | null;
  oc_cantidad?: string | number | null;
  moneda: string | null;
  po_id: number | null;
  nro_oc: string | null;
  observaciones?: string | null;
  // Quién hizo el requerimiento (nombre del usuario al registrarlo).
  usuario_solicita?: string | null;
  // Aprobación del REQ (no de la OC). Quien lo aprobó + su comentario opcional.
  usuario_aprueba?: string | null;
  comentario_aprobacion?: string | null;
  fecha_aprobacion?: string | null;
  status_requerimiento_codigo: string | null;
  status_cotizacion_codigo: string | null;
  status_oc_codigo: string | null;
  orden_trabajo: {
    id: number;
    // En BD, OrdenTrabajo.ot es Int? (no string). Lo declaramos union por defensa.
    ot: number | string | null;
    // Necesario para formatOtCodigo (V/S/REP prefix).
    tipo_codigo: string | null;
    descripcion: string | null;
    cod_rep_flota: string | null;
    cliente: { codigo: string; razon_social: string; nombre_comercial: string | null } | null;
  } | null;
  // Para items pertenecientes a una OT INTERNA, viene en este campo.
  // OrdenTrabajoInterna.ot es INTEGER (NNNNYY) tras migración — el display
  // (OIXXXXYY) lo construye formatOtInternaCodigo en la UI.
  orden_trabajo_interna?: { id: number; ot: number | string | null; descripcion: string | null } | null;
  material: { codigo: string; descripcion: string; unidad_medida_codigo: string | null; stock_actual?: string | number | null; np?: string | null; precio?: string | number | null; moneda_codigo?: string | null; ubicacion?: string | null } | null;
  // Zona/posición física asignada al ítem al recepcionar la OC (si existe)
  almacen_zona?: { codigo: string; nombre: string } | null;
  almacen_posicion?: { codigo: string } | null;
  proveedor: { id: number; razon_social: string } | null;
  compra: {
    id: number;
    numero_po: string;
    // Datos de la aceptación de la OC (quien la aceptó + comentario opcional).
    // Se muestran en una columna en el detalle para distinguirlos del comentario
    // de aprobación del REQ (que es de OTRepuesto.comentario_aprobacion).
    usuario_aprueba?: string | null;
    comentario_aprobacion?: string | null;
  } | null;
  status_requerimiento: { codigo: string; nombre: string } | null;
  status_cotizacion: { codigo: string; nombre: string } | null;
  status_oc: { codigo: string; nombre: string } | null;
  adjuntos?: { id: number; nombre_archivo: string; r2_key: string; tamano: number }[];
  // Match probable con material del catálogo: aparece solo cuando material_id
  // es null y el backend detecta un NP embebido en la descripción/texto que
  // coincide con Material.np o Material.codigo. Ver `route.ts` del endpoint.
  _matches_probables?: {
    material_id: number;
    codigo: string;
    descripcion: string;
    np: string | null;
    stock_actual: string | number | null;
    unidad_medida_codigo: string | null;
    precio: string | number | null;
    moneda_codigo: string | null;
    // Reservado del match (mismo criterio que `_stock_reservado` de la fila).
    _stock_reservado?: number;
    _stock_reservado_ots?: string[];
  }[];
  // Unidades del material que están en almacén pero YA asignadas a una OT
  // (recibidas de una OC y pendientes de despacho al técnico). El stock
  // realmente disponible para otra OT es stock_actual − _stock_reservado.
  _stock_reservado?: number;
  _stock_reservado_ots?: string[];
}

// View-model plano para la tabla
interface Requerimiento {
  id: number;
  // ot_id puede ser null si el item pertenece a una OT INTERNA.
  ot_id: number | null;
  // Si el item pertenece a una OT INTERNA, este es su id. Mutuamente
  // exclusivo con ot_id (uno u otro, nunca ambos). Se usa para el filtro
  // ext/int en la cabecera del detalle.
  orden_trabajo_interna_id: number | null;
  numero_ot: string | null;
  // Descripción de la OT (no del material) — proviene de OrdenTrabajo.descripcion.
  descripcion_ot: string | null;
  // Flota de la OT — proviene de OrdenTrabajo.cod_rep_flota.
  flota: string | null;
  material_id: number | null;
  material_codigo: string | null;
  material_nombre: string | null;
  // Número de parte del material (de Material.np). Se muestra al lado de Cant.
  np: string | null;
  nro_req: string | null;
  item_req: number | null;
  tipo_codigo: string | null;
  // Tipo de la OT (BIE/SER/REP). Solo aplica a OT externa — para las internas
  // queda null y el filtro las matchea con la rama INT (orden_trabajo_interna_id).
  ot_tipo_codigo: string | null;
  cantidad: number;
  descripcion: string | null;
  fabricante_codigo: string | null;
  unidad_medida: string | null;
  fecha_solicitud: string | null;
  fecha_requerida: string | null;
  usuario_solicita: string | null;
  status_req: string | null;       // HEAD codes: SIN_APROBACION/APROBADO/DESAPROBADO/ANULADO
  status_req_label: string | null;
  status_cot: string | null;       // HEAD codes: PEND_COT/PEND_APROB/APROBADO/COMPLETO/ANULADO
  status_cot_label: string | null;
  status_oc: string | null;        // HEAD codes: PEND_OC/PROCESO/ENTREGADO/COMPLETO/INCOMPLETO/ANULADO/DEVOLUCION
  status_oc_label: string | null;
  nro_oc: string | null;
  numero_po: string | null;
  po_id: number | null;
  // Aprobación del REQ: usuario que aprobó + comentario opcional. La mayoría
  // de los comentarios reales viven acá ("CAT", "ALT.", recomendaciones, etc.).
  req_usuario_aprueba: string | null;
  req_comentario_aprobacion: string | null;
  // Fecha de aprobación del REQ — base de la columna "Días s/OC".
  fecha_aprobacion: string | null;
  // Aceptación de la OC: usuario que aceptó + comentario opcional. Es distinto
  // del comentario del REQ — son dos pasos diferentes del flujo.
  oc_usuario_aprueba: string | null;
  oc_comentario_aprobacion: string | null;
  proveedor_nombre: string | null;
  // Proveedor del req (en un SER, el de la cotización aceptada del
  // seguimiento): prellena el proveedor al crear la OC.
  proveedor_id: number | null;
  // Precio con el que se PIDIÓ el item. Es el que se edita al crear la OC.
  precio_unitario: number | null;
  // Precio con el que se COMPRÓ (override de la OC), null si aún no hay OC.
  precio_oc: number | null;
  // El que se muestra: el de la OC si existe, sino el del requerimiento.
  precio_efectivo: number | null;
  // Cantidad efectiva de la OC (override si existe).
  cantidad_efectiva: number;
  // Precio unitario estimado (catálogo del material). Distinto del precio_unitario,
  // que es el precio efectivo del proveedor cuando ya hay cotización u OC.
  precio_estimado: number | null;
  // Moneda del precio estimado (catálogo). Puede diferir de `moneda`.
  moneda_estimada: string | null;
  moneda: string | null;
  cliente_nombre: string | null;
  observaciones?: string | null;
  stock_actual?: number;
  // Del stock físico, cuánto ya tiene dueño (OT que lo espera en almacén) y
  // qué OTs son. `stock_libre` = stock_actual − stock_reservado: es lo único
  // que se puede tomar para ESTE requerimiento.
  stock_reservado?: number;
  stock_reservado_ots?: string[];
  stock_libre?: number;
  // Ubicación física del material en almacén — zona/posición o legacy libre.
  // Útil especialmente para las filas amarillas (items con stock disponible).
  ubicacion_almacen?: string | null;
  // De dónde salió esa ubicación: "req" = zona/celda asignada a ESTAS unidades
  // al recepcionar su OC; "catalogo" = dónde vive el material en el almacén de
  // stock (Material.ubicacion). Se muestra en el popover para no confundirlas.
  ubicacion_origen?: "req" | "catalogo" | null;
  adjuntos?: { id: number; nombre_archivo: string; r2_key: string; tamano: number }[];
  // Sugerencia de match del catálogo (solo cuando material_id es null y el
  // backend detectó un match probable por NP). Si hay varios, elegimos el
  // que tenga stock >= cantidad; sino el primero. Usado para: (a) resaltar
  // la fila en amarillo si el match tiene stock, (b) mostrar botón Vincular.
  match_sugerido?: {
    material_id: number;
    codigo: string;
    descripcion: string;
    np: string | null;
    stock_actual: number;
    stock_reservado: number;
    stock_reservado_ots: string[];
    stock_libre: number;
    unidad_medida: string | null;
    precio: number | null;
    moneda: string | null;
  } | null;
}

function normalize(r: RequerimientoApi): Requerimiento {
  // Si el item pertenece a una OT INTERNA, la info de OT viene en orden_trabajo_interna.
  // Soportamos los dos casos (OT externa y OT interna) acá para que la tabla
  // muestre el número en lugar de un guion.
  const esInterna = r.orden_trabajo == null && r.orden_trabajo_interna != null;
  const descripcionOt = esInterna
    ? r.orden_trabajo_interna?.descripcion ?? null
    : r.orden_trabajo?.descripcion ?? null;
  // numero_ot se formatea según tipo: REP raw, BIE→V######, SER→S######, INT→OI######.
  const numeroOt = esInterna
    ? formatOtInternaCodigo(r.orden_trabajo_interna?.ot ?? null, "")
    : (r.orden_trabajo?.ot != null
        ? formatOtCodigo(r.orden_trabajo.ot, r.orden_trabajo.tipo_codigo, "")
        : "");
  return {
    id: r.id,
    ot_id: r.ot_id,
    orden_trabajo_interna_id: r.orden_trabajo_interna?.id ?? r.orden_trabajo_interna_id ?? null,
    numero_ot: numeroOt || null,
    descripcion_ot: descripcionOt,
    flota: r.orden_trabajo?.cod_rep_flota ?? null,
    material_id: r.material_id,
    material_codigo: r.material?.codigo ?? r.material_codigo ?? null,
    material_nombre: r.material?.descripcion ?? null,
    np: r.material?.np ?? null,
    nro_req: r.nro_req,
    item_req: r.item_req,
    tipo_codigo: r.tipo_codigo,
    ot_tipo_codigo: r.orden_trabajo?.tipo_codigo ?? null,
    cantidad: Number(r.cantidad),
    descripcion: r.descripcion,
    fabricante_codigo: r.fabricante_codigo,
    unidad_medida: r.unidad_medida ?? r.material?.unidad_medida_codigo ?? null,
    fecha_solicitud: r.fecha_solicitud,
    fecha_requerida: r.fecha_requerida,
    usuario_solicita: r.usuario_solicita?.trim() || null,
    status_req: r.status_requerimiento?.codigo ?? r.status_requerimiento_codigo,
    status_req_label: r.status_requerimiento?.nombre ?? null,
    status_cot: r.status_cotizacion?.codigo ?? r.status_cotizacion_codigo,
    status_cot_label: r.status_cotizacion?.nombre ?? null,
    status_oc: r.status_oc?.codigo ?? r.status_oc_codigo,
    status_oc_label: r.status_oc?.nombre ?? null,
    nro_oc: r.nro_oc,
    numero_po: r.compra?.numero_po ?? null,
    po_id: r.po_id,
    req_usuario_aprueba: r.usuario_aprueba ?? null,
    req_comentario_aprobacion: r.comentario_aprobacion ?? null,
    fecha_aprobacion: r.fecha_aprobacion ?? null,
    oc_usuario_aprueba: r.compra?.usuario_aprueba ?? null,
    oc_comentario_aprobacion: r.compra?.comentario_aprobacion ?? null,
    proveedor_nombre: r.proveedor?.razon_social ?? null,
    proveedor_id: r.proveedor?.id ?? null,
    precio_unitario: r.precio_unitario != null ? Number(r.precio_unitario) : null,
    precio_oc: r.oc_precio_unitario != null ? Number(r.oc_precio_unitario) : null,
    // Mismo criterio que el PDF de la OC, el editor de items y el detalle de
    // compras: manda el precio de la OC cuando existe.
    precio_efectivo: r.oc_precio_unitario != null
      ? Number(r.oc_precio_unitario)
      : (r.precio_unitario != null ? Number(r.precio_unitario) : null),
    cantidad_efectiva: Number(r.oc_cantidad ?? r.cantidad ?? 0),
    precio_estimado: r.material?.precio != null ? Number(r.material.precio) : null,
    moneda_estimada: r.material?.moneda_codigo ?? null,
    moneda: r.moneda,
    cliente_nombre: r.orden_trabajo?.cliente?.nombre_comercial ?? r.orden_trabajo?.cliente?.razon_social ?? null,
    observaciones: r.observaciones,
    stock_actual: r.material?.stock_actual != null ? Number(r.material.stock_actual) : undefined,
    stock_reservado: r._stock_reservado ?? 0,
    stock_reservado_ots: r._stock_reservado_ots ?? [],
    // Lo realmente tomable para este req: el stock físico menos lo que ya
    // está apartado para otras OTs (recibido de OC, esperando despacho).
    stock_libre: r.material?.stock_actual != null
      ? Math.max(0, Number(r.material.stock_actual) - (r._stock_reservado ?? 0))
      : undefined,
    // Ubicación física del material en almacén: prioridad al zona/posición del
    // requerimiento (asignados al recepcionar la OC de esa cantidad puntual);
    // fallback al campo libre legacy `Material.ubicacion`. Cuando el item
    // aparece en amarillo por tener stock disponible, esta columna muestra
    // en qué zona está para que el usuario sepa dónde ir a buscarlo.
    // Item ENTREGADO: ya salió del almacén — la ubicación deja de aplicar
    // (queda en null y la columna/filtros/export muestran "—").
    ubicacion_almacen: (r.status_oc?.codigo ?? r.status_oc_codigo) === "ENTREGADO"
      ? null
      : r.almacen_zona?.codigo
        ? `${r.almacen_zona.codigo}${r.almacen_posicion?.codigo ? ` · ${r.almacen_posicion.codigo}` : ""}`
        : (r.material?.ubicacion ?? null),
    ubicacion_origen: (r.status_oc?.codigo ?? r.status_oc_codigo) === "ENTREGADO"
      ? null
      : r.almacen_zona?.codigo
        ? "req"
        : ((r.material?.ubicacion ?? null) ? "catalogo" : null),
    adjuntos: r.adjuntos,
    // Elegimos el mejor match: preferimos uno con stock LIBRE >= cantidad; si
    // nada alcanza, el que tenga más stock libre; si todos son 0, el primero.
    match_sugerido: (() => {
      const cands = r._matches_probables;
      if (!cands || cands.length === 0) return null;
      const cantidad = Number(r.cantidad);
      const normalizados = cands.map((m) => {
        const stock = m.stock_actual != null ? Number(m.stock_actual) : 0;
        const reservado = m._stock_reservado ?? 0;
        return {
          material_id: m.material_id,
          codigo: m.codigo,
          descripcion: m.descripcion,
          np: m.np,
          stock_actual: stock,
          stock_reservado: reservado,
          stock_reservado_ots: m._stock_reservado_ots ?? [],
          stock_libre: Math.max(0, stock - reservado),
          unidad_medida: m.unidad_medida_codigo,
          precio: m.precio != null ? Number(m.precio) : null,
          moneda: m.moneda_codigo,
        };
      });
      // 1) primero, uno que tenga stock libre >= cantidad
      const suf = normalizados.find((m) => Number.isFinite(cantidad) && m.stock_libre >= cantidad && m.stock_libre > 0);
      if (suf) return suf;
      // 2) sino el que tenga más stock libre
      const conStock = [...normalizados].sort((a, b) => b.stock_libre - a.stock_libre);
      return conStock[0];
    })(),
  };
}

interface ProveedorApi { id: number; razon_social: string }

const reqColor: Record<string, string> = {
  SIN_APROBACION: "default",
  APROBADO: "success",
  DESAPROBADO: "error",
  ANULADO: "default",
  // Devuelto a revisión por logística (mal pedido/aprobado) — pendiente de
  // corrección y reenvío a aprobación.
  OBSERVADO: "warning",
};

// Días transcurridos desde la aprobación para un req APROBADO que sigue sin
// OC ni cierre (consumo/entrega/anulación). null = no aplica a esta fila.
// Alimenta la columna "Días s/OC" y el filtro "+15 días sin comprar".
const ESTADOS_OC_CERRADOS = new Set([
  "CONSUMIDO_ALMACEN", "CONSUMIDO_OC_ABIERTA", "ENTREGADO", "COMPLETO", "ANULADO", "DEVOLUCION",
]);
// Caja chica: aplica si NO tiene OC, no está anulado/desaprobado y no está
// cerrado (consumido / entregado / completo / devolución). Lo usa la acción
// masiva; el botón por fila mantiene su propio criterio.
function elegibleCajaChica(r: Requerimiento): boolean {
  return r.po_id == null && !r.nro_oc
    && r.status_req !== "ANULADO" && r.status_req !== "DESAPROBADO"
    && !ESTADOS_OC_CERRADOS.has(r.status_oc ?? "");
}

function diasAprobadoSinOC(r: Requerimiento): number | null {
  if (r.status_req !== "APROBADO") return null;
  if (r.po_id != null || r.nro_oc) return null;
  if (ESTADOS_OC_CERRADOS.has(r.status_oc ?? "")) return null;
  if (!r.fecha_aprobacion) return null;
  const d = dayjs().diff(dayjs(r.fecha_aprobacion), "day");
  return d >= 0 ? d : null;
}
const cotColor: Record<string, string> = {
  PEND_COT: "default",
  PEND_APROB: "processing",
  APROBADO: "success",
  COMPLETO: "success",
  ANULADO: "error",
};
const ocColor: Record<string, string> = {
  PEND_OC: "default",
  PROCESO: "processing",
  ENTREGADO: "success",
  COMPLETO: "success",
  INCOMPLETO: "warning",
  ANULADO: "error",
  DEVOLUCION: "warning",
};

// useSearchParams requiere Suspense en Next 15+ para que el build no falle
// al prerenderizar. Wrapper exportado abajo.
export default function RequerimientosDetallePage() {
  return (
    <Suspense fallback={<div style={{ padding: 24 }}>Cargando…</div>}>
      <RequerimientosDetalleInner />
    </Suspense>
  );
}

// Exportado para que /requerimientos pueda embeber esta vista cuando el
// toggle "Por ítem" esté activo (sin navegar de página). Wrappeado en
// Suspense porque internamente usa useSearchParams (Next.js requiere
// Suspense para hooks de client navigation).
// `onFilasVisibles`: el padre (/requerimientos) exporta a Excel EXACTAMENTE lo
// que se ve en esta vista (filtros + embudos de columna). Antes el botón de
// Excel exportaba la vista "Por requerimiento" aunque se estuviera en
// "Por ítem" (caso OI003126: 360 filas en pantalla, 121 en el Excel).
export function RequerimientosDetalleEmbebido({ estadoOverride, onFilasVisibles }: {
  estadoOverride?: string;
  onFilasVisibles?: (rows: RequerimientoApi[]) => void;
} = {}) {
  return (
    <Suspense fallback={<div style={{ padding: 24 }}>Cargando…</div>}>
      <RequerimientosDetalleInner embebido estadoOverride={estadoOverride} onFilasVisibles={onFilasVisibles} />
    </Suspense>
  );
}

function RequerimientosDetalleInner({ embebido = false, estadoOverride, onFilasVisibles }: {
  embebido?: boolean;
  estadoOverride?: string;
  onFilasVisibles?: (rows: RequerimientoApi[]) => void;
} = {}) {
  const router = useRouter();
  const params = useSearchParams();
  const { message } = App.useApp();
  const { screens } = useResponsive();

  const [allData, setAllData] = useState<Requerimiento[]>([]);
  // Filas crudas de la API por id: el Excel del padre usa ese formato.
  const rawPorId = useRef<Map<number, RequerimientoApi>>(new Map());
  const [loading, setLoading] = useState(false);
  // Paginación controlada — el user puede elegir 10/20/50/100/500.
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const { rango: rangoSol, setRango: setRangoSol } = useRangoFechas();
  const { rango: rangoReq, setRango: setRangoReq } = useRangoFechas();
  const [search, setSearch] = useState("");
  const [filtroOt, setFiltroOt] = useState<string | undefined>(undefined);
  // Persistidos por usuario/navegador (pedido 2026-09-03): quien trabaja
  // siempre con "Listos para OC" no tiene que reactivarlo en cada visita.
  const [filtroEstado, setFiltroEstado] = usePersistedState<string | undefined>("reqs-filtro-estado", undefined);
  const [filtroRapido, setFiltroRapido] = usePersistedState<string>("reqs-filtro-rapido", "todos");
  // Filtro por tipo de material/repuesto: MAC (material catálogo), CAD
  // (cargo directo / item libre sin catálogo), SER (servicio externo).
  const [filtroTipoMat, setFiltroTipoMat] = useState<"todos" | "MAC" | "CAD" | "SER">("todos");
  // Filtro general por tipo de OT — granular:
  //   "todas"   → sin filtro
  //   "BIE"     → OT externa de tipo Bien/Venta (prefijo V)
  //   "SER"     → OT externa de tipo Servicio (prefijo S)
  //   "REP"     → OT externa de tipo Reparación (sin prefijo)
  //   "INT"     → OT interna (prefijo OI)
  //   "externa" → cualquier OT externa (BIE+SER+REP) — para compat con vistas viejas
  // Persistido en localStorage para que el user no tenga que volver a seleccionarlo.
  type FiltroTipoOT = "todas" | "BIE" | "SER" | "REP" | "INT" | "externa";
  const [filtroTipoOT, setFiltroTipoOT] = useState<FiltroTipoOT>("todas");
  const [filtroNroReq, setFiltroNroReq] = useState<string | undefined>(undefined);
  const [selectedRows, setSelectedRows] = useState<number[]>([]);

  // Modal de Crear OC
  const [modalOpen, setModalOpen] = useState(false);
  const [ocForm] = Form.useForm();
  // Reactivo al cambio de moneda en el form, para que el subtotal del header
  // del modal se redibuje con el símbolo correcto.
  const monedaModal = Form.useWatch("moneda", ocForm) as string | undefined;
  const [proveedores, setProveedores] = useState<ProveedorApi[]>([]);
  const [creatingOC, setCreatingOC] = useState(false);
  // Precios editados dentro del modal (id_requerimiento → precio). Se persisten
  // al confirmar "Generar OC" vía PATCH /api/requerimientos/[id]/precio.
  const [preciosModal, setPreciosModal] = useState<Record<number, number>>({});
  // Cantidades editadas (id_requerimiento → cantidad). Si no hay entrada,
  // se usa la cantidad original del requerimiento. Permite ajustar al alza
  // (ej: comprar más para stock) o a la baja sin tocar el req base.
  const [cantidadesModal, setCantidadesModal] = useState<Record<number, number>>({});
  // Ítems con cantidad en la OC menor a la pedida donde logística marcó
  // "Dejar el resto pendiente" (por defecto desmarcado: muchas veces el resto
  // va como ítems libres o llega por otra vía — ej. Pruebas Baker).
  const [saldosPendientesModal, setSaldosPendientesModal] = useState<number[]>([]);
  // Descripciones editadas por item (id_requerimiento → descripcion). Si no
  // hay entrada, se mantiene la descripción original del req. Espejo del
  // editor /compras/[id]/editar, donde se permite ajustar el texto que va
  // al PDF de la OC sin tocar la descripción base del material/req.
  const [descripcionesModal, setDescripcionesModal] = useState<Record<number, string>>({});
  // Guía de remisión opcional — si el user adjunta un archivo, después de
  // crear la OC se sube a R2 y se registra en compra_adjunto con tipo="guia".
  const [archivoGuiaModal, setArchivoGuiaModal] = useState<File | null>(null);
  // Fechas de entrega por item (id_requerimiento → Dayjs). Permite override
  // a la fecha global. Al abrir el modal se inicializa con fecha_requerida
  // del req. Hay un botón "Aplicar a todos" para pisar todas con la fecha
  // global del header.
  const [fechasItemsModal, setFechasItemsModal] = useState<Record<number, Dayjs | null>>({});
  // Items libres del modal: filas que NO vienen de un OTRepuesto existente —
  // el user las agrega directamente en el editor. Se crean en BD como
  // OTRepuesto con solo_para_oc=true al confirmar la OC (no aparecen en
  // ningún otro listado de reqs, solo en el PDF/editor de OC).
  interface ItemLibreModal {
    id: string;            // local UUID
    codigo?: string;
    descripcion: string;
    unidad_medida: string;
    cantidad: number;
    precio_unitario: number;
    fecha_entrega?: Dayjs | null;
    // OT a la que va su costo ("E<id>" externa / "I<id>" interna). Se elige
    // solo cuando los requerimientos de la OC son de varias OTs.
    ot_key?: string | null;
  }
  const [itemsLibresModal, setItemsLibresModal] = useState<ItemLibreModal[]>([]);
  const [otMasivaLibres, setOtMasivaLibres] = useState<string | undefined>(undefined);
  const genIdLibre = () => `lib-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  // Sub-modal "Importar desde otra OC".
  const [modalImportarOC, setModalImportarOC] = useState(false);
  const [ocsImportables, setOcsImportables] = useState<Array<{ id: number; numero_po: string; proveedor_nombre: string | null; nombre: string | null; fecha_solicitud: string; n_items: number }>>([]);
  const [ocImportarSel, setOcImportarSel] = useState<number | null>(null);
  const [cargandoImportar, setCargandoImportar] = useState(false);
  // Campos extra del modal Crear OC — equivalentes al editor /compras/[id]/editar:
  // ref. pedido (texto libre que va en la cabecera del PDF de la OC),
  // tipo de pago / días crédito, flag IGV, descuento y "otros" (cargo extra
  // como flete, manipuleo, etc. con signo +/-).
  const [refPedidoModal, setRefPedidoModal] = useState<string>("");
  const [tipoPagoModal, setTipoPagoModal] = useState<string | null>(null);
  const [diasCreditoModal, setDiasCreditoModal] = useState<number | null>(null);
  const [aplicaIgvModal, setAplicaIgvModal] = useState<boolean>(true);
  // Algunos proveedores cotizan con IGV ya incluido en sus PU's. Si este
  // toggle está ON, cada precio de la tabla se divide por 1.18 al guardar
  // (la BD/PDF esperan precios sin IGV). El TOTAL final queda igual al
  // monto con IGV que ingresó el usuario. Es un toggle DISTINTO al de
  // "Aplicar IGV a esta OC" (exonerar IGV — caso EEUU/importaciones).
  const [preciosConIgvModal, setPreciosConIgvModal] = useState<boolean>(false);
  const [descuentoModal, setDescuentoModal] = useState<number>(0);
  const [otrosModal, setOtrosModal] = useState<number>(0);
  const [otrosSignoModal, setOtrosSignoModal] = useState<"+" | "-">("+");
  // Overrides opcionales del nombre + RUC del proveedor SOLO para la OC
  // en curso. Se envian a crear-oc y se persisten en columnas dedicadas
  // de Compra. Solo se muestran los inputs cuando el proveedor
  // seleccionado matchea el patron generico (PROVEEDOR VARIOS/GENERICO).
  // Sin override → PDF usa proveedor.razon_social / ruc como siempre.
  const [proveedorNombreOverride, setProveedorNombreOverride] = useState<string>("");
  const [proveedorRucOverride, setProveedorRucOverride] = useState<string>("");
  // ID del proveedor seleccionado en el form (para saber si mostrar los
  // inputs de override). Se sincroniza en el onChange del Select.
  const [proveedorSeleccionadoId, setProveedorSeleccionadoId] = useState<number | null>(null);

  // Modal de Dividir
  const [modalDividir, setModalDividir] = useState<Requerimiento | null>(null);
  const [partesDividir, setPartesDividir] = useState<number[]>([]);
  const [dividiendo, setDividiendo] = useState(false);

  // ── Modal "Consumir de Almacén Abierto" (BC Bering PO 4504281587, etc.) ─
  // Permite descontar items de los reqs seleccionados desde el stock fijo
  // de una OC marcada como `es_almacen_abierto`. Mostrá las OCs activas, el
  // user elige una, y el modal matchea cada req seleccionado contra los
  // detalles disponibles de esa OC. Si matchea (mismo material + stock OK),
  // permite confirmar. Cada item incluye el NP (Número de parte) del
  // material — es la referencia que usa logística para identificar qué se
  // está sacando del almacén abierto.
  interface OCAbiertaItem {
    detalle_id: number;
    material_id: number | null;
    material_codigo: string | null;
    descripcion: string | null;
    np: string | null;
    um: string | null;
    cantidad_total: number;
    cantidad_consumida: number;
    stock_disponible: number;
    precio_unitario: number;
  }
  interface OCAbierta {
    id: number;
    numero_po: string;
    // `nombre` = label de display (ej. "BC BEARING — OC Abierta M260033"),
    // setea en la compra. Si está cargado se prioriza sobre el proveedor.
    nombre: string | null;
    fuente_display: string;
    moneda: string;
    fecha_solicitud: string;
    fecha_expiracion: string | null;
    proveedor: { id: number; razon_social: string; nombre_comercial: string | null } | null;
    items: OCAbiertaItem[];
  }
  const [modalAbiertaOpen, setModalAbiertaOpen] = useState(false);
  const [ocsAbiertas, setOcsAbiertas] = useState<OCAbierta[]>([]);
  const [loadingAbiertas, setLoadingAbiertas] = useState(false);
  const [ocAbiertaSel, setOcAbiertaSel] = useState<number | null>(null);
  const [consumiendoAbierta, setConsumiendoAbierta] = useState(false);
  const [comentariosAbierta, setComentariosAbierta] = useState("");

  // Modal de Consumir de Almacén — requiere elegir zona + posición física.
  const [modalConsumir, setModalConsumir] = useState<Requerimiento | null>(null);
  const [consumirZonaId, setConsumirZonaId] = useState<number | null>(null);
  const [consumirPosicionId, setConsumirPosicionId] = useState<number | null>(null);
  const [consumirCantidad, setConsumirCantidad] = useState<number | null>(null);
  const [consumirObs, setConsumirObs] = useState("");
  const [consumiendo, setConsumiendo] = useState(false);

  // Modal de "Caja chica" — paga el item con efectivo del fondo fijo y cierra
  // el req inmediatamente (no pasa por OC ni por despacho).
  const [modalCajaChica, setModalCajaChica] = useState<Requerimiento | null>(null);
  // Modal "Vincular material" para reqs que se crearon como CAD o sin
  // material catalogado (material_id = null). Permite asociar el req a un
  // Material del catálogo para poder consumirlo desde stock.
  const [modalVincular, setModalVincular] = useState<Requerimiento | null>(null);
  const [materialesVincular, setMaterialesVincular] = useState<{ material_id: number; codigo: string; descripcion: string; np: string | null }[]>([]);
  const [materialIdAVincular, setMaterialIdAVincular] = useState<number | null>(null);
  const [vinculando, setVinculando] = useState(false);
  const [cajaMonto, setCajaMonto] = useState<number | null>(null);
  const [cajaMoneda, setCajaMoneda] = useState<string>("SOL");
  const [cajaProveedor, setCajaProveedor] = useState<string>("");
  const [cajaComprobante, setCajaComprobante] = useState<string>("");
  const [cajaObs, setCajaObs] = useState<string>("");
  // Caja chica MASIVA: mismos datos de comprobante para todo el lote, monto
  // unitario por item (cada uno costó distinto).
  const [cajaLote, setCajaLote] = useState<Requerimiento[] | null>(null);
  const [cajaMontos, setCajaMontos] = useState<Record<number, number | null>>({});
  const [pagandoCaja, setPagandoCaja] = useState(false);
  interface AlmacenZonaOpt {
    id: number;
    codigo: string;
    nombre: string;
    posiciones: { id: number; codigo: string; nombre: string | null }[];
  }
  const [zonas, setZonas] = useState<AlmacenZonaOpt[]>([]);
  useEffect(() => {
    fetch("/api/almacen-zonas")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (Array.isArray(d?.data)) setZonas(d.data); })
      .catch(() => { /* noop */ });
  }, []);
  const posicionesDeZona = useMemo(() => {
    if (consumirZonaId == null) return [];
    return zonas.find((z) => z.id === consumirZonaId)?.posiciones ?? [];
  }, [consumirZonaId, zonas]);

  // Roles (para mostrar acciones admin/aprobador de aprobar/desaprobar/anular)
  const [roles, setRoles] = useState<string[]>([]);
  const isAdmin = roles.includes("admin");
  // Acciones del ciclo de compra (consumir/vincular/dividir/caja chica/crear
  // OC): misma matriz de escritura que aplica el servidor — a los roles de
  // solo-lectura (producción, contabilidad, etc.) ni se les muestran.
  const esLogistica = puedeEscribirApi(roles, "/api/requerimientos/0/precio", "PATCH");
  // Seguimiento de servicios externos (SER): columna "Servicio" + drawer.
  const svcSeg = useServicioSeguimiento({ todos: true });
  const [svcDrawer, setSvcDrawer] = useState<number | null>(null);
  const svcSel: ServicioSer | null = svcDrawer != null ? (svcSeg.porRepuesto.get(svcDrawer) ?? null) : null;
  const puedeOperarSvc = isAdmin || esLogistica;
  // "Generar seguimiento (N)": SER seleccionados que salen juntos al proveedor.
  const [salidaSers, setSalidaSers] = useState<ServicioSer[] | null>(null);
  // "Registrar llegada (N)": SER Incompletos seleccionados que volvieron.
  const [llegadaSers, setLlegadaSers] = useState<ServicioSer[] | null>(null);

  useEffect(() => {
    fetch("/api/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (Array.isArray(d?.user?.roles)) setRoles(d.user.roles); })
      .catch(() => { /* noop */ });
  }, []);

  // Columnas ocultas (persistidas en localStorage)
  const COLS_STORAGE_KEY = "req-detalle-cols-v1";
  const [columnasOcultas, setColumnasOcultas] = useState<string[]>([]);
  const [columnasHidratadas, setColumnasHidratadas] = useState(false);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(COLS_STORAGE_KEY);
      if (stored) setColumnasOcultas(JSON.parse(stored));
    } catch { /* ignore */ }
    setColumnasHidratadas(true);
  }, []);

  useEffect(() => {
    if (!columnasHidratadas) return;
    try {
      localStorage.setItem(COLS_STORAGE_KEY, JSON.stringify(columnasOcultas));
    } catch { /* ignore */ }
  }, [columnasOcultas, columnasHidratadas]);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      // slim=1: proyección con solo los campos de RequerimientoApi — el modo
      // full trae ~70 columnas de OTRepuesto por fila y con 800+ reqs pesa ~2 MB.
      const res = await fetch("/api/requerimientos?limit=10000&slim=1");
      const json = await res.json();
      const raw = (json.data ?? []) as RequerimientoApi[];
      rawPorId.current = new Map(raw.map((r) => [r.id, r]));
      // En la lista de Requerimientos (embebida) los borradores no salen: son
      // del solicitante y todavía no se enviaron a aprobación (2026-11-10).
      // El detalle por requerimiento/OT los sigue mostrando.
      setAllData(raw.map(normalize).filter((r) => !(embebido && r.status_req === "BORRADOR")));
    } catch {
      message.error("Error al cargar requerimientos");
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => {
    fetchData();
    // Pre-filtrar por OT y/o nro_req si vienen en la URL
    const otId = params.get("ot_id");
    if (otId) setFiltroOt(otId);
    const nroReq = params.get("nro_req");
    if (nroReq) setFiltroNroReq(nroReq);
    // Hidratar filtro tipoOT desde localStorage
    try {
      const stored = localStorage.getItem("req-detalle-tipo-ot");
      const VALORES: FiltroTipoOT[] = ["todas", "BIE", "SER", "REP", "INT", "externa"];
      if (stored && (VALORES as string[]).includes(stored)) {
        setFiltroTipoOT(stored as FiltroTipoOT);
      }
    } catch { /* ignore */ }
  }, [fetchData, params]);

  // Persistir filtro tipoOT en localStorage cada vez que cambia
  useEffect(() => {
    try { localStorage.setItem("req-detalle-tipo-ot", filtroTipoOT); } catch { /* ignore */ }
  }, [filtroTipoOT]);

  useEffect(() => {
    fetch("/api/proveedores?limit=10000")
      .then(async (pr) => {
        if (pr.ok) setProveedores((await pr.json()).data ?? []);
      })
      .catch(() => {});
  }, []);

  // Filtros rapidos
  const filteredData = useMemo(() => {
    let rows = [...allData];

    // Por tipo de OT — granular.
    //   "externa"   → cualquier OT externa (ot_id != null y no interna)
    //   "INT"       → interna (orden_trabajo_interna_id != null)
    //   "BIE/SER/REP" → externa filtrada por r.tipo_codigo
    if (filtroTipoOT === "externa") {
      rows = rows.filter((r) => !r.orden_trabajo_interna_id);
    } else if (filtroTipoOT === "INT") {
      rows = rows.filter((r) => !!r.orden_trabajo_interna_id);
    } else if (filtroTipoOT === "BIE" || filtroTipoOT === "SER" || filtroTipoOT === "REP") {
      rows = rows.filter(
        (r) => !r.orden_trabajo_interna_id && (r.ot_tipo_codigo ?? "").toUpperCase() === filtroTipoOT,
      );
    }

    // Por OT
    if (filtroOt) rows = rows.filter((r) => String(r.ot_id) === String(filtroOt));

    // Por nro_req (cuando se llega desde el listado vía ojito)
    if (filtroNroReq) rows = rows.filter((r) => (r.nro_req ?? "") === filtroNroReq);

    // Filtro rapido
    if (filtroRapido === "listos_oc") {
      // Items APROBADOS aún sin OC, listos para crear orden de compra.
      // Excluye items que ya fueron consumidos (de almacén o de OC abierta) —
      // esos ya están resueltos, no necesitan una nueva OC. También excluye
      // los que tienen observación de consumo aunque el status_oc todavía
      // no se haya actualizado (caso defensivo para consumos parciales o
      // legacy donde status_oc quedó null pero la observación lo registra).
      rows = rows.filter((r) => {
        if (r.status_req !== "APROBADO") return false;
        if (r.po_id != null) return false;
        // Cualquier item ya resuelto (consumido, entregado, pagado por caja
        // chica) NO debe seguir apareciendo en "Listos para OC".
        if (
          r.status_oc === "CONSUMIDO_ALMACEN"
          || r.status_oc === "CONSUMIDO_OC_ABIERTA"
          || r.status_oc === "ENTREGADO"
          || r.status_oc === "ANULADO"
        ) return false;
        // Defensa por si el status_oc no se actualizó pero la observación
        // sí registra el cierre (consumos parciales, caja chica, legacy).
        if (
          r.observaciones
          && /(consumi(do|d.{0,3})\s+(de|del)\s+(almac[eé]n|oc\s+abierta)|pagado\s+con\s+caja\s+chica)/i.test(r.observaciones)
        ) return false;
        // NOTA (2026-07): antes acá excluíamos items con stock en almacén
        // suponiendo que se resolvían solos por consumo. Eso ocultaba items
        // que en la práctica todavía estaban pendientes de "falta OC o
        // sacar de almacén" — el usuario los perdía de vista hasta que
        // status_oc se movía a CONSUMIDO_ALMACEN.
        // El nuevo criterio: "Listos para OC" = todo lo aprobado sin OC y
        // sin consumir todavía, tenga o no stock. Si hay stock, el item
        // sale igual en la lista con la fila amarilla (ver rowClassName) —
        // el usuario elige si crea OC o consume de almacén. Cuando
        // efectivamente se consume, el filtro de status_oc de arriba lo
        // saca de la vista.
        return true;
      });
    } else if (filtroRapido === "en_oc") {
      rows = rows.filter((r) => r.po_id != null);
    } else if (filtroRapido === "aprobados_viejos") {
      // Aprobados hace más de 15 días que siguen sin OC ni consumo — la cola
      // de "aprobados que se están pudriendo" (pedido 2026-08-27).
      rows = rows.filter((r) => (diasAprobadoSinOC(r) ?? -1) > 15);
    } else if (filtroRapido === "almacen") {
      // "Almacén" = subconjunto de "Listos para OC" que YA tiene stock
      // disponible en almacén (equivalen a las filas amarillas). Sirve
      // para que Logística tome decisiones rápido: en vez de generar OC,
      // consumir del almacén. Un item aparece si:
      //   - está APROBADO y sin OC (mismo criterio que "Listos para OC"),
      //   - NO fue consumido / entregado / anulado,
      //   - Y tiene stock LIBRE suficiente: material_id + (stock_actual −
      //     reservado a otras OTs) >= cantidad,  O el backend detectó un
      //     match probable por NP con stock libre (reqs CAD sin material).
      //
      // OJO (2026-08): antes acá se usaba `stock_actual` crudo. Ese número
      // incluye el material que llegó de una OC y espera en almacén con
      // dueño (la OT que lo pidió), así que el tab ofrecía repuestos ya
      // asignados a otra OT. Ahora solo entra el stock sin dueño.
      rows = rows.filter((r) => {
        if (r.status_req !== "APROBADO") return false;
        if (r.po_id != null) return false;
        if (
          r.status_oc === "CONSUMIDO_ALMACEN"
          || r.status_oc === "CONSUMIDO_OC_ABIERTA"
          || r.status_oc === "ENTREGADO"
          || r.status_oc === "ANULADO"
        ) return false;
        if (
          r.observaciones
          && /(consumi(do|d.{0,3})\s+(de|del)\s+(almac[eé]n|oc\s+abierta)|pagado\s+con\s+caja\s+chica)/i.test(r.observaciones)
        ) return false;
        const cantReq = Number(r.cantidad ?? 0);
        const conMaterial = r.material_id != null
          && (r.stock_libre ?? 0) >= cantReq
          && (r.stock_libre ?? 0) > 0;
        const conMatchProbable = r.material_id == null
          && r.match_sugerido != null
          && r.match_sugerido.stock_libre >= cantReq
          && r.match_sugerido.stock_libre > 0;
        return conMaterial || conMatchProbable;
      });
    }

    // Tipo de material — defalt MAC para items sin tipo declarado, igual que
    // en otras vistas. CAD = item libre, SER = servicio externo.
    if (filtroTipoMat !== "todos") {
      rows = rows.filter((r) => (r.tipo_codigo ?? "MAC").toUpperCase() === filtroTipoMat);
    }

    // Estado REQ — el override viene del tab superior de la página parent
    // (/requerimientos con vistaModo="items"). Si el parent seleccionó un
    // estado en el Segmented, prevalece sobre el Select local del embebido.
    // Embebido: SOLO manda la pestaña de arriba. El Select local no se muestra
    // en ese modo, pero su valor se recuerda entre sesiones; antes se aplicaba
    // escondido cuando la pestaña estaba en "Todos" (filas "faltantes").
    const estadoEfectivo = embebido ? estadoOverride : (estadoOverride ?? filtroEstado);
    if (estadoEfectivo) rows = rows.filter((r) => (r.status_req ?? "SIN_APROBACION") === estadoEfectivo);

    // Rango de fechas
    rows = rows.filter((r) =>
      dentroDeRango(r, "fecha_solicitud", rangoSol) &&
      dentroDeRango(r, "fecha_requerida", rangoReq)
    );

    // Buscar
    if (search) {
      const lc = search.toLowerCase();
      rows = rows.filter((r) =>
        Object.values(r).some((v) => v && String(v).toLowerCase().includes(lc))
      );
    }

    return rows;
  }, [allData, filtroTipoOT, filtroTipoMat, filtroOt, filtroNroReq, filtroRapido, filtroEstado, estadoOverride, embebido, search, rangoSol, rangoReq]);

  // Lo que realmente se ve: filteredData menos los embudos de columna.
  const [vistaTabla, setVistaTabla] = useState<Requerimiento[] | null>(null);
  useEffect(() => { setVistaTabla(null); }, [filteredData]);
  const filasVisibles = vistaTabla ?? filteredData;
  useEffect(() => {
    if (!onFilasVisibles) return;
    onFilasVisibles(filasVisibles
      .map((r) => rawPorId.current.get(r.id))
      .filter((r): r is RequerimientoApi => r != null));
  }, [filasVisibles, onFilasVisibles]);

  const otOptions = useMemo(() => {
    const map = new Map<number, string>();
    allData.forEach((r) => {
      if (r.ot_id && !map.has(r.ot_id)) {
        map.set(r.ot_id, r.numero_ot || `OT-${r.ot_id}`);
      }
    });
    return [...map.entries()]
      .sort((a, b) => a[1].localeCompare(b[1]))
      .map(([id, label]) => ({ value: String(id), label }));
  }, [allData]);

  // Derivar selectedRecords desde allData + selectedRows. Esto evita que se
  // pierdan los seleccionados cuando cambian los filtros (antd's onChange solo
  // pasa los `records` visibles en la página/filtro actual). También garantiza
  // que los KPIs reflejen TODOS los items seleccionados aunque algunos no estén
  // en la vista por filtros.
  const selectedRecords = useMemo(
    () => {
      const set = new Set(selectedRows);
      return allData.filter((r) => set.has(r.id));
    },
    [allData, selectedRows],
  );
  // OTs de los requerimientos elegidos para la OC. Con más de una, cada ítem
  // libre del formulario "Generar OC" tiene que elegir su OT.
  const otsDeLaOCModal = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of selectedRecords) {
      const k = r.ot_id != null ? `E${r.ot_id}` : r.orden_trabajo_interna_id != null ? `I${r.orden_trabajo_interna_id}` : null;
      if (k) m.set(k, r.numero_ot ?? k);
    }
    return [...m.entries()].map(([value, label]) => ({ value, label }));
  }, [selectedRecords]);

  // El seguimiento de servicios se carga aparte: recargarlo cada vez que se
  // recarga la tabla. Si no, un SER nuevo (o que cambió de estado en otra
  // pantalla) aparecía sin estado ("—") y "Generar seguimiento" / "Registrar
  // llegada" lo descontaban en silencio (salía solo el resto de la selección).
  // (Las 2 primeras pasadas —tabla vacía y primera carga— las cubre la carga
  // inicial del propio hook.)
  const { reload: reloadSvc } = svcSeg;
  const pasadasSvc = useRef(0);
  useEffect(() => {
    if (pasadasSvc.current < 2) { pasadasSvc.current++; return; }
    void reloadSvc();
  }, [allData, reloadSvc]);

  // Totales seleccion
  const totalSub = selectedRecords.reduce(
    (s, r) => s + (parseFloat(String(r.precio_unitario || 0)) * parseFloat(String(r.cantidad || 0))),
    0
  );
  const totalIGV = totalSub * 0.18;
  const totalFinal = totalSub + totalIGV;

  const rowSelection: TableRowSelection<Requerimiento> = {
    selectedRowKeys: selectedRows,
    // Solo guardamos las keys; selectedRecords se deriva arriba.
    onChange: (keys) => {
      setSelectedRows(keys as number[]);
    },
    // Mostrar checkboxes para items de TODAS las páginas (no perder selección al paginar).
    preserveSelectedRowKeys: true,
    getCheckboxProps: (r) => ({
      disabled: r.po_id != null || r.status_req === "ANULADO" || r.status_req === "DESAPROBADO",
    }),
  };

  // Al elegir proveedor (a mano o prellenado al abrir el modal): fetch a
  // /api/proveedores/[id]/defaults-oc y pre-rellenar moneda, tipo_pago,
  // dias_credito, fecha_entrega y observaciones. El user puede editar después.
  // `alAbrir`: el modal recién se reseteó → los defaults del proveedor ganan
  // sobre los valores iniciales (el estado de React todavía no se actualizó).
  const aplicarProveedorOC = async (provId: number | null, alAbrir = false) => {
    setProveedorSeleccionadoId(provId);
    // Al cambiar de proveedor limpiamos los overrides — no
    // tiene sentido conservarlos si ya no es generico.
    setProveedorNombreOverride("");
    setProveedorRucOverride("");
    if (!provId) return;
    try {
      const res = await fetch(`/api/proveedores/${provId}/defaults-oc`);
      if (!res.ok) return;
      const j = await res.json();
      const d = j.defaults ?? {};
      // Solo pisar si el campo está vacío — no destruir lo que
      // el user ya editó manualmente.
      const cur = ocForm.getFieldsValue();
      const patch: Record<string, unknown> = {};
      if (d.moneda && (alAbrir || !cur.moneda)) patch.moneda = d.moneda === "SOL" || d.moneda === "PEN" ? "SOL" : "USD";
      if (d.tipo_pago && (alAbrir || tipoPagoModal == null)) setTipoPagoModal(d.tipo_pago);
      if (d.dias_credito != null && (alAbrir || diasCreditoModal == null)) setDiasCreditoModal(d.dias_credito);
      if (d.tiempo_entrega_dias != null && !cur.fecha_entrega_esperada) {
        patch.fecha_entrega_esperada = dayjs().add(d.tiempo_entrega_dias, "day");
      }
      // Observaciones sugeridas ("RUC: ... | Prov: ..."): se
      // pisan si el campo está vacío O si todavía contiene la
      // sugerencia AUTOGENERADA de un proveedor elegido antes
      // (bug OC 260261, 2026-08-25: al cambiar de proveedor
      // quedaba el RUC del anterior porque solo se llenaba con
      // el campo vacío). Texto escrito a mano no se toca.
      const esSugerenciaAuto = /^RUC: .* \| Prov: .*$/.test((cur.observaciones ?? "").trim());
      if (d.observaciones_sugeridas && (!cur.observaciones || esSugerenciaAuto)) {
        patch.observaciones = d.observaciones_sugeridas;
      }
      // Aplica IGV: el default de provider gana solo si el user
      // no lo cambió ya. aplicaIgvModal arranca true; lo
      // sobrescribimos solo si el provider dice explícitamente
      // false (proveedores exonerados de IGV).
      if (d.aplica_igv === false) setAplicaIgvModal(false);
      // Precios incluyen IGV — algunos proveedores cotizan con
      // IGV adentro. preciosConIgvModal arranca false; lo
      // ponemos true solo si el provider dice explícitamente
      // true.
      if (d.precios_incluyen_igv === true) setPreciosConIgvModal(true);
      if (Object.keys(patch).length > 0) ocForm.setFieldsValue(patch);
    } catch {
      // silencioso — el form sigue funcionando sin defaults
    }
  };

  const abrirModalOC = () => {
    if (!selectedRecords.length) {
      message.warning("Selecciona al menos un requerimiento");
      return;
    }
    // Inicializa precios editables con el precio actual de cada requerimiento
    // (0 si no tiene) y cantidades con la cantidad original. La tabla del
    // modal permite ajustar ambos antes de generar la OC.
    const precios: Record<number, number> = {};
    const cantidades: Record<number, number> = {};
    const fechas: Record<number, Dayjs | null> = {};
    const descripciones: Record<number, string> = {};
    for (const r of selectedRecords) {
      const p = Number(r.precio_unitario ?? 0);
      precios[r.id] = Number.isFinite(p) && p > 0 ? p : 0;
      const c = Number(r.cantidad ?? 0);
      cantidades[r.id] = Number.isFinite(c) ? c : 0;
      // dateOnlyLocal: fecha solo-día = medianoche UTC; dayjs() directo la corría al día anterior en Lima.
      fechas[r.id] = r.fecha_requerida ? dayjs(dateOnlyLocal(r.fecha_requerida)) : null;
      // Descripción inicial: la que va a aparecer en el PDF de la OC. Por
      // defecto = código + descripción del material (igual que el render
      // de columna antes).
      const baseDesc = `${r.material_codigo ? `${r.material_codigo} — ` : ""}${r.descripcion ?? ""}`.trim();
      descripciones[r.id] = baseDesc;
    }
    setPreciosModal(precios);
    setCantidadesModal(cantidades);
    setSaldosPendientesModal([]);
    setFechasItemsModal(fechas);
    setDescripcionesModal(descripciones);
    setItemsLibresModal([]);
    setArchivoGuiaModal(null);
    // Reset de los campos extra al abrir un modal nuevo.
    setRefPedidoModal("");
    setTipoPagoModal(null);
    setDiasCreditoModal(null);
    setAplicaIgvModal(true);
    setPreciosConIgvModal(false);
    setDescuentoModal(0);
    setOtrosModal(0);
    setOtrosSignoModal("+");
    setProveedorSeleccionadoId(null);
    setProveedorNombreOverride("");
    setProveedorRucOverride("");
    // Fecha global inicial = la del PRIMER item (misma que la per-item).
    // Antes se inicializaba a 'hoy + 15 días' sin relación con lo que
    // aparecía en la columna F. Entrega de la tabla → se veía 'F. Entrega
    // 07/07' arriba y 'Fecha entrega esperada 16/07' abajo, dos fechas
    // distintas para la misma OC. Ahora arrancan sincronizadas.
    const fechaInicial = selectedRecords[0]?.fecha_requerida
      ? dayjs(dateOnlyLocal(selectedRecords[0].fecha_requerida))
      : dayjs().add(15, "day");
    // Proveedor prellenado si toda la selección ya lo tiene y es el mismo
    // (en un SER: el de la cotización aceptada en el seguimiento, no hace
    // falta volver a elegirlo). Con proveedores distintos o sin proveedor
    // queda vacío como antes.
    const provsSel = new Set(selectedRecords.map((r) => r.proveedor_id));
    const provPrellenado = provsSel.size === 1 ? [...provsSel][0] : null;
    ocForm.setFieldsValue({
      moneda: "USD",
      fecha_entrega_esperada: fechaInicial,
      proveedor_id: provPrellenado ?? undefined,
    });
    if (provPrellenado != null) void aplicarProveedorOC(provPrellenado, true);
    setModalOpen(true);
  };

  const generarOC = async () => {
    try {
      const values = await ocForm.validateFields();

      // Validar precios del modal (todos deben ser > 0).
      const sinPrecio = selectedRecords.filter((r) => {
        const p = preciosModal[r.id] ?? 0;
        return !Number.isFinite(p) || p <= 0;
      });
      if (sinPrecio.length > 0) {
        const labels = sinPrecio.map((r) => `${r.nro_req ?? `#${r.id}`}/${r.item_req ?? "-"}`).join(", ");
        message.error(`Falta precio en ${sinPrecio.length} item(s): ${labels}`);
        return;
      }
      // Requerimientos de varias OTs: cada ítem libre necesita su OT.
      if (otsDeLaOCModal.length > 1) {
        const sinOt = itemsLibresModal.filter((i) => i.descripcion.trim() && i.cantidad > 0 && !i.ot_key);
        if (sinOt.length > 0) {
          message.error(`Esta OC junta requerimientos de ${otsDeLaOCModal.length} OTs: elegí la OT de ${sinOt.length} ítem(s) libre(s).`);
          return;
        }
      }

      setCreatingOC(true);

      // Si los precios ingresados ya incluyen IGV, dividimos por 1.18 antes
      // de persistirlos — la BD y el PDF esperan precios sin IGV. Mismo
      // comportamiento que el editor /compras/[id]/editar.
      const normalizarPrecio = (p: number): number => preciosConIgvModal
        ? Number((p / 1.18).toFixed(4))
        : p;

      // Persistir cambios de precio antes de crear la OC. Solo se PATCHean los
      // items cuyo precio del modal difiere del precio original.
      const cambios = selectedRecords.filter((r) => {
        const local = normalizarPrecio(preciosModal[r.id]);
        const orig = Number(r.precio_unitario ?? 0);
        return Math.abs(local - orig) > 0.0001;
      });
      for (const r of cambios) {
        const resP = await fetch(`/api/requerimientos/${r.id}/precio`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            precio_unitario: normalizarPrecio(preciosModal[r.id]),
            moneda: values.moneda ?? "USD",
            proveedor_id: values.proveedor_id ?? undefined,
          }),
        });
        if (!resP.ok) {
          const j = await resP.json().catch(() => ({}));
          throw new Error(j.error ?? `Error guardando precio del item ${r.nro_req ?? r.id}`);
        }
      }

      // Cantidades override: solo enviamos las que difieren de la cantidad
      // original del requerimiento (para no inflar el payload).
      const cantidadesOverride: Record<string, number> = {};
      for (const r of selectedRecords) {
        const local = cantidadesModal[r.id];
        const orig = Number(r.cantidad ?? 0);
        if (local != null && Math.abs(local - orig) > 0.0001) {
          cantidadesOverride[String(r.id)] = local;
        }
      }
      // Fechas de entrega por item: solo enviamos las que existen (no nulas).
      // El endpoint las usa para sobreescribir fecha_entrega_esperada por item.
      const fechasOverride: Record<string, string> = {};
      for (const r of selectedRecords) {
        const f = fechasItemsModal[r.id];
        if (f) fechasOverride[String(r.id)] = f.format("YYYY-MM-DD");
      }
      // Descripciones override por item: solo enviamos las que difieren de
      // la descripción base (codigo + descripcion). Persisten en
      // OTRepuesto.oc_descripcion y son las que aparecen en el PDF de la OC.
      const descripcionesOverride: Record<string, string> = {};
      for (const r of selectedRecords) {
        const local = (descripcionesModal[r.id] ?? "").trim();
        const baseDesc = `${r.material_codigo ? `${r.material_codigo} — ` : ""}${r.descripcion ?? ""}`.trim();
        if (local && local !== baseDesc) {
          descripcionesOverride[String(r.id)] = local;
        }
      }

      const res = await fetch("/api/compras/crear-oc", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          repuesto_ids: selectedRows,
          proveedor_id: values.proveedor_id,
          moneda: values.moneda,
          fecha_entrega_esperada: values.fecha_entrega_esperada
            ? (values.fecha_entrega_esperada as Dayjs).format("YYYY-MM-DD")
            : null,
          observaciones: values.observaciones,
          nombre: null,
          // Overrides opcionales del proveedor - se envian solo si el user
          // los completo. Backend los persiste en columnas dedicadas de
          // Compra y el PDF los prioriza sobre proveedor.razon_social/ruc.
          proveedor_nombre_override: proveedorNombreOverride.trim() || null,
          proveedor_ruc_override: proveedorRucOverride.trim() || null,
          // usuario: NO enviamos "Logistica" hardcodeado — el server usa el
          // getAuditUser (token.name) de la sesión y guarda el nombre REAL
          // de quien está creando. Si mandáramos "Logistica" acá, el alias
          // ELABORADOR lo convertía a "Miriam Ccanahuire" en el PDF y perdía
          // la autoría real (ej. Diego).
          // Campos extra del editor de OC (Fase 2 del refactor del modal):
          ref_pedido: refPedidoModal || null,
          tipo_pago: tipoPagoModal,
          dias_credito: tipoPagoModal === "CONTADO" ? 0 : diasCreditoModal,
          aplica_igv: aplicaIgvModal,
          descuento: descuentoModal || 0,
          otros: otrosModal || 0,
          otros_signo: otrosSignoModal,
          cantidades_override: cantidadesOverride,
          // Solo los que siguen con menos cantidad que la pedida.
          saldos_pendientes: saldosPendientesModal.filter((id) => {
            const rr = selectedRecords.find((x) => x.id === id);
            const c = cantidadesOverride[String(id)];
            return rr != null && c != null && c < Number(rr.cantidad ?? 0) - 0.0001;
          }),
          fechas_override: fechasOverride,
          descripciones_override: descripcionesOverride,
          // Items libres del editor — se persisten como OTRepuesto
          // solo_para_oc=true (no aparecen en otros listados de reqs).
          items_libres: itemsLibresModal
            .filter((i) => i.descripcion.trim() && i.cantidad > 0)
            .map((i) => ({
              codigo: i.codigo?.trim() || null,
              descripcion: i.descripcion.trim(),
              unidad_medida: i.unidad_medida || "UNIDAD",
              cantidad: i.cantidad,
              precio_unitario: normalizarPrecio(i.precio_unitario),
              fecha_entrega: i.fecha_entrega ? i.fecha_entrega.format("YYYY-MM-DD") : null,
              ...(otsDeLaOCModal.length > 1 && i.ot_key
                ? i.ot_key.startsWith("E")
                  ? { ot_id: Number(i.ot_key.slice(1)) }
                  : { orden_trabajo_interna_id: Number(i.ot_key.slice(1)) }
                : {}),
            })),
        }),
      });
      const json = await res.json();
      // mensajeErrorApi: incluye el detalle del zod ("campo: mensaje") — antes
      // solo decía "Validación" y no se sabía qué corregir.
      if (!res.ok) throw new Error(mensajeErrorApi(json, "Error al crear OC"));

      // Subir guía de remisión (opcional). Si el user adjuntó un archivo,
      // ahora que tenemos compra_id lo subimos a R2 y lo registramos.
      // Si la subida falla NO revertimos la OC (ya está creada); avisamos
      // y el user puede subirla después desde /compras.
      const nuevaCompraId = json.compra?.id;
      if (archivoGuiaModal && nuevaCompraId) {
        try {
          const meta = await uploadToR2({
            file: archivoGuiaModal,
            uploadUrlEndpoint: `/api/compras/${nuevaCompraId}/guia/upload-url?tipo=guia`,
          });
          const resAdj = await fetch(`/api/compras/${nuevaCompraId}/adjuntos`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ tipo: "guia", ...meta }),
          });
          if (!resAdj.ok) throw new Error("No se pudo registrar la guía en el sistema");
          message.success(`OC ${json.compra?.numero_po} creada con guía adjunta`);
        } catch (errGuia) {
          message.warning(
            `OC ${json.compra?.numero_po} creada, pero falló la subida de la guía: ${errGuia instanceof Error ? errGuia.message : "error desconocido"}. Subila desde /compras.`,
          );
        }
      } else {
        message.success(`OC ${json.compra?.numero_po} creada con éxito`);
      }
      // Servicios externos: la OC es la cotización aceptada → el seguimiento
      // se creó/aceptó solo; queda registrar la llegada cuando vuelva.
      const segCreados = Number(json.seguimientos_creados ?? 0);
      const cotAceptadas = Number(json.cotizaciones_aceptadas ?? 0);
      if (segCreados > 0 || cotAceptadas > 0) {
        message.info(
          `${segCreados > 0 ? `Seguimiento creado para ${segCreados} servicio(s) con cotización aceptada. ` : ""}` +
          `${cotAceptadas > 0 ? `Cotización aceptada en ${cotAceptadas} servicio(s). ` : ""}` +
          "Quedan Incompletos hasta registrar la llegada.",
          6,
        );
      }

      setModalOpen(false);
      setSelectedRows([]);
      setArchivoGuiaModal(null);
      await fetchData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Error desconocido";
      if (!msg.includes("validation")) message.error(msg);
    } finally {
      setCreatingOC(false);
    }
  };

  // ── Consumir de OC Almacén Abierto ─────────────────────────────────
  // Abre el modal y carga las OCs activas. Pre-selecciona la primera (si hay).
  const abrirModalAbierta = async () => {
    if (selectedRows.length === 0) {
      message.warning("Seleccioná items primero.");
      return;
    }
    setModalAbiertaOpen(true);
    setLoadingAbiertas(true);
    setOcAbiertaSel(null);
    setComentariosAbierta("");
    try {
      const res = await fetch("/api/compras/almacen-abierto");
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? "Error al cargar OCs abiertas");
      const list: OCAbierta[] = j.data ?? [];
      setOcsAbiertas(list);
      if (list.length === 1) setOcAbiertaSel(list[0].id);
    } catch (e) {
      message.error(e instanceof Error ? e.message : "Error");
    } finally {
      setLoadingAbiertas(false);
    }
  };

  // Para cada req seleccionado, calcula su match contra la OC abierta elegida.
  // Devuelve { req, detalle, stockOk, error? } por cada item.
  const matchReqsConOCAbierta = (oc: OCAbierta | undefined) => {
    if (!oc) return [];
    const seleccionados = selectedRecords;
    // Stock pendiente por detalle (mutado a medida que asignamos para que
    // múltiples reqs del mismo material no compitan por el mismo stock).
    const stockRestante = new Map<number, number>();
    for (const it of oc.items) stockRestante.set(it.detalle_id, it.stock_disponible);

    return seleccionados.map((r) => {
      // Skip si el req no tiene material o ya está en OC o anulado
      if (r.po_id != null) {
        return { req: r, detalle: null, error: "Ya tiene OC asignada", cantidadAConsumir: 0 };
      }
      if (r.status_req === "ANULADO" || r.status_req === "DESAPROBADO") {
        return { req: r, detalle: null, error: `Status ${r.status_req}`, cantidadAConsumir: 0 };
      }
      if (r.material_id == null && !r.np) {
        return { req: r, detalle: null, error: "Item free (sin material ni NP) — no aplica", cantidadAConsumir: 0 };
      }
      // Match por NP (Número de parte) — el usuario solo ve el NP en el
      // sistema. Los material_id pueden no coincidir porque la OC abierta
      // suele importarse con materiales nuevos. Como fallback aceptamos
      // match por material_id (si ambos lados tienen el mismo).
      //
      // Normalización LAXA: case-insensitive, colapsa cualquier separador
      // (guión, punto, slash, underscore, espacio múltiple) a un único
      // espacio. Así "58B-32-00919" ≡ "58B 32 00919" ≡ "58b.32.00919".
      // Los DÍGITOS sí importan — no tratamos similares (00910 vs 00919)
      // como iguales para no encubrir typos de materiales distintos.
      const normalizaNp = (s: string | null | undefined) =>
        (s ?? "")
          .trim()
          .toLowerCase()
          .replace(/[-_./\\]+/g, " ")
          .replace(/\s+/g, " ")
          .trim();
      const npReq = normalizaNp(r.np);
      const det = oc.items.find((it) => {
        const npDet = normalizaNp(it.np);
        if (npReq && npDet && npReq === npDet) return true;
        if (r.material_id != null && it.material_id === r.material_id) return true;
        return false;
      });
      if (!det) {
        // Cuando no hay match, buscamos el NP más parecido del OC vía
        // Levenshtein y lo sugerimos en el error. Si la distancia es ≤4,
        // probablemente es un typo (ej. un dígito mal) y el user puede
        // corregir el material del req o el del OC en lugar de adivinar.
        const dist = (a: string, b: string): number => {
          if (a.length === 0) return b.length;
          if (b.length === 0) return a.length;
          const m: number[][] = Array.from({ length: a.length + 1 }, () =>
            new Array(b.length + 1).fill(0),
          );
          for (let i = 0; i <= a.length; i++) m[i][0] = i;
          for (let j = 0; j <= b.length; j++) m[0][j] = j;
          for (let i = 1; i <= a.length; i++) {
            for (let j = 1; j <= b.length; j++) {
              m[i][j] = a[i - 1] === b[j - 1]
                ? m[i - 1][j - 1]
                : 1 + Math.min(m[i - 1][j - 1], m[i - 1][j], m[i][j - 1]);
            }
          }
          return m[a.length][b.length];
        };
        let mejor: { np: string | null; d: number } | null = null;
        if (npReq) {
          for (const it of oc.items) {
            const npDet = normalizaNp(it.np);
            if (!npDet) continue;
            const d = dist(npReq, npDet);
            if (mejor == null || d < mejor.d) mejor = { np: it.np, d };
          }
        }
        const sugerencia =
          mejor && mejor.np && mejor.d > 0 && mejor.d <= 4
            ? ` — el más parecido es "${mejor.np}" (revisá si hay un typo)`
            : "";
        return {
          req: r,
          detalle: null,
          error: `NP "${r.np ?? "—"}" no figura en esta OC abierta${sugerencia}`,
          cantidadAConsumir: 0,
        };
      }
      // La cantidad de la OC abierta es REFERENCIAL (logística, 2026-12-15):
      // se consume el pedido completo aunque supere lo estimado; solo se avisa.
      const pedido = Number(r.cantidad);
      const disponible = stockRestante.get(det.detalle_id) ?? 0;
      stockRestante.set(det.detalle_id, Math.max(0, disponible - pedido));
      const aviso = pedido > disponible
        ? `Supera la cantidad referencial (quedaban ${disponible})`
        : null;
      return { req: r, detalle: det, error: null, aviso, cantidadAConsumir: pedido };
    });
  };

  const confirmarConsumirAbierta = async () => {
    if (!ocAbiertaSel) {
      message.warning("Elegí una OC abierta.");
      return;
    }
    const oc = ocsAbiertas.find((o) => o.id === ocAbiertaSel);
    if (!oc) return;
    const matches = matchReqsConOCAbierta(oc);
    const validos = matches.filter((m) => m.detalle && m.cantidadAConsumir > 0 && !m.error);
    if (validos.length === 0) {
      message.warning("Ningún item seleccionado puede consumirse de esta OC.");
      return;
    }
    setConsumiendoAbierta(true);
    try {
      const res = await fetch(`/api/compras/${ocAbiertaSel}/consumir-almacen-abierto`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: validos.map((m) => ({
            requerimiento_id: m.req.id,
            detalle_compra_id: m.detalle!.detalle_id,
            cantidad: m.cantidadAConsumir,
          })),
          comentarios: comentariosAbierta || null,
        }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? "Error al consumir");
      const partes: string[] = [];
      if (j.ok?.length) partes.push(`${j.ok.length} item(s) consumido(s)`);
      if (j.errores?.length) partes.push(`${j.errores.length} error(es)`);
      message[j.errores?.length ? "warning" : "success"](partes.join(", "));
      setModalAbiertaOpen(false);
      setSelectedRows([]);
      await fetchData();
    } catch (e) {
      message.error(e instanceof Error ? e.message : "Error");
    } finally {
      setConsumiendoAbierta(false);
    }
  };

  // ── Dividir requerimiento ──
  const abrirModalDividir = (r: Requerimiento) => {
    const cant = Number(r.cantidad);
    if (cant < 2) {
      message.warning("Solo se pueden dividir items con cantidad >= 2");
      return;
    }
    if (r.po_id != null) {
      message.warning("No se puede dividir un item con OC asignada");
      return;
    }
    // Dividir por defecto en dos partes iguales (o 1-resto si no divide exacto)
    const p1 = Math.floor(cant / 2);
    const p2 = cant - p1;
    setPartesDividir([p1, p2]);
    setModalDividir(r);
  };

  const cerrarModalDividir = () => {
    setModalDividir(null);
    setPartesDividir([]);
  };

  // ── Consumir de almacén ──
  // Abre un modal para que el operario elija la zona + posición física del
  // almacén donde se ubica el material. La SALIDA y el cambio de estado del
  // req (a CONSUMIDO_ALMACEN) se ejecutan en la confirmación del modal.
  const abrirModalConsumir = (r: Requerimiento) => {
    setModalConsumir(r);
    setConsumirZonaId(null);
    setConsumirPosicionId(null);
    setConsumirCantidad(r.cantidad);
    setConsumirObs("");
  };
  const confirmarConsumirDeAlmacen = async () => {
    if (!modalConsumir || consumirZonaId == null) return;
    setConsumiendo(true);
    try {
      const res = await fetch(`/api/requerimientos/${modalConsumir.id}/consumir-de-almacen`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          almacen_zona_id: consumirZonaId,
          almacen_posicion_id: consumirPosicionId ?? undefined,
          cantidad: consumirCantidad ?? undefined,
          observacion: consumirObs.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Error al consumir de almacén");
      message.success(json.message || "Consumido de almacén");
      setModalConsumir(null);
      await fetchData();
    } catch (err: unknown) {
      message.error(err instanceof Error ? err.message : "Error al consumir de almacén");
    } finally {
      setConsumiendo(false);
    }
  };

  // ── Vincular material a un req que se creó como CAD o sin material ──
  const abrirModalVincular = async (r: Requerimiento) => {
    setModalVincular(r);
    // Si el backend detectó un match probable, preseleccionamos ese material
    // en el Select — el usuario solo tiene que confirmar. Ejemplo típico:
    // req CAD "Lainas, ED3755" → match auto con material 001149 (NP=ED3755).
    setMaterialIdAVincular(r.match_sugerido?.material_id ?? null);
    // Fetch del catálogo bajo demanda. /api/materiales devuelve la lista
    // paginada — usamos limit alto porque el Select hace búsqueda client-side.
    try {
      const res = await fetch("/api/materiales?limit=10000");
      const j = await res.json();
      setMaterialesVincular(
        (j.data ?? []).map((m: { material_id: number; codigo: string; descripcion?: string | null; np?: string | null }) => ({
          material_id: m.material_id,
          codigo: m.codigo,
          descripcion: m.descripcion ?? "",
          np: m.np ?? null,
        })),
      );
    } catch {
      message.error("Error cargando catálogo de materiales");
    }
  };
  const confirmarVincular = async () => {
    if (!modalVincular || materialIdAVincular == null) return;
    setVinculando(true);
    try {
      const res = await fetch(`/api/requerimientos/${modalVincular.id}/vincular-material`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ material_id: materialIdAVincular }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Error al vincular");
      message.success(json.message || "Material vinculado");
      setModalVincular(null);
      await fetchData();
    } catch (err: unknown) {
      message.error(err instanceof Error ? err.message : "Error al vincular");
    } finally {
      setVinculando(false);
    }
  };

  // ── Caja chica ──
  // Cierra el req como pagado con efectivo del fondo fijo. NO crea OC, NO
  // toca stock, NO pasa por despacho — marca ENTREGADO inmediatamente.
  const abrirModalCajaChica = (r: Requerimiento) => {
    setModalCajaChica(r);
    setCajaMonto(typeof r.precio_unitario === "number" ? r.precio_unitario : (r.precio_unitario != null ? Number(r.precio_unitario) : null));
    setCajaMoneda(r.moneda || "SOL");
    setCajaProveedor("");
    setCajaComprobante("");
    setCajaObs("");
  };
  const confirmarCajaChica = async () => {
    if (!modalCajaChica) return;
    // Monto obligatorio: caja chica registra un gasto real con efectivo —
    // sin precio no hay forma de cuadrar la liquidación. Validación dura
    // antes de llamar al backend (el botón también está deshabilitado pero
    // doble guard por si acaso).
    if (cajaMonto == null || !(cajaMonto > 0)) {
      message.error("El monto unitario es obligatorio y debe ser mayor a 0.");
      return;
    }
    setPagandoCaja(true);
    try {
      const res = await fetch(`/api/requerimientos/${modalCajaChica.id}/consumir-caja-chica`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          monto_unitario: cajaMonto,
          moneda: cajaMoneda || undefined,
          proveedor: cajaProveedor.trim() || undefined,
          comprobante: cajaComprobante.trim() || undefined,
          observacion: cajaObs.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Error al pagar con caja chica");
      message.success(json.message || "Pagado con caja chica");
      setModalCajaChica(null);
      await fetchData();
    } catch (err: unknown) {
      message.error(err instanceof Error ? err.message : "Error al pagar con caja chica");
    } finally {
      setPagandoCaja(false);
    }
  };

  const abrirCajaChicaLote = (items: Requerimiento[]) => {
    setCajaLote(items);
    setCajaMontos(Object.fromEntries(items.map((r) => [
      r.id,
      r.precio_unitario != null && Number(r.precio_unitario) > 0 ? Number(r.precio_unitario) : null,
    ])));
    setCajaMoneda(items[0]?.moneda || "SOL");
    setCajaProveedor("");
    setCajaComprobante("");
    setCajaObs("");
  };
  const cajaLoteCompleto = !!cajaLote && cajaLote.every((r) => (cajaMontos[r.id] ?? 0) > 0);
  const confirmarCajaChicaLote = async () => {
    if (!cajaLote) return;
    if (!cajaLoteCompleto) {
      message.error("Todos los items necesitan monto unitario mayor a 0.");
      return;
    }
    setPagandoCaja(true);
    let ok = 0;
    const errores: string[] = [];
    try {
      for (const r of cajaLote) {
        const res = await fetch(`/api/requerimientos/${r.id}/consumir-caja-chica`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            monto_unitario: cajaMontos[r.id],
            moneda: cajaMoneda || undefined,
            proveedor: cajaProveedor.trim() || undefined,
            comprobante: cajaComprobante.trim() || undefined,
            observacion: cajaObs.trim() || undefined,
          }),
        });
        if (res.ok) ok++;
        else {
          const json = await res.json().catch(() => null);
          errores.push(`${r.nro_req ?? "?"}/${r.item_req ?? "?"}: ${json?.error ?? "error"}`);
        }
      }
      if (ok > 0) message.success(`${ok} requerimiento(s) pagado(s) con caja chica.`);
      if (errores.length > 0) message.warning(`${errores.length} con error — ${errores.slice(0, 3).join(" · ")}${errores.length > 3 ? "…" : ""}`);
      setCajaLote(null);
      setSelectedRows([]);
      await fetchData();
    } finally {
      setPagandoCaja(false);
    }
  };

  // ── Acciones del flujo de aprobación ──
  const enviarAAprobacion = async (r: Requerimiento) => {
    try {
      const res = await fetch(`/api/requerimientos/${r.id}/enviar-a-aprobacion`, { method: "POST" });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || "Error al enviar a aprobación");
      message.success(`${r.nro_req ?? "Item"} enviado a aprobación`);
      await fetchData();
    } catch (err: unknown) {
      message.error(err instanceof Error ? err.message : "Error");
    }
  };

  // Helper genérico: pide texto OPCIONAL en un modal y ejecuta la acción.
  // Reduce duplicación entre aprobar / desaprobar / anular. El user puede
  // dejar el campo vacío y la acción se ejecuta igual.
  function pedirMotivoYEjecutar(opts: {
    titulo: string;
    okText: string;
    danger?: boolean;
    campoLabel: string;
    placeholder: string;
    bodyKey: "comentario" | "motivo";
    url: string;
    successMsg: string;
    // true = el texto es OBLIGATORIO (el modal no cierra sin él). Lo usa
    // "Devolver a revisión": sin motivo la devolución no le sirve a nadie.
    requerido?: boolean;
  }) {
    let texto = "";
    Modal.confirm({
      title: opts.titulo,
      content: (
        <div style={{ marginTop: 8 }}>
          <Text style={{ fontSize: 12 }}>
            {opts.campoLabel}{" "}

          </Text>
          <Input.TextArea
            rows={3}
            placeholder={opts.placeholder}
            onChange={(e) => { texto = e.target.value; }}
            style={{ marginTop: 8 }}
            maxLength={500}
            showCount
          />
        </div>
      ),
      okText: opts.okText,
      okButtonProps: opts.danger ? { danger: true } : undefined,
      cancelText: "Cancelar",
      width: modalWidth(screens, 460),
      onOk: async () => {
        const txt = texto.trim();
        if (opts.requerido && txt.length < 5) {
          message.warning("El motivo es obligatorio (mínimo 5 caracteres).");
          throw new Error("motivo requerido"); // mantiene el modal abierto
        }
        try {
          const res = await fetch(opts.url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ [opts.bodyKey]: txt || null }),
          });
          const json = await res.json().catch(() => null);
          if (!res.ok) throw new Error(json?.error || "Error");
          message.success(opts.successMsg);
          await fetchData();
        } catch (err: unknown) {
          message.error(err instanceof Error ? err.message : "Error");
          throw err;
        }
      },
    });
  }

  const aprobarItem = (r: Requerimiento) => pedirMotivoYEjecutar({
    titulo: `Aprobar ${r.nro_req ?? "requerimiento"}`,
    okText: "Aprobar",
    campoLabel: "Comentario / recomendación",
    placeholder: "Ej. priorizar compra antes del 15",
    bodyKey: "comentario",
    url: `/api/requerimientos/${r.id}/aprobar`,
    successMsg: `${r.nro_req ?? "Item"} aprobado`,
  });

  // "Devolver a revisión" (logística): un req APROBADO que está mal pedido o
  // mal aprobado sale de la cola de compras (→ OBSERVADO) con motivo
  // obligatorio; se notifica al solicitante y al aprobador. Para volver al
  // circuito hay que corregirlo y reenviarlo a aprobación.
  const observarItem = (r: Requerimiento) => pedirMotivoYEjecutar({
    titulo: `Devolver a revisión ${r.nro_req ?? "requerimiento"}`,
    okText: "Devolver a revisión",
    danger: true,
    campoLabel: "Motivo (obligatorio — le llega al solicitante y al aprobador)",
    placeholder: "Ej. código de material errado / cantidad no corresponde / pedido duplicado",
    bodyKey: "motivo",
    requerido: true,
    url: `/api/requerimientos/${r.id}/observar`,
    successMsg: `${r.nro_req ?? "Item"} devuelto a revisión`,
  });

  // Versión MASIVA de "Devolver a revisión": aplica el mismo motivo a todos
  // los seleccionados elegibles (APROBADO sin OC). Espejo del patrón de
  // "Crear OC (N)" — pedido 2026-08-27.
  const observarSeleccionados = () => {
    const items = selectedRecords.filter(
      (r) => r.status_req === "APROBADO" && r.po_id == null && !r.nro_oc,
    );
    if (items.length === 0) return;
    let motivo = "";
    Modal.confirm({
      title: `Devolver a revisión ${items.length} requerimiento(s)`,
      content: (
        <div style={{ marginTop: 8 }}>
          <Text style={{ fontSize: 12 }}>
            Motivo (obligatorio — se aplica a TODOS los items del lote y le
            llega al solicitante y al aprobador de cada uno)
          </Text>
          <Input.TextArea
            rows={3}
            placeholder="Ej. pedidos duplicados / cantidades no corresponden"
            onChange={(e) => { motivo = e.target.value; }}
            style={{ marginTop: 8 }}
            maxLength={500}
            showCount
          />
        </div>
      ),
      okText: `Devolver ${items.length} a revisión`,
      okButtonProps: { danger: true },
      cancelText: "Cancelar",
      width: modalWidth(screens, 480),
      onOk: async () => {
        const txt = motivo.trim();
        if (txt.length < 5) {
          message.warning("El motivo es obligatorio (mínimo 5 caracteres).");
          throw new Error("motivo requerido"); // mantiene el modal abierto
        }
        let ok = 0, errs = 0;
        for (const it of items) {
          const res = await fetch(`/api/requerimientos/${it.id}/observar`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ motivo: txt }),
          });
          if (res.ok) ok++; else errs++;
        }
        if (ok > 0) message.success(`${ok} requerimiento(s) devuelto(s) a revisión.`);
        if (errs > 0) message.warning(`${errs} con error.`);
        setSelectedRows([]);
        await fetchData();
      },
    });
  };

  // Anulación MASIVA (logística/admin, 2026-11-10): APROBADOS/en trámite sin OC.
  const anularSeleccionados = () => {
    const items = selectedRecords.filter(
      (r) => r.status_req !== "ANULADO" && r.status_req !== "DESAPROBADO" && r.po_id == null && !r.nro_oc,
    );
    if (items.length === 0) return;
    let motivo = "";
    Modal.confirm({
      title: `Anular ${items.length} requerimiento(s)`,
      content: (
        <div style={{ marginTop: 8 }}>
          <Text style={{ fontSize: 12 }}>Motivo (obligatorio, queda en el historial de cada OT). La anulación no se deshace.</Text>
          <Input.TextArea
            rows={3}
            placeholder="Ej. ya no aplica / pedido duplicado"
            onChange={(e) => { motivo = e.target.value; }}
            style={{ marginTop: 8 }}
            maxLength={500}
            showCount
          />
        </div>
      ),
      okText: `Anular ${items.length}`,
      okButtonProps: { danger: true },
      cancelText: "Cancelar",
      width: modalWidth(screens, 480),
      onOk: async () => {
        const txt = motivo.trim();
        if (txt.length < 5) {
          message.warning("El motivo es obligatorio (mínimo 5 caracteres).");
          throw new Error("motivo requerido");
        }
        let ok = 0, errs = 0;
        for (const it of items) {
          const res = await fetch(`/api/requerimientos/${it.id}/anular`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ motivo: txt }),
          });
          if (res.ok) ok++; else errs++;
        }
        if (ok > 0) message.success(`${ok} requerimiento(s) anulado(s).`);
        if (errs > 0) message.warning(`${errs} con error.`);
        setSelectedRows([]);
        await fetchData();
      },
    });
  };

  const desaprobarItem = (r: Requerimiento) => pedirMotivoYEjecutar({
    titulo: `Desaprobar ${r.nro_req ?? "requerimiento"}`,
    okText: "Desaprobar",
    danger: true,
    campoLabel: "Motivo",
    placeholder: "Ej. falta cotización del proveedor",
    bodyKey: "motivo",
    url: `/api/requerimientos/${r.id}/desaprobar`,
    successMsg: `${r.nro_req ?? "Item"} desaprobado`,
  });

  const anularItem = (r: Requerimiento) => pedirMotivoYEjecutar({
    titulo: `Anular ${r.nro_req ?? "requerimiento"}`,
    okText: "Anular",
    danger: true,
    campoLabel: "Motivo",
    placeholder: "Ej. ya no aplica, cambio de scope",
    bodyKey: "motivo",
    url: `/api/requerimientos/${r.id}/anular`,
    successMsg: `${r.nro_req ?? "Item"} anulado`,
  });

  const eliminarItem = async (r: Requerimiento) => {
    try {
      const res = await fetch(`/api/requerimientos/${r.id}`, { method: "DELETE" });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || "Error al eliminar");
      message.success(`${r.nro_req ?? "Item"} eliminado`);
      await fetchData();
    } catch (err: unknown) {
      message.error(err instanceof Error ? err.message : "Error al eliminar");
    }
  };

  const sugerenciaDividir = (cantidad: number): number[][] => {
    // Ej para 4: [[1,1,1,1], [1,3], [2,2]]
    const sugs: number[][] = [];
    const c = Math.floor(cantidad);
    if (c < 2) return [];
    // 1+1+...+1
    sugs.push(Array(c).fill(1));
    // Mitad-mitad si es par
    if (c % 2 === 0 && c >= 4) sugs.push([c / 2, c / 2]);
    // 1 vs resto
    if (c >= 3) sugs.push([1, c - 1]);
    // 2 vs resto
    if (c >= 4) sugs.push([2, c - 2]);
    // Eliminar duplicados
    const unique: number[][] = [];
    const seen = new Set<string>();
    for (const s of sugs) {
      const k = [...s].sort((a, b) => a - b).join(",");
      if (!seen.has(k)) { seen.add(k); unique.push(s); }
    }
    return unique;
  };

  const ejecutarDividir = async () => {
    if (!modalDividir) return;
    const cantOriginal = Number(modalDividir.cantidad);
    const suma = partesDividir.reduce((s, p) => s + Number(p || 0), 0);
    if (suma > cantOriginal) {
      message.error(`La suma (${suma}) no puede superar la cantidad original (${cantOriginal})`);
      return;
    }
    if (partesDividir.some((p) => !p || p <= 0)) {
      message.error("Todas las partes deben ser mayores a 0");
      return;
    }
    if (partesDividir.length < 2) {
      message.error("Debes tener al menos 2 partes");
      return;
    }
    try {
      setDividiendo(true);
      const res = await fetch(`/api/requerimientos/${modalDividir.id}/dividir`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ partes: partesDividir }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Error al dividir");
      message.success(json.message || "Requerimiento dividido");
      cerrarModalDividir();
      await fetchData();
    } catch (err: unknown) {
      message.error(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setDividiendo(false);
    }
  };

  // ── Helpers para filtros tipo Excel ──
  // Opciones de los filtros de columna = solo lo que está en la lista
  // (pestaña, tipo, búsqueda y chips ya aplicados), no todo lo cargado
  // (pedido 2026-12-22: el filtro de OT mostraba OTs que no estaban).
  const obtenerValoresUnicos = (campo: keyof Requerimiento): Array<{ text: string; value: string }> => {
    const set = new Set<string>();
    filteredData.forEach((r) => {
      const v = r[campo];
      if (v !== null && v !== undefined && v !== "") set.add(String(v));
    });
    return [...set].sort().map((v) => ({ text: v, value: v }));
  };

  // Popover con info detallada de la fila
  const popoverContent = (r: Requerimiento) => (
    <div style={{ maxWidth: 380, fontSize: 12 }}>
      <div style={{ fontWeight: 600, color: brand.navy, marginBottom: 6 }}>
        {r.material_nombre || r.descripcion || "Sin descripcion"}
      </div>
      <Row gutter={[8, 4]}>
        <Col span={12}><Text type="secondary">OT:</Text> <b>{r.numero_ot || "-"}</b></Col>
        <Col span={12}><Text type="secondary">REQ/Item:</Text> <b>{r.nro_req}/{r.item_req}</b></Col>
        <Col span={12}><Text type="secondary">Código:</Text> <b>{r.material_codigo || "-"}</b></Col>
        <Col span={12}><Text type="secondary">Tipo:</Text> <b>{r.tipo_codigo || "MAC"}</b></Col>
        <Col span={12}><Text type="secondary">Cant:</Text> <b>{r.cantidad} {r.unidad_medida || ""}</b></Col>
        <Col span={12}><Text type="secondary">Fabricante:</Text> <b>{r.fabricante_codigo || "-"}</b></Col>
        <Col span={12}><Text type="secondary">Moneda:</Text> <b>{r.moneda || "USD"}</b></Col>
        {r.material_id != null && (
          <Col span={12}>
            {/* Stock LIBRE: el físico menos lo reservado a otras OTs. */}
            <Text type="secondary">Stock libre:</Text>{" "}
            <b style={{ color: (r.stock_libre ?? 0) > 0 ? "#52c41a" : "#ff4d4f" }}>
              {r.stock_libre ?? 0}
            </b>
            {(r.stock_reservado ?? 0) > 0 && (
              <Text type="secondary" style={{ fontSize: 11 }}>
                {" "}(de {r.stock_actual ?? 0}, {r.stock_reservado} reservados)
              </Text>
            )}
          </Col>
        )}
        <Col span={r.material_id != null ? 12 : 24}>
          {/* Dónde ir a buscarlo físicamente. */}
          <Text type="secondary">Ubicación:</Text>{" "}
          {r.ubicacion_almacen ? (
            <>
              <b style={{ color: brand.navy }}>{r.ubicacion_almacen}</b>{" "}
              <Text type="secondary" style={{ fontSize: 11 }}>
                {r.ubicacion_origen === "req" ? "(zona/celda de este req)" : "(almacén de stock)"}
              </Text>
            </>
          ) : (r.stock_libre ?? 0) > 0 ? (
            <Text type="secondary">sin ubicación registrada</Text>
          ) : (
            <Text type="secondary">-</Text>
          )}
        </Col>
        <Col span={12}>
          <Text type="secondary">P. Unit:</Text>{" "}
          <b>{r.precio_efectivo != null ? r.precio_efectivo.toFixed(2) : "-"}</b>
          {r.precio_oc != null && r.precio_unitario != null && Math.abs(r.precio_oc - r.precio_unitario) > 0.0001 && (
            <Text type="secondary" style={{ fontSize: 11 }}> (pedido a {r.precio_unitario.toFixed(2)})</Text>
          )}
        </Col>
        <Col span={12}>
          <Text type="secondary">Subtotal:</Text>{" "}
          <b>{r.precio_efectivo ? (r.precio_efectivo * r.cantidad_efectiva).toFixed(2) : "-"}</b>
        </Col>
        <Col span={24}><Text type="secondary">Cliente:</Text> {r.cliente_nombre || "-"}</Col>
        <Col span={24}><Text type="secondary">Proveedor:</Text> {r.proveedor_nombre || "-"}</Col>
        <Col span={12}><Text type="secondary">F. Solicitud:</Text> {r.fecha_solicitud ? formatDateOnly(r.fecha_solicitud) : "-"}</Col>
        <Col span={12}><Text type="secondary">F. Requerida:</Text> {r.fecha_requerida ? formatDateOnly(r.fecha_requerida) : "-"}</Col>
      </Row>
      {r.observaciones && (
        <>
          <Divider style={{ margin: "8px 0" }} />
          <Text type="secondary" style={{ fontSize: 11 }}>Observaciones:</Text>
          <div style={{ fontSize: 11 }}>{r.observaciones}</div>
        </>
      )}
      {r.adjuntos && r.adjuntos.length > 0 && (
        <>
          <Divider style={{ margin: "8px 0" }} />
          <Text type="secondary" style={{ fontSize: 11 }}>Adjuntos ({r.adjuntos.length}):</Text>
          <div style={{ marginTop: 4 }}>
            <Space size={4} wrap>
              {r.adjuntos.map((a) => (
                <Tag key={a.id} style={{ fontSize: 10, margin: 0 }}>
                  <R2FileLink resource="req-adjunto" resourceId={a.id} r2Key={a.r2_key}>
                    📎 {a.nombre_archivo} ({(a.tamano / 1024).toFixed(1)} KB)
                  </R2FileLink>
                </Tag>
              ))}
            </Space>
          </div>
        </>
      )}
      <Divider style={{ margin: "8px 0" }} />
      <Space size={4} wrap>
        {r.numero_po && <Tag color="blue">OC: {r.numero_po}</Tag>}
        {r.status_oc && <Tag color={ocColor[r.status_oc] || "default"}>OC: {r.status_oc_label || r.status_oc}</Tag>}
        {r.status_req && <Tag color={reqColor[r.status_req] || "default"}>{r.status_req_label || r.status_req}</Tag>}
      </Space>
    </div>
  );

  const columns: ColumnsType<Requerimiento> = [
    numeracionColumn<Requerimiento>(),
    {
      key: "numero_ot",
      title: "OT",
      dataIndex: "numero_ot",
      width: 120,
      filters: obtenerValoresUnicos("numero_ot"),
      filterSearch: true,
      onFilter: (value, r) => r.numero_ot === value,
      render: (v) => (v ? <Tag color={brand.navy}>{v}</Tag> : "-"),
    },
    {
      // Cliente de la OT — el user pidió tenerlo visible y poder fijarlo en
      // la lista de columnas. Lo movimos junto a OT para que aparezca arriba
      // del dropdown y sea fácil de pinear/visualizar.
      key: "cliente_nombre",
      title: "Cliente",
      dataIndex: "cliente_nombre",
      width: 160,
      ellipsis: true,
      filters: obtenerValoresUnicos("cliente_nombre"),
      filterSearch: true,
      onFilter: (value, r) => r.cliente_nombre === value,
      render: (v: string | null) =>
        v ? <Tag color="purple" style={{ margin: 0, maxWidth: 150, overflow: "hidden", textOverflow: "ellipsis" }}>📍 {v}</Tag>
          : <Text type="secondary">—</Text>,
    },
    {
      key: "descripcion_ot",
      title: "Descripción OT",
      dataIndex: "descripcion_ot",
      width: 220,
      ellipsis: true,
      filters: obtenerValoresUnicos("descripcion_ot"),
      filterSearch: true,
      onFilter: (value, r) => r.descripcion_ot === value,
      sorter: (a, b) => (a.descripcion_ot ?? "").localeCompare(b.descripcion_ot ?? ""),
      render: (v: string | null) => v ?? <span style={{ color: "#bbb" }}>—</span>,
    },
    {
      key: "flota",
      title: "Flota",
      dataIndex: "flota",
      width: 130,
      ellipsis: true,
      filters: obtenerValoresUnicos("flota"),
      filterSearch: true,
      onFilter: (value, r) => r.flota === value,
      sorter: (a, b) => (a.flota ?? "").localeCompare(b.flota ?? ""),
      render: (v: string | null) => v
        ? <Tag color="geekblue" style={{ margin: 0 }}>{v}</Tag>
        : <span style={{ color: "#bbb" }}>—</span>,
    },
    {
      key: "status_req",
      title: "Estado REQ",
      dataIndex: "status_req",
      width: 120,
      filters: [
        { text: "Sin aprobación", value: "SIN_APROBACION" },
        { text: "Aprobado", value: "APROBADO" },
        { text: "Observado", value: "OBSERVADO" },
        { text: "Desaprobado", value: "DESAPROBADO" },
        { text: "Anulado", value: "ANULADO" },
      ],
      onFilter: (value, r) => (r.status_req ?? "SIN_APROBACION") === value,
      render: (_: unknown, r: Requerimiento) => {
        const code = r.status_req ?? "SIN_APROBACION";
        return <Tag color={reqColor[code] || "default"}>{r.status_req_label || code}</Tag>;
      },
    },
    {
      // Antigüedad de lo aprobado que sigue sin comprarse: días desde la
      // aprobación para reqs APROBADOS sin OC ni cierre. Semáforo:
      // gris ≤7, amarillo 8-15, rojo >15 (pedido 2026-08-27).
      key: "dias_sin_oc",
      title: "Días s/OC",
      width: 95,
      align: "center",
      sorter: (a, b) => (diasAprobadoSinOC(a) ?? -1) - (diasAprobadoSinOC(b) ?? -1),
      render: (_: unknown, r: Requerimiento) => {
        const d = diasAprobadoSinOC(r);
        if (d == null) return "-";
        const color = d > 15 ? "error" : d > 7 ? "warning" : "default";
        return (
          <Tooltip title={`Aprobado hace ${d} día(s) y todavía sin OC ni consumo de almacén`}>
            <Tag color={color} style={{ margin: 0, fontWeight: d > 15 ? 700 : 400 }}>{d}d</Tag>
          </Tooltip>
        );
      },
    },
    {
      key: "nro_oc",
      title: "Nro OC",
      dataIndex: "numero_po",
      width: 120,
      filters: obtenerValoresUnicos("numero_po"),
      filterSearch: true,
      onFilter: (value, r) => r.numero_po === value,
      // El tag muestra el número de OC y al hover se ve quién la aceptó +
      // comentario (si dejó alguno al aceptar).
      render: (v: string | null, r: Requerimiento) => {
        if (!v) return "-";
        const hay = r.oc_usuario_aprueba || r.oc_comentario_aprobacion;
        if (!hay) return <Tag color="blue">{v}</Tag>;
        return (
          <Tooltip
            title={
              <div style={{ maxWidth: 320 }}>
                {r.oc_usuario_aprueba && <div><b>Aceptada por:</b> {r.oc_usuario_aprueba}</div>}
                {r.oc_comentario_aprobacion && (
                  <div style={{ marginTop: 4, paddingTop: 4, borderTop: "1px solid rgba(255,255,255,0.2)", whiteSpace: "pre-wrap" }}>
                    <b>Comentario:</b> {r.oc_comentario_aprobacion}
                  </div>
                )}
              </div>
            }
          >
            <Tag color="blue" style={{ cursor: "help" }}>{v}</Tag>
          </Tooltip>
        );
      },
    },
    {
      key: "coment_creacion",
      title: "Coment. del solicitante",
      dataIndex: "observaciones",
      width: 200,
      ellipsis: true,
      // Comentario que dejó quien CREÓ el requerimiento (observaciones
      // libres del solicitante). Acumula también las notas del historial
      // (Anulación / Desaprobación / consumos parciales) que el backend
      // preapenda con prefijos tipo "[Anulación] motivo". El tooltip
      // muestra el texto completo respetando saltos de línea.
      render: (_: unknown, r: Requerimiento) => {
        const c = r.observaciones;
        if (!c) return <Text type="secondary" style={{ fontSize: 11 }}>—</Text>;
        return (
          <Tooltip
            title={
              <div style={{ maxWidth: 340, whiteSpace: "pre-wrap" }}>{c}</div>
            }
          >
            <Text style={{ fontSize: 12 }} ellipsis>{c}</Text>
          </Tooltip>
        );
      },
    },
    {
      key: "comentario_aprob_req",
      title: "Coment. aprob. REQ",
      dataIndex: "req_comentario_aprobacion",
      width: 180,
      ellipsis: true,
      // Comentario / recomendación que dejó quien APROBÓ EL REQ (ej. "CAT",
      // "ALT.", "negociar precio con proveedor", etc.). El tooltip muestra
      // también quién lo aprobó.
      render: (_: unknown, r: Requerimiento) => {
        const c = r.req_comentario_aprobacion;
        if (!c) return <Text type="secondary" style={{ fontSize: 11 }}>—</Text>;
        return (
          <Tooltip
            title={
              <div style={{ maxWidth: 320, whiteSpace: "pre-wrap" }}>
                {r.req_usuario_aprueba && <div><b>Por:</b> {r.req_usuario_aprueba}</div>}
                <div style={{ marginTop: r.req_usuario_aprueba ? 4 : 0 }}>{c}</div>
              </div>
            }
          >
            <Text style={{ fontSize: 12 }} ellipsis>{c}</Text>
          </Tooltip>
        );
      },
    },
    {
      key: "comentario_aprob_oc",
      title: "Coment. aprob. OC",
      dataIndex: "oc_comentario_aprobacion",
      width: 180,
      ellipsis: true,
      // Comentario que dejó quien ACEPTÓ LA OC (paso posterior, distinto del
      // comentario del REQ). Sigue siendo opcional al aceptar.
      render: (_: unknown, r: Requerimiento) => {
        const c = r.oc_comentario_aprobacion;
        if (!c) return <Text type="secondary" style={{ fontSize: 11 }}>—</Text>;
        return (
          <Tooltip title={<div style={{ maxWidth: 320, whiteSpace: "pre-wrap" }}>{c}</div>}>
            <Text style={{ fontSize: 12 }} ellipsis>{c}</Text>
          </Tooltip>
        );
      },
    },
    {
      key: "nro_req",
      title: "Nro REQ",
      dataIndex: "nro_req",
      width: 110,
      filters: obtenerValoresUnicos("nro_req"),
      filterSearch: true,
      onFilter: (value, r) => r.nro_req === value,
    },
    {
      key: "item_req", title: "Item", dataIndex: "item_req", width: 55, align: "center",
      sorter: (a, b) => (a.item_req || 0) - (b.item_req || 0),
      filters: obtenerValoresUnicos("item_req"),
      filterSearch: true,
      onFilter: (value, r) => String(r.item_req ?? "") === String(value),
    },
    {
      key: "usuario_solicita",
      title: "Solicitado por",
      dataIndex: "usuario_solicita",
      width: 140,
      ellipsis: true,
      sorter: (a, b) => (a.usuario_solicita ?? "").localeCompare(b.usuario_solicita ?? ""),
      filters: obtenerValoresUnicos("usuario_solicita"),
      filterSearch: true,
      onFilter: (value, r) => r.usuario_solicita === value,
      render: (v: string | null) => v
        ? <Tooltip title={v}><Text style={{ fontSize: 12 }}>{v}</Text></Tooltip>
        : <Text type="secondary">—</Text>,
    },
    {
      key: "tipo_codigo",
      title: "Tipo",
      dataIndex: "tipo_codigo",
      width: 60,
      align: "center",
      filters: [
        { text: "MAC", value: "MAC" },
        { text: "SER", value: "SER" },
        { text: "CAD", value: "CAD" },
      ],
      onFilter: (value, r) => (r.tipo_codigo || "MAC") === value,
      render: (v) => <Tag>{v || "MAC"}</Tag>,
    },
    {
      key: "material_codigo",
      title: "Código",
      dataIndex: "material_codigo",
      width: 110,
      filters: obtenerValoresUnicos("material_codigo"),
      filterSearch: true,
      onFilter: (value, r) => r.material_codigo === value,
    },
    {
      key: "descripcion",
      title: "Descripción",
      width: 260,
      ellipsis: true,
      filters: obtenerValoresUnicos("material_nombre"),
      filterSearch: true,
      onFilter: (value, r) => (r.material_nombre ?? r.descripcion ?? "") === value,
      sorter: (a, b) => (a.material_nombre ?? a.descripcion ?? "").localeCompare(b.material_nombre ?? b.descripcion ?? ""),
      render: (_: unknown, r: Requerimiento) => (
        <Popover content={popoverContent(r)} placement="right" mouseEnterDelay={0.3} trigger="hover">
          <div style={{ lineHeight: 1.2, cursor: "help" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <InfoCircleOutlined style={{ color: brand.cyan, fontSize: 11 }} />
              <span>{r.material_nombre || r.descripcion || "-"}</span>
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
      key: "cantidad",
      title: "Cant.",
      dataIndex: "cantidad",
      width: 70,
      align: "center",
      sorter: (a, b) => Number(a.cantidad) - Number(b.cantidad),
      filters: obtenerValoresUnicos("cantidad"),
      filterSearch: true,
      onFilter: (value, r) => String(r.cantidad) === String(value),
      render: (v: number, r: Requerimiento) => {
        const canSplit = esLogistica && Number(v) >= 2 && r.po_id == null;
        return (
          <Space size={4}>
            <span style={{ fontWeight: 600 }}>{v}</span>
            {canSplit && (
              <Tooltip title="Dividir cantidad">
                <Button
                  size="small"
                  type="text"
                  icon={<ScissorOutlined style={{ color: brand.cyan }} />}
                  onClick={() => abrirModalDividir(r)}
                />
              </Tooltip>
            )}
          </Space>
        );
      },
    },
    {
      key: "np",
      title: "N° de Parte",
      dataIndex: "np",
      width: 130,
      filters: obtenerValoresUnicos("np"),
      filterSearch: true,
      onFilter: (value, r) => r.np === value,
      render: (v: string | null) => v ?? <span style={{ color: "#bbb" }}>—</span>,
    },
    {
      key: "unidad_medida", title: "UM", dataIndex: "unidad_medida", width: 55, align: "center",
      filters: obtenerValoresUnicos("unidad_medida"),
      filterSearch: true,
      onFilter: (value, r) => r.unidad_medida === value,
    },
    {
      // Stock LIBRE del material catalogado = stock físico − lo reservado a
      // otras OTs (material recibido de una OC que espera despacho al
      // técnico). Ese reservado ya tiene dueño, así que no sirve para este
      // req: mostrarlo como disponible producía el mal cruce que hacía
      // "consumir de almacén" repuestos de otra OT.
      // Verde = el libre cubre la cantidad pedida (se puede consumir de
      // almacén). Ámbar = hay algo libre pero no alcanza. Gris = 0 / sin
      // material catalogado. El número chico de abajo es el físico total.
      key: "stock_actual",
      title: "Stock libre",
      dataIndex: "stock_libre",
      width: 100,
      align: "right",
      sorter: (a, b) => (a.stock_libre ?? -1) - (b.stock_libre ?? -1),
      render: (_v: unknown, r: Requerimiento) => {
        if (r.material_id == null) {
          return <Text type="secondary" style={{ fontSize: 11 }}>—</Text>;
        }
        const stock = Number(r.stock_actual ?? 0);
        const reservado = Number(r.stock_reservado ?? 0);
        const libre = Number(r.stock_libre ?? Math.max(0, stock - reservado));
        const necesario = Number(r.cantidad ?? 0);
        const ots = r.stock_reservado_ots ?? [];
        const detalleReserva = reservado > 0
          ? ` · Físico ${stock}, reservado ${reservado}${ots.length ? ` a ${ots.join(", ")}` : ""}`
          : "";
        let color: string = brand.textSecondary;
        let tip = `Sin stock libre${detalleReserva}`;
        if (libre > 0 && libre >= necesario) {
          color = "#52c41a";
          tip = `Stock libre suficiente (${libre} ≥ ${necesario}) — se puede consumir de almacén${detalleReserva}`;
        } else if (libre > 0) {
          color = "#faad14";
          tip = `Stock libre parcial (${libre} de ${necesario} pedidos)${detalleReserva}`;
        }
        return (
          <Tooltip title={tip}>
            <span style={{ fontWeight: 600, color }}>{libre}</span>
            {reservado > 0 && (
              <div style={{ fontSize: 10, lineHeight: 1.1, color: brand.textSecondary }}>
                de {stock}
              </div>
            )}
          </Tooltip>
        );
      },
    },
    {
      // Ubicación física en almacén — clave para los items amarillos
      // (con stock disponible). Prioriza zona/posición asignada al
      // recepcionar la OC; fallback al campo libre legacy Material.ubicacion.
      key: "ubicacion_almacen",
      title: "Ubicación almacén",
      dataIndex: "ubicacion_almacen",
      width: 130,
      align: "center",
      filters: obtenerValoresUnicos("ubicacion_almacen"),
      filterSearch: true,
      onFilter: (value, r) => r.ubicacion_almacen === value,
      render: (v: string | null | undefined) => {
        if (!v) return <Text type="secondary" style={{ fontSize: 11 }}>—</Text>;
        return <Tag color="purple" style={{ margin: 0, fontSize: 11 }}>{v}</Tag>;
      },
    },
    {
      key: "fabricante_codigo",
      title: "Fabricante",
      dataIndex: "fabricante_codigo",
      width: 90,
      align: "center",
      filters: obtenerValoresUnicos("fabricante_codigo"),
      filterSearch: true,
      onFilter: (value, r) => r.fabricante_codigo === value,
    },
    {
      key: "proveedor_nombre",
      title: "Proveedor",
      dataIndex: "proveedor_nombre",
      width: 140,
      ellipsis: true,
      filters: obtenerValoresUnicos("proveedor_nombre"),
      filterSearch: true,
      onFilter: (value, r) => r.proveedor_nombre === value,
    },
    {
      key: "precio_estimado",
      title: "P. Estimado",
      dataIndex: "precio_estimado",
      width: 100,
      align: "right",
      sorter: (a, b) => Number(a.precio_estimado || 0) - Number(b.precio_estimado || 0),
      filters: obtenerValoresUnicos("precio_estimado"),
      filterSearch: true,
      onFilter: (value, r) => String(r.precio_estimado ?? "") === String(value),
      render: (v: number | null, r: Requerimiento) => v != null
        ? <Text style={{ fontSize: 11 }}>{Number(v).toFixed(2)} <Text type="secondary" style={{ fontSize: 9 }}>{r.moneda_estimada ?? "USD"}</Text></Text>
        : <Text type="secondary">—</Text>,
    },
    {
      // Precio EFECTIVO: si el item ya está en una OC, el que se pagó
      // (oc_precio_unitario); si no, el del requerimiento. Antes esta columna
      // leía siempre el del req, así que un item comprado a 628.94 seguía
      // figurando a 0.10 — el placeholder con que se había pedido.
      key: "precio_unitario",
      title: "P. Unit.",
      dataIndex: "precio_efectivo",
      width: 80,
      align: "right",
      sorter: (a, b) => Number(a.precio_efectivo || 0) - Number(b.precio_efectivo || 0),
      filters: obtenerValoresUnicos("precio_efectivo"),
      filterSearch: true,
      onFilter: (value, r) => String(r.precio_efectivo ?? "") === String(value),
      render: (_v: unknown, r: Requerimiento) => {
        if (r.precio_efectivo == null) return "-";
        const difiere = r.precio_oc != null
          && r.precio_unitario != null
          && Math.abs(r.precio_oc - r.precio_unitario) > 0.0001;
        const txt = Number(r.precio_efectivo).toFixed(2);
        return difiere ? (
          <Tooltip title={`Precio de la OC ${r.numero_po ?? ""}. Al pedirlo figuraba ${Number(r.precio_unitario).toFixed(2)}.`}>
            <span style={{ borderBottom: `1px dotted ${brand.textSecondary}` }}>{txt}</span>
          </Tooltip>
        ) : txt;
      },
    },
    {
      key: "moneda",
      title: "Moneda",
      dataIndex: "moneda",
      width: 65,
      align: "center",
      filters: [{ text: "USD", value: "USD" }, { text: "SOL", value: "SOL" }],
      onFilter: (value, r) => r.moneda === value,
    },
    {
      key: "fecha_solicitud",
      title: "F. Solicitud",
      dataIndex: "fecha_solicitud",
      width: 105,
      sorter: (a, b) => (a.fecha_solicitud || "").localeCompare(b.fecha_solicitud || ""),
      filters: [...new Set(filteredData.map((r) => r.fecha_solicitud ? formatDateOnly(r.fecha_solicitud) : null).filter(Boolean) as string[])]
        .sort().map((v) => ({ text: v, value: v })),
      filterSearch: true,
      onFilter: (value, r) => (r.fecha_solicitud ? formatDateOnly(r.fecha_solicitud) : "") === value,
      render: (v: string | null) => (v ? formatDateOnly(v) : "-"),
    },
    {
      key: "fecha_requerida",
      title: "F. Requerida",
      dataIndex: "fecha_requerida",
      width: 105,
      sorter: (a, b) => (a.fecha_requerida || "").localeCompare(b.fecha_requerida || ""),
      filters: [...new Set(filteredData.map((r) => r.fecha_requerida ? formatDateOnly(r.fecha_requerida) : null).filter(Boolean) as string[])]
        .sort().map((v) => ({ text: v, value: v })),
      filterSearch: true,
      onFilter: (value, r) => (r.fecha_requerida ? formatDateOnly(r.fecha_requerida) : "") === value,
      render: (v: string | null) => (v ? formatDateOnly(v) : "-"),
    },
    {
      key: "servicio",
      title: "Servicio",
      width: 150,
      align: "center",
      render: (_: unknown, r: Requerimiento) => r.tipo_codigo === "SER"
        ? <ServicioEstadoCell ser={svcSeg.porRepuesto.get(r.id)} onOpen={() => setSvcDrawer(r.id)} />
        : <Text type="secondary" style={{ fontSize: 11 }}>—</Text>,
    },
    {
      key: "acciones",
      title: "Acciones",
      width: 150,
      fixed: "right",
      align: "center",
      render: (_: unknown, r: Requerimiento) => {
        // Estados:
        //   - BORRADOR: técnico puede enviar a aprobación.
        //   - SIN_APROBACION: admin puede aprobar / desaprobar.
        //   - APROBADO sin OC: admin puede anular; cualquier rol puede consumir de almacén.
        //   - ANULADO / DESAPROBADO / con OC: solo lectura.
        const sr = r.status_req;
        const sinOC = r.po_id == null && !r.nro_oc;
        const noAnulado = sr !== "ANULADO" && sr !== "DESAPROBADO";
        const noStockEstado = r.status_oc !== "ANULADO" && r.status_oc !== "DEVOLUCION";

        // OBSERVADO: devuelto a revisión por logística — el solicitante lo
        // corrige y lo reenvía a aprobación por el mismo botón.
        const puedeEnviar = (sr === "BORRADOR" || sr === "OBSERVADO") && sinOC;
        const puedeAprobar = isAdmin && sr === "SIN_APROBACION" && sinOC;
        const puedeDesaprobar = isAdmin && sr === "SIN_APROBACION" && sinOC;
        // Logística también anula (antes solo podía devolver a revisión; 2026-11-10).
        const puedeAnular = (isAdmin || esLogistica) && noAnulado && sinOC;
        // Eliminar: el backend permite DELETE cuando no hay OC y estado NO es
        // APROBADO/ANULADO (BORRADOR, SIN_APROBACION, DESAPROBADO). Sin gate
        // de admin — el creador puede limpiar sus propios reqs con error.
        const puedeEliminar = sinOC && sr !== "APROBADO" && sr !== "ANULADO";

        // Consumir de almacén: requiere APROBADO, material, sin OC, no anulado,
        // stock LIBRE suficiente y NO estar en un estado cerrado (ya consumido /
        // entregado / completo). Sin este ultimo check, el operario podia
        // seguir sacando stock sobre un req ya cerrado.
        // El stock reservado a otras OTs (recibido de OC, esperando despacho)
        // no habilita el consumo — ese repuesto ya tiene dueño.
        const hayMaterial = r.material_id != null;
        const stockOk = (r.stock_libre ?? 0) >= Number(r.cantidad);
        const esAprobado = sr === "APROBADO";
        const yaCerrado = r.status_oc === "CONSUMIDO_ALMACEN"
          || r.status_oc === "CONSUMIDO_OC_ABIERTA"
          || r.status_oc === "ENTREGADO"
          || r.status_oc === "COMPLETO";
        const puedeConsumir = esAprobado && hayMaterial && sinOC && noStockEstado && stockOk && noAnulado && !yaCerrado;
        const motivoDeshab = !esAprobado
          ? `Requerimiento ${sr ?? "sin estado"} — solo se puede consumir cuando está APROBADO`
          : yaCerrado
          ? `Ya procesado (${r.status_oc}) — no se puede consumir otra vez`
          : !hayMaterial
          ? "Sin material vinculado"
          : !sinOC
          ? "Ya está asignado a una OC"
          : !noStockEstado || !noAnulado
          ? `Estado ${sr ?? r.status_oc} no permite consumir`
          : !stockOk
          ? `Stock libre insuficiente (${r.stock_libre ?? 0} / ${r.cantidad})`
            + ((r.stock_reservado ?? 0) > 0
              ? ` — hay ${r.stock_actual ?? 0} en almacén pero ${r.stock_reservado} ya están reservados${(r.stock_reservado_ots ?? []).length ? ` a ${(r.stock_reservado_ots ?? []).join(", ")}` : ""}`
              : "")
          : "";

        return (
          <Space size={4} wrap>
            {puedeEnviar && (
              <Tooltip title="Enviar a aprobación">
                <Popconfirm
                  title="Enviar a aprobación"
                  description="El item pasará a estado SIN_APROBACION y quedará pendiente de revisión."
                  okText="Enviar"
                  cancelText="Cancelar"
                  onConfirm={() => enviarAAprobacion(r)}
                >
                  <Button size="small" icon={<SendOutlined />} />
                </Popconfirm>
              </Tooltip>
            )}
            {puedeAprobar && (
              <Tooltip title="Aprobar (podés dejar un comentario opcional)">
                <Button
                  size="small"
                  type="primary"
                  icon={<CheckOutlined />}
                  onClick={() => aprobarItem(r)}
                />
              </Tooltip>
            )}
            {puedeDesaprobar && (
              <Tooltip title="Desaprobar">
                <Button
                  size="small"
                  danger
                  icon={<CloseOutlined />}
                  onClick={() => desaprobarItem(r)}
                />
              </Tooltip>
            )}
            {puedeAnular && (
              <Tooltip title="Anular">
                <Button
                  size="small"
                  icon={<StopOutlined />}
                  onClick={() => anularItem(r)}
                />
              </Tooltip>
            )}
            {puedeEliminar && (
              <Tooltip title="Eliminar definitivamente (borra el registro, no se puede deshacer)">
                <Popconfirm
                  title={`Eliminar ${r.nro_req ?? "requerimiento"}`}
                  description="Se borrará el registro. Solo se puede eliminar si no tiene OC y no está aprobado ni anulado."
                  okText="Eliminar"
                  okButtonProps={{ danger: true }}
                  cancelText="Cancelar"
                  onConfirm={() => eliminarItem(r)}
                >
                  <Button size="small" danger icon={<DeleteOutlined />} />
                </Popconfirm>
              </Tooltip>
            )}
            {esLogistica && (
              <Tooltip title={puedeConsumir ? "Consumir esta cantidad del stock interno (elige zona + posición)" : motivoDeshab}>
                <Button
                  size="small"
                  icon={<InboxOutlined />}
                  disabled={!puedeConsumir}
                  onClick={() => abrirModalConsumir(r)}
                />
              </Tooltip>
            )}
            {esLogistica && !hayMaterial && sinOC && noAnulado && noStockEstado && (() => {
              // Si el backend detectó un match probable (NP embebido en la
              // descripción), lo pintamos primary + amarillo con el resumen
              // del material candidato + stock. Un click abre el modal ya
              // preseleccionado.
              const m = r.match_sugerido;
              if (m) {
                const stockOkMatch = m.stock_libre >= Number(r.cantidad ?? 0) && m.stock_libre > 0;
                return (
                  <Tooltip
                    title={
                      <span>
                        Match probable en catálogo: <b>{m.codigo}</b> · {m.descripcion}
                        {m.np ? ` · NP ${m.np}` : ""}
                        <br />
                        Stock libre: <b>{m.stock_libre}</b> {stockOkMatch ? "(suficiente)" : "(insuficiente)"}
                        {m.stock_reservado > 0 && (
                          <> · físico {m.stock_actual}, reservado {m.stock_reservado}
                            {m.stock_reservado_ots.length ? ` a ${m.stock_reservado_ots.join(", ")}` : ""}</>
                        )}
                        <br />
                        Click para vincular con material preseleccionado.
                      </span>
                    }
                  >
                    <Button
                      size="small"
                      type="primary"
                      icon={<LinkOutlined />}
                      style={stockOkMatch ? { background: "#faad14", borderColor: "#faad14" } : undefined}
                      onClick={() => abrirModalVincular(r)}
                    />
                  </Tooltip>
                );
              }
              return (
                <Tooltip title="Vincular este req a un material del catálogo (cambia a tipo MAC). Útil para reqs creados como CAD por error.">
                  <Button
                    size="small"
                    icon={<LinkOutlined />}
                    onClick={() => abrirModalVincular(r)}
                  />
                </Tooltip>
              );
            })()}
            {/* Devolver a revisión (logística): rebota un APROBADO mal pedido
                de la cola de compras en vez de dejarlo morir sin comprar. */}
            {esLogistica && sr === "APROBADO" && sinOC && noStockEstado && !yaCerrado && (
              <Tooltip title="Devolver a revisión: está mal pedido o mal aprobado. Sale de la cola de compras y se notifica al solicitante y al aprobador con el motivo.">
                <Button
                  size="small"
                  danger
                  icon={<RollbackOutlined />}
                  onClick={() => observarItem(r)}
                />
              </Tooltip>
            )}
            {esLogistica && (() => {
              // Caja chica: cierra el req con efectivo. Aplica si NO tiene OC
              // y NO está anulado. No requiere material catálogo (puede ser
              // cargo directo).
              const puedeCajaChica = sinOC && noStockEstado && noAnulado && r.status_oc !== "ENTREGADO";
              const motivoCaja = !sinOC
                ? "Ya tiene OC asignada"
                : !noAnulado || r.status_oc === "ENTREGADO"
                ? `Estado ${r.status_oc ?? sr} no permite caja chica`
                : "";
              return (
                <Tooltip title={puedeCajaChica ? "Pagar con caja chica (cierra el req inmediatamente)" : motivoCaja}>
                  <Button
                    size="small"
                    icon={<DollarOutlined />}
                    disabled={!puedeCajaChica}
                    onClick={() => abrirModalCajaChica(r)}
                  />
                </Tooltip>
              );
            })()}
          </Space>
        );
      },
    },
  ];

  // Hacer las columnas redimensionables (drag horizontal en el borde derecho del header).
  const { columnas: columnasResizable, components: tableComponents , TableDragWrapper } =
    useColumnasRedimensionables<Requerimiento>(columns, "req-detalle-cols-widths-v1", { data: filteredData });

  // Filtrar columnas visibles (respetando orden)
  const columnasVisibles = columnasResizable.filter((c) => !columnasOcultas.includes(String(c.key)));
  const clavesTotales = columns.map((c) => String(c.key));
  const clavesVisibles = clavesTotales.filter((k) => !columnasOcultas.includes(k));

  // Popover selección de columnas
  const contenidoColumnas = (
    <div style={{ minWidth: 240, maxHeight: 420, overflowY: "auto" }}>
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
        <Button
          size="small"
          type="link"
          onClick={() => setColumnasOcultas([])}
          disabled={columnasOcultas.length === 0}
        >
          Mostrar todas
        </Button>
        <Button
          size="small"
          type="link"
          danger
          onClick={() => setColumnasOcultas(clavesTotales.filter((k) => k !== "numero_ot"))}
        >
          Ocultar todas
        </Button>
      </div>
      <Divider style={{ margin: "4px 0 8px" }} />
      <Checkbox.Group
        value={clavesVisibles}
        onChange={(checkedValues) => {
          const checked = checkedValues as string[];
          const obligatorias = ["numero_ot"];
          const ocultas = clavesTotales.filter(
            (k) => !checked.includes(k) && !obligatorias.includes(k)
          );
          setColumnasOcultas(ocultas);
        }}
        style={{ width: "100%" }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {columns.map((c) => {
            const k = String(c.key);
            const obligatoria = k === "numero_ot";
            return (
              <Checkbox key={k} value={k} disabled={obligatoria}>
                <span style={{ fontSize: 13 }}>
                  {typeof c.title === "string" ? c.title : k}
                  {obligatoria && (
                    <span style={{ color: "#999", fontSize: 11, marginLeft: 6 }}>(fija)</span>
                  )}
                </span>
              </Checkbox>
            );
          })}
        </div>
      </Checkbox.Group>
    </div>
  );

  return (
    <div>
      {/* Header — solo cuando NO está embebida en /requerimientos */}
      {!embebido && (
        <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => router.push("/requerimientos")} style={{ marginBottom: 8 }}>
          Volver a Requerimientos
        </Button>
      )}

      <div style={{ display: "flex", justifyContent: embebido ? "flex-end" : "space-between", alignItems: "center", marginBottom: 16, flexWrap: "wrap", gap: 8 }}>
        {!embebido && (
          <div>
            <Title level={3} style={{ margin: 0 }}>
              Detalle de Requerimientos
            </Title>
            <Text type="secondary">
              {filteredData.length} items de {new Set(filteredData.map((r) => r.ot_id)).size} OT(s)
            </Text>
          </div>
        )}
        <Space wrap>
          <Popover
            content={contenidoColumnas}
            title={
              <Space>
                <SettingOutlined style={{ color: brand.navy }} />
                <span>Columnas visibles ({clavesVisibles.length}/{clavesTotales.length})</span>
              </Space>
            }
            trigger="click"
            placement="bottomRight"
          >
            <Button icon={<SettingOutlined />}>Columnas</Button>
          </Popover>
          {esLogistica && selectedRows.length > 0 && (
            <>
              {(() => {
                // Generar seguimiento: salida conjunta de los SER seleccionados
                // al mismo proveedor (como "Crear OC", pero para el envío
                // físico). Solo cuentan los SER aprobados pendientes de envío
                // o devueltos; el resto de la selección se ignora.
                const sers = selectedRecords.filter((r) => r.tipo_codigo === "SER");
                if (sers.length === 0) return null;
                const elegibles = sers
                  .map((r) => svcSeg.porRepuesto.get(r.id))
                  .filter((s): s is ServicioSer => !!s && (s.estado === "PENDIENTE_ENVIO" || s.estado === "DEVUELTO"));
                const ignorados = selectedRecords.length - elegibles.length;
                const sinEstado = sers.filter((r) => !svcSeg.porRepuesto.has(r.id)).length;
                const tooltip = (elegibles.length === 0
                  ? "Ninguno de los seleccionados es un servicio (SER) aprobado pendiente de envío o devuelto."
                  : `Registra la salida de ${elegibles.length} servicio(s) al mismo proveedor con una sola guía; el seguimiento (cotización, llegada, PDFs) queda en conjunto.${ignorados > 0 ? ` Se ignoran ${ignorados} seleccionado(s) que no aplican.` : ""}`)
                  + (sinEstado > 0 ? ` Ojo: ${sinEstado} servicio(s) todavía sin estado cargado; esperá un momento o recargá la página.` : "");
                return (
                  <Tooltip title={tooltip}>
                    <Button
                      size="large"
                      icon={<SendOutlined />}
                      disabled={elegibles.length === 0}
                      onClick={() => setSalidaSers(elegibles)}
                    >
                      Generar seguimiento ({elegibles.length})
                    </Button>
                  </Tooltip>
                );
              })()}
              {(() => {
                // Registrar llegada: SER seleccionados que están Incompletos
                // (cotización aceptada, en trabajo) → quedan Completos. También
                // los que tienen OC y nunca salieron por el seguimiento
                // (llegada directa: si hay OC, la cotización ya fue aceptada).
                const enTrabajo = selectedRecords
                  .filter((r) => r.tipo_codigo === "SER")
                  .map((r) => svcSeg.porRepuesto.get(r.id))
                  .filter((s): s is ServicioSer => !!s && (s.estado === "EN_TRABAJO" || puedeLlegadaDirecta(s.estado, s.po_id)));
                if (enTrabajo.length === 0) return null;
                const ignorados = selectedRecords.length - enTrabajo.length;
                return (
                  <Tooltip title={`Registra la llegada (recepción) de ${enTrabajo.length} servicio(s) Incompleto(s) con la misma guía; quedan Completos.${ignorados > 0 ? ` Se ignoran ${ignorados} seleccionado(s) que no están Incompletos.` : ""}`}>
                    <Button size="large" icon={<InboxOutlined />} onClick={() => setLlegadaSers(enTrabajo)}>
                      Registrar llegada ({enTrabajo.length})
                    </Button>
                  </Tooltip>
                );
              })()}
              <Tooltip title="Descuenta los items seleccionados del stock de una OC marcada como 'almacén abierto' (ej. BC Bering PO 4504281587). No genera OC nueva.">
                <Button
                  size="large"
                  icon={<InboxOutlined />}
                  onClick={abrirModalAbierta}
                  style={{ background: brand.cyan, borderColor: brand.cyan, color: "#fff" }}
                >
                  Consumir de Almacén Abierto ({selectedRows.length})
                </Button>
              </Tooltip>
              {(() => {
                // Bloquea el boton si algun item seleccionado no esta APROBADO.
                // Mismo criterio que aplica el backend en crear-oc — antes se
                // podia clickear, abrir el modal, llenar todo y solo enterarse
                // del error al presionar 'Generar OC'.
                const noAprobados = selectedRecords.filter((r) => r.status_req !== "APROBADO");
                const bloqueado = noAprobados.length > 0;
                const tooltip = bloqueado
                  ? `${noAprobados.length} item(s) no estan APROBADOS: ${noAprobados.slice(0, 3).map((r) => `${r.nro_req ?? "?"}/${r.item_req ?? "?"} (${r.status_req ?? "?"})`).join(", ")}${noAprobados.length > 3 ? "…" : ""}. Pasalos por Aprobaciones primero.`
                  : "Generar Orden de Compra con los items seleccionados";
                return (
                  <Tooltip title={tooltip}>
                    <Button
                      type="primary"
                      size="large"
                      icon={<FileDoneOutlined />}
                      onClick={abrirModalOC}
                      disabled={bloqueado}
                    >
                      Crear OC ({selectedRows.length})
                    </Button>
                  </Tooltip>
                );
              })()}
              {(() => {
                // Devolver a revisión en lote: actúa sobre el subconjunto
                // elegible de la selección (APROBADO sin OC) — los demás se
                // ignoran y el tooltip lo aclara.
                const elegibles = selectedRecords.filter(
                  (r) => r.status_req === "APROBADO" && r.po_id == null && !r.nro_oc,
                );
                const ignorados = selectedRecords.length - elegibles.length;
                const tooltip = elegibles.length === 0
                  ? "Ninguno de los seleccionados es un APROBADO sin OC — no hay nada para devolver a revisión."
                  : `Devuelve a revisión los ${elegibles.length} APROBADOS sin OC de la selección (pasan a OBSERVADO y se notifica al solicitante y al aprobador).${ignorados > 0 ? ` Se ignoran ${ignorados} seleccionado(s) en otro estado.` : ""}`;
                return (
                  <Tooltip title={tooltip}>
                    <Button
                      danger
                      size="large"
                      icon={<RollbackOutlined />}
                      disabled={elegibles.length === 0}
                      onClick={observarSeleccionados}
                    >
                      Devolver a revisión ({elegibles.length})
                    </Button>
                  </Tooltip>
                );
              })()}
              {(() => {
                const elegibles = selectedRecords.filter(
                  (r) => r.status_req !== "ANULADO" && r.status_req !== "DESAPROBADO" && r.po_id == null && !r.nro_oc,
                );
                return (
                  <Tooltip title={elegibles.length === 0
                    ? "Ninguno de los seleccionados se puede anular (ya están anulados o tienen OC)."
                    : `Anula ${elegibles.length} requerimiento(s) sin OC con un mismo motivo. Los que tienen OC se gestionan desde la OC.`}>
                    <Button danger size="large" icon={<StopOutlined />} disabled={elegibles.length === 0} onClick={anularSeleccionados}>
                      Anular ({elegibles.length})
                    </Button>
                  </Tooltip>
                );
              })()}
              {(() => {
                // Caja chica en lote: subconjunto elegible de la selección
                // (sin OC, no anulado ni cerrado) — el resto se ignora.
                const elegibles = selectedRecords.filter(elegibleCajaChica);
                const ignorados = selectedRecords.length - elegibles.length;
                const tooltip = elegibles.length === 0
                  ? "Ninguno de los seleccionados se puede pagar con caja chica (tienen OC, están anulados o ya cerrados)."
                  : `Paga con caja chica los ${elegibles.length} item(s) elegibles con un mismo comprobante; cada uno con su monto. Quedan ENTREGADOS.${ignorados > 0 ? ` Se ignoran ${ignorados} seleccionado(s) que no aplican.` : ""}`;
                return (
                  <Tooltip title={tooltip}>
                    <Button
                      size="large"
                      icon={<DollarOutlined />}
                      disabled={elegibles.length === 0}
                      onClick={() => abrirCajaChicaLote(elegibles)}
                    >
                      Caja chica ({elegibles.length})
                    </Button>
                  </Tooltip>
                );
              })()}
            </>
          )}
        </Space>
      </div>

      {/* KPI Cards — solo en la vista standalone, no en la embebida */}
      {!embebido && (
        <Row gutter={[12, 12]} style={{ marginBottom: 16 }}>
          <Col xs={12} md={6}>
            <Card styles={{ body: { padding: 12 } }}>
              <Statistic title="Items visibles" value={filteredData.length} />
            </Card>
          </Col>
          <Col xs={12} md={6}>
            <Card styles={{ body: { padding: 12 } }}>
              <Statistic title="Seleccionados" value={selectedRows.length} styles={{ content: { color: brand.cyan } }} />
            </Card>
          </Col>
          <Col xs={12} md={6}>
            <Card styles={{ body: { padding: 12 } }}>
              <Statistic
                title="Subtotal Seleccion"
                value={totalSub}
                precision={2}
                prefix="$"
                styles={{ content: { color: brand.navy } }}
              />
            </Card>
          </Col>
          <Col xs={12} md={6}>
            <Card styles={{ body: { padding: 12 } }}>
              <Statistic
                title="Total + IGV 18%"
                value={totalFinal}
                precision={2}
                prefix="$"
                styles={{ content: { color: "#722ed1" } }}
              />
            </Card>
          </Col>
        </Row>
      )}

      {/* Filtros */}
      <Card styles={{ body: { padding: 16 } }} style={{ marginBottom: 16 }}>
        <Row gutter={[12, 12]}>
          <Col xs={24} sm={8} md={6}>
            <Input
              placeholder="Buscar..."
              prefix={<SearchOutlined />}
              allowClear
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </Col>
          <Col xs={12} sm={6} md={4}>
            <Select
              placeholder="Filtrar por OT"
              allowClear
              style={{ width: "100%" }}
              showSearch
              optionFilterProp="label"
              value={filtroOt}
              onChange={setFiltroOt}
              options={otOptions}
            />
          </Col>
          {/* En modo embebido el estado ya se elige en las pestañas de arriba. */}
          {!embebido && (
          <Col xs={12} sm={6} md={4}>
            <Select showSearch optionFilterProp="label"
              placeholder="Estado REQ"
              allowClear
              style={{ width: "100%" }}
              value={filtroEstado}
              onChange={setFiltroEstado}
              options={[
                { value: "SIN_APROBACION", label: "Sin aprobación" },
                { value: "APROBADO", label: "Aprobado" },
                { value: "OBSERVADO", label: "Observado" },
                { value: "DESAPROBADO", label: "Desaprobado" },
                { value: "ANULADO", label: "Anulado" },
              ]}
            />
          </Col>
          )}
          <Col xs={12} sm={6} md={4}>
            <Button
              icon={<ReloadOutlined />}
              onClick={() => {
                setSearch("");
                setFiltroOt(undefined);
                setFiltroEstado(undefined);
                setFiltroRapido("todos");
                setFiltroNroReq(undefined);
              }}
              block
            >
              Limpiar
            </Button>
          </Col>
        </Row>

        {/* Filtro por tipo de OT (externa/interna/todas) — persistido en localStorage */}
        <div style={{ marginTop: 12, paddingTop: 12, borderTop: `1px solid ${brand.border}` }}>
          <Space wrap size={8} align="center">
            <Text type="secondary" style={{ fontSize: 12 }}>
              <FilterOutlined /> Tipo de OT:
            </Text>
            {(() => {
              // Conteos en vivo derivados del dataset SIN aplicar el filtro tipoOT
              // (así el badge muestra cuántos hay de cada tipo independientemente
              // de qué esté seleccionado actualmente).
              const externas = allData.filter((r) => !r.orden_trabajo_interna_id);
              const totalBIE = externas.filter((r) => (r.ot_tipo_codigo ?? "").toUpperCase() === "BIE").length;
              const totalSER = externas.filter((r) => (r.ot_tipo_codigo ?? "").toUpperCase() === "SER").length;
              const totalREP = externas.filter((r) => (r.ot_tipo_codigo ?? "").toUpperCase() === "REP").length;
              const totalInt = allData.filter((r) => !!r.orden_trabajo_interna_id).length;
              return (
                <Segmented
                  size="small"
                  value={filtroTipoOT}
                  onChange={(v) => setFiltroTipoOT(v as FiltroTipoOT)}
                  options={[
                    { label: `Todas (${allData.length})`, value: "todas" },
                    { label: `Venta · V (${totalBIE})`, value: "BIE" },
                    { label: `Servicio · S (${totalSER})`, value: "SER" },
                    { label: `Reparación (${totalREP})`, value: "REP" },
                    { label: `Interna · OI (${totalInt})`, value: "INT" },
                  ]}
                />
              );
            })()}
          </Space>
          {/* Filtro por tipo de material/repuesto */}
          <Space wrap size={8} align="center" style={{ marginTop: 8 }}>
            <Text type="secondary" style={{ fontSize: 12 }}>
              <FilterOutlined /> Tipo de material:
            </Text>
            {(() => {
              const totalMAC = allData.filter((r) => (r.tipo_codigo ?? "MAC").toUpperCase() === "MAC").length;
              const totalCAD = allData.filter((r) => (r.tipo_codigo ?? "").toUpperCase() === "CAD").length;
              const totalSER_mat = allData.filter((r) => (r.tipo_codigo ?? "").toUpperCase() === "SER").length;
              return (
                <Segmented
                  size="small"
                  value={filtroTipoMat}
                  onChange={(v) => setFiltroTipoMat(v as "todos" | "MAC" | "CAD" | "SER")}
                  options={[
                    { label: `Todos (${allData.length})`, value: "todos" },
                    { label: `MAC · catálogo (${totalMAC})`, value: "MAC" },
                    { label: `CAD · libre (${totalCAD})`, value: "CAD" },
                    { label: `SER · servicio (${totalSER_mat})`, value: "SER" },
                  ]}
                />
              );
            })()}
          </Space>
        </div>

        {/* Filtros rapidos */}
        <div style={{ marginTop: 12, paddingTop: 12, borderTop: `1px solid ${brand.border}` }}>
          <Space wrap>
            <Text type="secondary" style={{ fontSize: 12 }}>
              <FilterOutlined /> Filtro rápido:
            </Text>
            <Tooltip title="Filtra solo items APROBADOS aún sin OC, listos para crear orden de compra">
              <Button
                size="small"
                type={filtroRapido === "listos_oc" ? "primary" : "default"}
                icon={<FileAddOutlined />}
                onClick={() => setFiltroRapido(filtroRapido === "listos_oc" ? "todos" : "listos_oc")}
              >
                Listos para OC
              </Button>
            </Tooltip>
            <Button
              size="small"
              type={filtroRapido === "en_oc" ? "primary" : "default"}
              icon={<FileDoneOutlined />}
              onClick={() => setFiltroRapido(filtroRapido === "en_oc" ? "todos" : "en_oc")}
            >
              En OC
            </Button>
            <Tooltip title="Filtra items APROBADOS sin OC con stock LIBRE en almacén — el material sin dueño, descontando lo que ya llegó de una OC y espera despacho para otra OT (equivalen a las filas amarillas). Sugerencia: consumí de almacén en vez de generar OC.">
              <Button
                size="small"
                type={filtroRapido === "almacen" ? "primary" : "default"}
                icon={<InboxOutlined />}
                onClick={() => setFiltroRapido(filtroRapido === "almacen" ? "todos" : "almacen")}
                style={filtroRapido === "almacen"
                  ? { background: "#faad14", borderColor: "#faad14" }
                  : undefined}
              >
                Almacén
              </Button>
            </Tooltip>
            {(() => {
              // KPI-filtro: aprobados hace +15 días sin OC ni consumo. El
              // conteo sale del dataset completo (sin filtros) para que el
              // número sea estable; rojo cuando hay algo que limpiar.
              const viejos = allData.filter((r) => (diasAprobadoSinOC(r) ?? -1) > 15).length;
              return (
                <Tooltip title="Requerimientos APROBADOS hace más de 15 días que siguen sin OC ni consumo de almacén — la cola que hay que limpiar (comprar, consumir o devolver a revisión)">
                  <Button
                    size="small"
                    danger={viejos > 0}
                    type={filtroRapido === "aprobados_viejos" ? "primary" : "default"}
                    icon={<ClockCircleOutlined />}
                    onClick={() => setFiltroRapido(filtroRapido === "aprobados_viejos" ? "todos" : "aprobados_viejos")}
                  >
                    +15d sin comprar ({viejos})
                  </Button>
                </Tooltip>
              );
            })()}
          </Space>
        </div>
      </Card>

      {/* Filtros por rango de fecha */}
      <Row gutter={[12, 8]} style={{ marginBottom: 12 }}>
        <Col xs={24} md={12}>
          <RangoFechasFiltro label="Fecha solicitud" value={rangoSol} onChange={setRangoSol} />
        </Col>
        <Col xs={24} md={12}>
          <RangoFechasFiltro label="Fecha requerida" value={rangoReq} onChange={setRangoReq} />
        </Col>
      </Row>

      {/* Aviso del resaltado por stock */}
      <Alert
        type="warning"
        showIcon
        style={{ marginBottom: 12 }}
        title="Las filas en amarillo indican items con stock disponible en almacén — se pueden entregar sin generar OC."
      />

      {/* Tabla */}
      <ServicioSeguimientoDrawer
        ser={svcSel}
        open={svcDrawer != null}
        onClose={() => setSvcDrawer(null)}
        puedeOperar={puedeOperarSvc}
        onChanged={async () => { await svcSeg.reload(); await fetchData(); }}
      />
      <ServicioSalidaModal
        open={salidaSers != null}
        sers={salidaSers ?? []}
        onClose={() => setSalidaSers(null)}
        onDone={async () => { setSalidaSers(null); setSelectedRows([]); await svcSeg.reload(); await fetchData(); }}
      />
      <ServicioLlegadaModal
        open={llegadaSers != null}
        sers={llegadaSers ?? []}
        onClose={() => setLlegadaSers(null)}
        onDone={async () => { setLlegadaSers(null); setSelectedRows([]); await svcSeg.reload(); await fetchData(); }}
      />
      <TableDragWrapper>
              <Table
          rowKey="id"
          rowSelection={rowSelection}
          columns={columnasVisibles}
          components={tableComponents}
          dataSource={filteredData}
          loading={loading}
          // Filtros de embudo de columna: guardamos lo que queda visible para
          // el conteo y para el Excel del padre.
          onChange={(_p, _f, _s, extra) => setVistaTabla(extra.currentDataSource as Requerimiento[])}
          pagination={paginacionEstandar({
            current: page,
            pageSize,
            total: filasVisibles.length,
            onChange: (p, s) => { setPage(p); setPageSize(s); },
            // El filtro rápido se recuerda entre sesiones: decirlo junto al
            // conteo (caso OI003126: "360 registros" eran solo los ítems con OC).
            label: filtroRapido !== "todos"
              ? `registros · filtro rápido: ${({ listos_oc: "Listos para OC", en_oc: "En OC", almacen: "Almacén", aprobados_viejos: "Aprobados sin OC +15 días" } as Record<string, string>)[filtroRapido] ?? filtroRapido}`
              : "registros",
          })}
          scroll={{ x: 2290 }}
          sticky={{ offsetHeader: 56, offsetScroll: 0 }}
          size="small"
          rowClassName={(r) => {
            const noBloqueado = r.po_id == null
              && r.status_req !== "ANULADO"
              && r.status_req !== "DESAPROBADO";
            // Caso A: req vinculado a material con stock LIBRE suficiente
            // (el reservado a otras OTs no cuenta — ya tiene dueño).
            const conMaterial = r.material_id != null
              && noBloqueado
              && (r.stock_libre ?? 0) >= Number(r.cantidad ?? 0)
              && (r.stock_libre ?? 0) > 0;
            // Caso B: req sin material vinculado, pero el backend detectó un
            // match probable (NP embebido en descripción) que tiene stock
            // suficiente. Se resalta para invitar a vincular con un click.
            const conMatchProbable = r.material_id == null
              && noBloqueado
              && r.match_sugerido != null
              && r.match_sugerido.stock_libre >= Number(r.cantidad ?? 0)
              && r.match_sugerido.stock_libre > 0;
            return (conMaterial || conMatchProbable) ? "req-row-stock" : "";
          }}
        />
      </TableDragWrapper>

      <style dangerouslySetInnerHTML={{ __html: `
        .req-row-stock > td { background: #FFFBE6 !important; }
        .req-row-stock:hover > td { background: #FFF1B8 !important; }
      ` }} />

      {/* Modal Crear OC */}
      <Modal
        title={
          <Space>
            <FileDoneOutlined style={{ color: brand.navy }} />
            Crear Orden de Compra ({selectedRows.length} item{selectedRows.length !== 1 ? "s" : ""})
          </Space>
        }
        open={modalOpen}
        onCancel={() => setModalOpen(false)}
        width={modalWidth(screens, 900)}
        footer={null}
      >
        {(() => {
          // Subtotal recalculado en vivo sobre `preciosModal` y `cantidadesModal`
          // para reflejar los precios + cantidades editados antes de generar
          // la OC. IGV opcional según `aplicaIgvModal`. Descuento se resta
          // del subtotal; "otros" se suma o resta según su signo.
          // Subtotal = items vinculados a req + items libres del editor.
          const sumaIngresadaReqs = selectedRecords.reduce(
            (s, r) => s + (preciosModal[r.id] ?? 0) * (cantidadesModal[r.id] ?? Number(r.cantidad ?? 0)),
            0,
          );
          const sumaIngresadaLibres = itemsLibresModal.reduce(
            (s, i) => s + (i.precio_unitario || 0) * (i.cantidad || 0),
            0,
          );
          const sumaIngresada = sumaIngresadaReqs + sumaIngresadaLibres;
          // Si los precios ya incluyen IGV, el subtotal real es la suma / 1.18.
          // De lo contrario, la suma ES el subtotal sin IGV.
          const totalSubModal = preciosConIgvModal ? sumaIngresada / 1.18 : sumaIngresada;
          const itemsCount = selectedRows.length + itemsLibresModal.length;
          const baseImponible = Math.max(0, totalSubModal - (descuentoModal || 0));
          const igvModal = aplicaIgvModal ? baseImponible * 0.18 : 0;
          const otrosAplicados = otrosSignoModal === "-" ? -(otrosModal || 0) : (otrosModal || 0);
          const totalFinal = baseImponible + igvModal + otrosAplicados;
          const simbolo = monedaModal === "SOL" || monedaModal === "PEN" ? "S/ " : "$ ";
          return (
            <div style={{ marginBottom: 16 }}>
              <Card size="small" style={{ background: brand.bgPage }}>
                <Row gutter={[12, 8]}>
                  <Col xs={12} md={4}>
                    <Statistic title="Items" value={itemsCount} />
                  </Col>
                  <Col xs={12} md={4}>
                    <Statistic
                      title="Subtotal"
                      value={totalSubModal}
                      precision={2}
                      prefix={simbolo}
                      styles={{ content: { color: brand.textSecondary, fontWeight: 500, fontSize: 16 } }}
                    />
                  </Col>
                  <Col xs={12} md={4}>
                    <div style={{ fontSize: 12, color: brand.textSecondary, marginBottom: 4 }}>Descuento</div>
                    <InputNumber
                      size="small"
                      value={descuentoModal || null}
                      min={0}
                      step={0.01}
                      precision={2}
                      prefix={simbolo}
                      placeholder="0.00"
                      style={{ width: "100%" }}
                      onChange={(v) => setDescuentoModal(v == null ? 0 : Number(v))}
                    />
                  </Col>
                  <Col xs={12} md={4}>
                    <Statistic
                      title={aplicaIgvModal ? "IGV (18%)" : "Sin IGV"}
                      value={igvModal}
                      precision={2}
                      prefix={simbolo}
                      styles={{ content: { color: aplicaIgvModal ? brand.textSecondary : "#aaa", fontWeight: 500, fontSize: 16 } }}
                    />
                  </Col>
                  <Col xs={12} md={4}>
                    <div style={{ fontSize: 12, color: brand.textSecondary, marginBottom: 4 }}>
                      Otros
                      <Tooltip title="Cargo extra (flete, manipuleo, etc.). El signo +/- determina si suma o resta del total.">
                        <InfoCircleOutlined style={{ fontSize: 10, marginLeft: 4, color: brand.textSecondary }} />
                      </Tooltip>
                    </div>
                    <Space.Compact size="small" style={{ width: "100%" }}>
                      <Select
                        size="small"
                        value={otrosSignoModal}
                        onChange={(v) => setOtrosSignoModal(v)}
                        options={[{ value: "+", label: "+" }, { value: "-", label: "−" }]}
                        style={{ width: 55 }}
                      />
                      <InputNumber
                        size="small"
                        value={otrosModal || null}
                        min={0}
                        step={0.01}
                        precision={2}
                        prefix={simbolo}
                        placeholder="0.00"
                        style={{ width: "100%" }}
                        onChange={(v) => setOtrosModal(v == null ? 0 : Number(v))}
                      />
                    </Space.Compact>
                  </Col>
                  <Col xs={24} md={4} style={{ textAlign: "right" }}>
                    <div style={{ fontSize: 12, color: brand.textSecondary, marginBottom: 4 }}>TOTAL</div>
                    <div style={{ color: brand.navy, fontWeight: 700, fontSize: 22, lineHeight: 1.1 }}>
                      {simbolo}{totalFinal.toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                  </Col>
                </Row>
              </Card>
            </div>
          );
        })()}

        {/* Tabla editable de items — el usuario ajusta precio, cantidad y
            fecha de entrega antes de generar la OC. */}
        <div style={{ marginBottom: 16 }}>
          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 6 }}>
            <Text strong style={{ fontSize: 13 }}>Items de la OC</Text>
            <Text type="secondary" style={{ fontSize: 11 }}>
              (editá precio, cantidad y fecha de entrega de cada ítem)
            </Text>
            <Button
              size="small"
              onClick={() => {
                const fGlobal = ocForm.getFieldValue("fecha_entrega_esperada") as Dayjs | null | undefined;
                if (!fGlobal) {
                  message.warning("Definí primero la 'Fecha entrega esperada' del header.");
                  return;
                }
                const nuevas: Record<number, Dayjs | null> = {};
                for (const r of selectedRecords) nuevas[r.id] = fGlobal;
                setFechasItemsModal(nuevas);
                // También a los items libres (antes quedaban sin fecha y el
                // botón parecía no hacer nada sobre ellos).
                setItemsLibresModal((prev) => prev.map((x) => ({ ...x, fecha_entrega: fGlobal })));
                message.success(`Fecha aplicada a ${selectedRecords.length + itemsLibresModal.length} item(s).`);
              }}
              style={{ marginLeft: "auto" }}
            >
              Aplicar F. Entrega global a todos los items
            </Button>
          </div>
          <Table
            size="small"
            rowKey="id"
            dataSource={selectedRecords}
            pagination={false}
            scroll={{ x: 600 }}
            style={{ marginTop: 6 }}
            columns={[
              {
                title: "Req / Item", key: "ref", width: 110,
                render: (_, r: Requerimiento) => (
                  <Text style={{ fontSize: 11 }}>
                    {r.nro_req ?? `#${r.id}`}<Text type="secondary"> / {r.item_req ?? "-"}</Text>
                  </Text>
                ),
              },
              {
                // Editable como en /compras/[id]/editar — el user puede ajustar
                // el texto que va al PDF de la OC. Persistido en
                // OTRepuesto.oc_descripcion vía descripciones_override.
                title: "Descripción", key: "desc",
                render: (_, r: Requerimiento) => {
                  // SER de cromado: sugerencia con la medida de la evaluación
                  // (pieza + Ø x L). Solo se copia si logística aprieta "Usar";
                  // después la puede editar (margen, formato del proveedor).
                  const sug = esServicioCromado(r.tipo_codigo, r.descripcion) ? sugerenciaOCCromado(r.observaciones) : null;
                  const actual = descripcionesModal[r.id] ?? "";
                  return (
                    <div>
                      <Input
                        size="small"
                        value={actual}
                        placeholder="Descripción para el PDF de la OC"
                        onChange={(e) =>
                          setDescripcionesModal((prev) => ({ ...prev, [r.id]: e.target.value }))
                        }
                      />
                      {sug && (
                        <div style={{ fontSize: 11, marginTop: 2, color: brand.textSecondary }}>
                          💡 Según evaluación: <b>{sug}</b>{" "}
                          {!actual.includes(sug) && (
                            <a
                              onClick={() =>
                                setDescripcionesModal((prev) => ({
                                  ...prev,
                                  [r.id]: (prev[r.id] ?? "").trim() ? `${(prev[r.id] ?? "").trim()} ${sug}` : sug,
                                }))
                              }
                            >
                              Usar
                            </a>
                          )}
                        </div>
                      )}
                    </div>
                  );
                },
              },
              {
                title: "Cant.", key: "cant", width: 130, align: "right",
                render: (_, r: Requerimiento) => {
                  const cant = cantidadesModal[r.id] ?? Number(r.cantidad ?? 0);
                  const pedida = Number(r.cantidad ?? 0);
                  const saldo = Math.round((pedida - cant) * 100) / 100;
                  return (
                    <div>
                    <Space.Compact size="small" style={{ width: "100%" }}>
                      <InputNumber
                        size="small"
                        value={cant || null}
                        min={0.0001}
                        step={1}
                        precision={2}
                        style={{ width: "100%" }}
                        onChange={(v) =>
                          setCantidadesModal((prev) => ({ ...prev, [r.id]: v == null ? 0 : Number(v) }))
                        }
                      />
                    </Space.Compact>
                    {/* Menos que lo pedido: avisar y ofrecer dejar el saldo
                        pendiente (si no, el resto se da por atendido). */}
                    {cant > 0 && saldo > 0.0001 && (
                      <div style={{ textAlign: "left", fontSize: 11, marginTop: 2, lineHeight: 1.3 }}>
                        <Text type="warning" style={{ fontSize: 11 }}>⚠️ Pedido {pedida}, en esta OC {cant}.</Text>
                        <Checkbox
                          style={{ fontSize: 11 }}
                          checked={saldosPendientesModal.includes(r.id)}
                          onChange={(e) =>
                            setSaldosPendientesModal((prev) =>
                              e.target.checked ? [...prev, r.id] : prev.filter((x) => x !== r.id))
                          }
                        >
                          Dejar las {saldo} restantes pendientes
                        </Checkbox>
                      </div>
                    )}
                    </div>
                  );
                },
              },
              {
                title: "Precio unit.", key: "precio", width: 130, align: "right",
                render: (_, r: Requerimiento) => {
                  const val = preciosModal[r.id] ?? 0;
                  const invalido = !Number.isFinite(val) || val <= 0;
                  return (
                    <InputNumber
                      size="small"
                      value={val || null}
                      min={0}
                      step={0.01}
                      precision={2}
                      style={{
                        width: "100%",
                        borderColor: invalido ? "#ff4d4f" : undefined,
                        background: invalido ? "#fff1f0" : undefined,
                      }}
                      placeholder="0.00"
                      onChange={(v) =>
                        setPreciosModal((prev) => ({ ...prev, [r.id]: v == null ? 0 : Number(v) }))
                      }
                    />
                  );
                },
              },
              {
                title: "Subtotal", key: "sub", width: 110, align: "right",
                render: (_, r: Requerimiento) => {
                  const p = preciosModal[r.id] ?? 0;
                  const c = cantidadesModal[r.id] ?? Number(r.cantidad ?? 0);
                  return (
                    <Text strong style={{ fontSize: 12, color: brand.navy }}>
                      {(p * c).toFixed(2)}
                    </Text>
                  );
                },
              },
              {
                // Fecha de entrega esperada por item — editable. Inicializada
                // con fecha_requerida del req. Vinculada con la fecha global
                // de cabecera: cambiar una actualiza la otra cuando hay solo
                // 1 item (o cuando todas las fechas son iguales — así el
                // usuario no ve dos fechas contradictorias arriba y abajo).
                title: "F. Entrega", key: "fent", width: 150, align: "center",
                render: (_, r: Requerimiento) => (
                  <DatePicker
                    size="small"
                    value={fechasItemsModal[r.id] ?? null}
                    onChange={(d) => {
                      setFechasItemsModal((prev) => {
                        const next = { ...prev, [r.id]: d };
                        // Si TODAS las fechas de items (después del cambio)
                        // quedan iguales, la global también se sincroniza.
                        const valores = selectedRecords.map((rec) => next[rec.id] ?? null);
                        const primera = valores[0];
                        const todasIguales = valores.every((v) =>
                          v === primera || (v && primera && v.isSame(primera, "day"))
                        );
                        if (todasIguales && d) {
                          ocForm.setFieldsValue({ fecha_entrega_esperada: d });
                        }
                        return next;
                      });
                    }}
                    format="DD/MM/YYYY"
                    style={{ width: "100%" }}
                    placeholder="Seleccionar fecha"
                  />
                ),
              },
            ]}
          />

          {/* Items libres del editor — filas que el user agrega sin venir de
              un req. Se persisten como OTRepuesto con solo_para_oc=true. */}
          {itemsLibresModal.length > 0 && (
            <div style={{ marginTop: 8 }}>
              <Text strong style={{ fontSize: 12 }}>Items libres (agregados en el editor)</Text>
              {/* Requerimientos de varias OTs: cada ítem libre dice a qué OT
                  va su costo. Atajo para asignar la misma a todos. */}
              {otsDeLaOCModal.length > 1 && (
                <Alert
                  type={itemsLibresModal.some((i) => !i.ot_key) ? "warning" : "info"}
                  showIcon
                  style={{ marginTop: 4 }}
                  title={`Esta OC junta requerimientos de ${otsDeLaOCModal.length} OTs (${otsDeLaOCModal.map((o) => o.label).join(", ")}): elegí a qué OT va cada ítem libre.`}
                  description={
                    <Space wrap>
                      <Text style={{ fontSize: 12 }}>Asignar a todos:</Text>
                      <Select
                        size="small"
                        style={{ minWidth: 160 }}
                        placeholder="Elegir OT"
                        value={otMasivaLibres}
                        onChange={setOtMasivaLibres}
                        options={otsDeLaOCModal}
                      />
                      <Button
                        size="small"
                        type="primary"
                        disabled={!otMasivaLibres}
                        onClick={() => setItemsLibresModal((prev) => prev.map((x) => ({ ...x, ot_key: otMasivaLibres })))}
                      >
                        Aplicar a todos
                      </Button>
                    </Space>
                  }
                />
              )}
              <Table<ItemLibreModal>
                size="small"
                rowKey="id"
                dataSource={itemsLibresModal}
                pagination={false}
                style={{ marginTop: 4 }}
                columns={[
                  ...(otsDeLaOCModal.length > 1 ? [{
                    title: "OT *", key: "ot", width: 130,
                    render: (_: unknown, r: ItemLibreModal) => (
                      <Select
                        size="small"
                        style={{ width: "100%" }}
                        placeholder="Elegir OT"
                        status={r.ot_key ? undefined : "error"}
                        value={r.ot_key ?? undefined}
                        options={otsDeLaOCModal}
                        onChange={(v: string) => setItemsLibresModal((prev) => prev.map((x) => x.id === r.id ? { ...x, ot_key: v } : x))}
                      />
                    ),
                  }] : []),
                  {
                    title: "Código", key: "codigo", width: 120,
                    render: (_, r) => (
                      <Input
                        size="small"
                        value={r.codigo ?? ""}
                        onChange={(e) => setItemsLibresModal((prev) => prev.map((x) => x.id === r.id ? { ...x, codigo: e.target.value } : x))}
                        placeholder="(opcional)"
                      />
                    ),
                  },
                  {
                    title: "Descripción *", key: "descripcion",
                    render: (_, r) => (
                      <Input
                        size="small"
                        value={r.descripcion}
                        onChange={(e) => setItemsLibresModal((prev) => prev.map((x) => x.id === r.id ? { ...x, descripcion: e.target.value } : x))}
                        placeholder="Descripción del item"
                      />
                    ),
                  },
                  {
                    title: "UM", key: "um", width: 80,
                    render: (_, r) => (
                      <Input
                        size="small"
                        value={r.unidad_medida}
                        onChange={(e) => setItemsLibresModal((prev) => prev.map((x) => x.id === r.id ? { ...x, unidad_medida: e.target.value } : x))}
                      />
                    ),
                  },
                  {
                    title: "Cant.", key: "cant", width: 90, align: "right",
                    render: (_, r) => (
                      <InputNumber
                        size="small"
                        value={r.cantidad || null}
                        min={0.0001}
                        step={1}
                        precision={2}
                        style={{ width: "100%" }}
                        onChange={(v) => setItemsLibresModal((prev) => prev.map((x) => x.id === r.id ? { ...x, cantidad: v == null ? 0 : Number(v) } : x))}
                      />
                    ),
                  },
                  {
                    title: "Precio unit.", key: "precio", width: 110, align: "right",
                    render: (_, r) => (
                      <InputNumber
                        size="small"
                        value={r.precio_unitario || null}
                        min={0}
                        step={0.01}
                        precision={2}
                        style={{ width: "100%" }}
                        onChange={(v) => setItemsLibresModal((prev) => prev.map((x) => x.id === r.id ? { ...x, precio_unitario: v == null ? 0 : Number(v) } : x))}
                      />
                    ),
                  },
                  {
                    title: "Subtotal", key: "sub", width: 100, align: "right",
                    render: (_, r) => (
                      <Text strong style={{ fontSize: 12, color: brand.navy }}>
                        {((r.cantidad || 0) * (r.precio_unitario || 0)).toFixed(2)}
                      </Text>
                    ),
                  },
                  {
                    title: "F. Entrega", key: "fent", width: 140, align: "center",
                    render: (_, r) => (
                      <DatePicker
                        size="small"
                        value={r.fecha_entrega ?? null}
                        onChange={(d) => setItemsLibresModal((prev) => prev.map((x) => x.id === r.id ? { ...x, fecha_entrega: d } : x))}
                        format="DD/MM/YYYY"
                        style={{ width: "100%" }}
                      />
                    ),
                  },
                  {
                    title: "", key: "acc", width: 50, align: "center",
                    render: (_, r) => (
                      <Tooltip title="Eliminar fila">
                        <Button
                          size="small"
                          type="text"
                          danger
                          icon={<DeleteOutlined />}
                          onClick={() => setItemsLibresModal((prev) => prev.filter((x) => x.id !== r.id))}
                        />
                      </Tooltip>
                    ),
                  },
                ]}
              />
            </div>
          )}

          {/* Acciones de tabla: agregar fila libre + importar desde otra OC */}
          <div style={{ display: "flex", justifyContent: "center", gap: 12, marginTop: 8, padding: "8px 0", borderTop: `1px dashed ${brand.border}` }}>
            <Button
              type="dashed"
              icon={<PlusOutlined />}
              onClick={() => setItemsLibresModal((prev) => [...prev, {
                id: genIdLibre(),
                descripcion: "",
                unidad_medida: "UNIDAD",
                cantidad: 1,
                precio_unitario: 0,
                // Hereda la F. Entrega global del header al agregarse (igual
                // que los items de req, que arrancan con su fecha_requerida).
                fecha_entrega: (ocForm.getFieldValue("fecha_entrega_esperada") as Dayjs | null | undefined) ?? null,
              }])}
            >
              Agregar fila (item libre)
            </Button>
            <Button
              type="dashed"
              icon={<CopyOutlined />}
              onClick={async () => {
                setModalImportarOC(true);
                setOcImportarSel(null);
                setCargandoImportar(true);
                try {
                  const res = await fetch("/api/compras?limit=50");
                  const j = await res.json();
                  setOcsImportables((j.data ?? []).map((c: { id: number; numero_po: string; proveedor_nombre: string | null; nombre: string | null; fecha_solicitud: string; cantidad_items: number }) => ({
                    id: c.id, numero_po: c.numero_po, proveedor_nombre: c.proveedor_nombre,
                    nombre: c.nombre, fecha_solicitud: c.fecha_solicitud, n_items: c.cantidad_items,
                  })));
                } finally {
                  setCargandoImportar(false);
                }
              }}
            >
              Importar desde otra OC (usar como plantilla)
            </Button>
          </div>
        </div>

        {/* Apartado de comentarios de los items seleccionados. Muestra el
            observaciones que dejo el solicitante y el comentario_aprobacion
            del que aprobo el req, agrupado por item. Colapsable para no
            saturar el modal cuando son muchos items. */}
        {(() => {
          const conComentarios = selectedRecords.filter(
            (r) => (r.observaciones && r.observaciones.trim())
              || (r.req_comentario_aprobacion && r.req_comentario_aprobacion.trim()),
          );
          if (conComentarios.length === 0) return null;
          return (
            <div style={{ marginTop: 12, marginBottom: 8 }}>
              <Collapse
                size="small"
                ghost
                items={[{
                  key: "coms",
                  label: (
                    <Text strong style={{ fontSize: 12 }}>
                      Comentarios de los items ({conComentarios.length} con notas)
                    </Text>
                  ),
                  children: (
                    <div style={{ maxHeight: 260, overflowY: "auto", paddingRight: 4 }}>
                      {conComentarios.map((r) => (
                        <div
                          key={r.id}
                          style={{
                            borderLeft: `3px solid ${brand.navy}`,
                            padding: "4px 8px",
                            marginBottom: 8,
                            background: brand.bgPage,
                            borderRadius: 4,
                          }}
                        >
                          <div style={{ fontSize: 11, color: brand.textSecondary, marginBottom: 2 }}>
                            <b>{r.nro_req ?? "—"}</b>
                            {r.item_req != null && <span> · item {r.item_req}</span>}
                            {r.descripcion && <span> · {r.descripcion}</span>}
                          </div>
                          {r.observaciones && r.observaciones.trim() && (
                            <div style={{ fontSize: 12, whiteSpace: "pre-wrap", marginTop: 2 }}>
                              <b style={{ color: brand.textSecondary }}>Solicitante:</b> {r.observaciones}
                            </div>
                          )}
                          {r.req_comentario_aprobacion && r.req_comentario_aprobacion.trim() && (
                            <div style={{ fontSize: 12, whiteSpace: "pre-wrap", marginTop: 2 }}>
                              <b style={{ color: brand.textSecondary }}>Aprobador{r.req_usuario_aprueba ? ` (${r.req_usuario_aprueba})` : ""}:</b> {r.req_comentario_aprobacion}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  ),
                }]}
              />
            </div>
          );
        })()}

        <Form form={ocForm} layout="vertical">
          <Row gutter={16}>
            <Col xs={24} md={12}>
              <Form.Item
                label={
                  <Space size={4}>
                    <span>Ref. Pedido</span>
                    <Tooltip title="Texto que aparece en la cabecera del PDF de la OC. Ej: REQ-2026-001">
                      <InfoCircleOutlined style={{ color: brand.textSecondary, fontSize: 11 }} />
                    </Tooltip>
                  </Space>
                }
              >
                <Input
                  value={refPedidoModal}
                  onChange={(e) => setRefPedidoModal(e.target.value)}
                  placeholder="Ej: REQ-2026-001 (aparece en la cabecera del PDF)"
                  maxLength={300}
                />
              </Form.Item>
            </Col>
            {/* Toggle 1: precios cargados ya incluyen IGV. Si ON, los PU's
                de la tabla se dividen por 1.18 al guardar (BD/PDF esperan
                sin IGV). Para proveedores que cotizan con IGV adentro. */}
            <Col xs={24} md={6}>
              <div style={{ fontSize: 14, marginBottom: 8 }}>
                <Tooltip title="ON: los precios cargados en la tabla incluyen IGV (se dividen por 1.18 al guardar). OFF (estándar): los precios son SIN IGV y el 18% se suma al final.">
                  Precios ingresados incluyen IGV
                </Tooltip>
              </div>
              <Space>
                <Switch
                  checked={preciosConIgvModal}
                  onChange={setPreciosConIgvModal}
                  checkedChildren="Con IGV"
                  unCheckedChildren="Sin IGV"
                />
                <Text type="secondary" style={{ fontSize: 11 }}>
                  {preciosConIgvModal ? "PU's traen IGV adentro" : "Modo estándar"}
                </Text>
              </Space>
            </Col>
            {/* Toggle 2: la OC entera está exonerada de IGV (importaciones,
                proveedores no domiciliados, etc.). Persistido por-OC. */}
            <Col xs={24} md={6}>
              <div style={{ fontSize: 14, marginBottom: 8 }}>
                <Tooltip title="ON (estándar): el total incluye IGV (18%). OFF: la OC es EXONERADA — no se suma el 18% (caso EEUU / importaciones / proveedores no domiciliados).">
                  Aplicar IGV a esta OC
                </Tooltip>
              </div>
              <Space>
                <Switch
                  checked={aplicaIgvModal}
                  onChange={setAplicaIgvModal}
                  checkedChildren="Con IGV"
                  unCheckedChildren="Sin IGV"
                />
                <Text type={aplicaIgvModal ? "secondary" : "warning"} style={{ fontSize: 11 }}>
                  {aplicaIgvModal ? "Estándar: 18% al total" : "EXONERADA"}
                </Text>
              </Space>
            </Col>
          </Row>

          <Row gutter={16}>
            <Col xs={24} md={12}>
              <Form.Item
                label="Proveedor"
                name="proveedor_id"
                rules={[{ required: true, message: "Selecciona un proveedor" }]}
              >
                <Select
                  placeholder="Seleccionar proveedor"
                  showSearch
                  optionFilterProp="label"
                  // Ordenar: proveedor generico (PROVEEDOR VARIOS/GENERICO)
                  // al tope con marcador ★, resto ordenado alfabetico.
                  // Asi el operario tiene el atajo visible sin scroll para
                  // OCs rapidas con proveedor no catalogado.
                  options={(() => {
                    const esGenerico = (nom: string) => /PROVEEDOR\s*(VARIOS|GEN[EÉ]RICO)/i.test(nom);
                    const genericos = proveedores.filter((p) => esGenerico(p.razon_social));
                    const resto = proveedores.filter((p) => !esGenerico(p.razon_social));
                    return [
                      ...genericos.map((p) => ({ value: p.id, label: `★ ${p.razon_social}` })),
                      ...resto.map((p) => ({ value: p.id, label: p.razon_social })),
                    ];
                  })()}
                  onChange={(provId) => { void aplicarProveedorOC(provId ?? null); }}
                />
              </Form.Item>
              {/* Inputs de override — solo visibles cuando el proveedor
                  seleccionado es el generico (PROVEEDOR VARIOS/GENERICO).
                  Permiten rellenar nombre + RUC del proveedor real de la
                  OC sin crear un registro en la tabla proveedores. */}
              {(() => {
                const provSel = proveedores.find((p) => p.id === proveedorSeleccionadoId);
                const esGenerico = provSel && /PROVEEDOR\s*(VARIOS|GEN[EÉ]RICO)/i.test(provSel.razon_social);
                if (!esGenerico) return null;
                return (
                  <div style={{ marginTop: -8, marginBottom: 12, padding: 12, border: `1px dashed ${brand.textSecondary}`, borderRadius: 6, background: brand.bgPage }}>
                    <Text type="secondary" style={{ fontSize: 11, display: "block", marginBottom: 8 }}>
                      Proveedor <b>VARIOS</b> — completá el nombre y RUC reales del proveedor puntual (opcional). Aparecen en el PDF de la OC pero NO se guardan en el catálogo.
                    </Text>
                    <Row gutter={8}>
                      <Col xs={24} md={14}>
                        <Text style={{ fontSize: 12, display: "block", marginBottom: 4 }}>Nombre del proveedor</Text>
                        <Input
                          size="small"
                          value={proveedorNombreOverride}
                          onChange={(e) => setProveedorNombreOverride(e.target.value)}
                          placeholder="Ej: FERRETERIA EL SOL SAC"
                          maxLength={200}
                        />
                      </Col>
                      <Col xs={24} md={10}>
                        <Text style={{ fontSize: 12, display: "block", marginBottom: 4 }}>RUC</Text>
                        <Input
                          size="small"
                          value={proveedorRucOverride}
                          onChange={(e) => setProveedorRucOverride(e.target.value.replace(/\D/g, "").slice(0, 11))}
                          placeholder="11 dígitos"
                          maxLength={11}
                        />
                      </Col>
                    </Row>
                  </div>
                );
              })()}
            </Col>
            <Col xs={12} md={6}>
              <Form.Item label="Moneda" name="moneda">
                <Select showSearch optionFilterProp="label"
                  options={[
                    { value: "USD", label: "USD" },
                    { value: "SOL", label: "SOL" },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col xs={12} md={6}>
              <Form.Item
                label="Fecha entrega esperada"
                name="fecha_entrega_esperada"
                tooltip="Al cambiarla acá se aplica automáticamente a TODOS los items de arriba. Si necesitás una fecha distinta por item, editala en la fila."
              >
                <DatePicker
                  style={{ width: "100%" }}
                  format="DD/MM/YYYY"
                  // Al cambiar la fecha del header, propagamos a TODOS los
                  // items — pedido del user. Antes había que usar el botón
                  // "Aplicar F. Entrega global a todos los items" arriba de
                  // la tabla. Igual ese botón queda como atajo redundante.
                  onChange={(d) => {
                    if (!d) return;
                    const nuevas: Record<number, Dayjs | null> = {};
                    for (const r of selectedRecords) nuevas[r.id] = d;
                    setFechasItemsModal(nuevas);
                    // También a los items libres ya agregados: antes solo se
                    // propagaba a los items de req y las filas libres
                    // conservaban la fecha vieja (o ninguna).
                    setItemsLibresModal((prev) => prev.map((x) => ({ ...x, fecha_entrega: d })));
                  }}
                />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={16}>
            <Col xs={12} md={6}>
              <div style={{ fontSize: 14, marginBottom: 8 }}>Tipo de pago</div>
              <Select
                value={tipoPagoModal ?? undefined}
                onChange={(v) => {
                  setTipoPagoModal(v);
                  if (v === "CONTADO") setDiasCreditoModal(0);
                }}
                placeholder="Elegí (opcional)"
                allowClear
                options={[
                  { value: "CONTADO", label: "Contado" },
                  { value: "CREDITO", label: "Crédito" },
                  { value: "CHEQUE_FECHADO", label: "Cheque fechado" },
                  { value: "TRANSFERENCIA", label: "Transferencia" },
                  { value: "ADELANTO", label: "Adelanto" },
                ]}
                style={{ width: "100%" }}
              />
            </Col>
            <Col xs={12} md={6}>
              <div style={{ fontSize: 14, marginBottom: 8 }}>Días de crédito</div>
              <Select
                value={diasCreditoModal ?? undefined}
                onChange={(v) => setDiasCreditoModal(v == null ? null : Number(v))}
                placeholder="—"
                allowClear
                disabled={tipoPagoModal !== "CREDITO" && tipoPagoModal !== "CHEQUE_FECHADO"}
                options={[15, 30, 45, 60, 90, 120].map((d) => ({ value: d, label: `${d} días` }))}
                style={{ width: "100%" }}
              />
            </Col>
            <Col xs={24} md={12}>
              <Form.Item label="Observaciones" name="observaciones" style={{ marginBottom: 0 }}>
                <TextArea rows={2} placeholder="Notas adicionales..." />
              </Form.Item>
            </Col>
          </Row>

          {/* Guía de remisión opcional. Se sube DESPUÉS de crear la OC
              (necesitamos compra_id). Si el usuario no adjunta nada, la OC
              se crea normalmente sin guía. */}
          <Divider style={{ margin: "12px 0" }} />
          <div style={{ marginTop: 8 }}>
            <Text strong style={{ fontSize: 13 }}>
              <PaperClipOutlined /> Guía de remisión <Text type="secondary" style={{ fontSize: 11, fontWeight: 400 }}>(opcional)</Text>
            </Text>
            <div style={{ marginTop: 6, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <Upload
                beforeUpload={(file) => {
                  setArchivoGuiaModal(file);
                  return false;
                }}
                onRemove={() => setArchivoGuiaModal(null)}
                fileList={archivoGuiaModal ? [{
                  uid: "-1",
                  name: archivoGuiaModal.name,
                  status: "done" as const,
                  size: archivoGuiaModal.size,
                }] : []}
                accept=".pdf,.jpg,.jpeg,.png"
                maxCount={1}
              >
                <Button icon={<UploadOutlined />}>
                  {archivoGuiaModal ? "Cambiar archivo" : "Adjuntar guía (PDF / imagen)"}
                </Button>
              </Upload>
              <Text type="secondary" style={{ fontSize: 11 }}>
                Si la cargás acá, queda asociada a la OC apenas se cree. Si no, podés subirla después desde <b>Compras</b>.
              </Text>
            </div>
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
            <Button onClick={() => setModalOpen(false)}>Cancelar</Button>
            <Button
              type="primary"
              icon={<DollarOutlined />}
              loading={creatingOC}
              onClick={generarOC}
            >
              Generar OC
            </Button>
          </div>
        </Form>
      </Modal>

      {/* ── Modal "Consumir de Almacén Abierto" (BC Bering, etc.) ───── */}
      <Modal
        title={
          <Space>
            <InboxOutlined style={{ color: brand.cyan }} />
            <span>Consumir de Almacén Abierto ({selectedRows.length} item{selectedRows.length !== 1 ? "s" : ""} seleccionado{selectedRows.length !== 1 ? "s" : ""})</span>
          </Space>
        }
        open={modalAbiertaOpen}
        onCancel={() => setModalAbiertaOpen(false)}
        width={modalWidth(screens, 900)}
        confirmLoading={consumiendoAbierta}
        okText={`Consumir ${matchReqsConOCAbierta(ocsAbiertas.find((o) => o.id === ocAbiertaSel)).filter((m) => m.detalle && m.cantidadAConsumir > 0 && !m.error).length} item(s)`}
        cancelText="Cancelar"
        okButtonProps={{
          disabled: !ocAbiertaSel
            || matchReqsConOCAbierta(ocsAbiertas.find((o) => o.id === ocAbiertaSel)).filter((m) => m.detalle && m.cantidadAConsumir > 0 && !m.error).length === 0,
        }}
        onOk={confirmarConsumirAbierta}
        destroyOnHidden
      >
        {loadingAbiertas ? (
          <div style={{ textAlign: "center", padding: 40 }}>
            <Spin tip="Cargando OCs abiertas..." />
          </div>
        ) : ocsAbiertas.length === 0 ? (
          <Empty
            description={
              <span>
                No hay OCs marcadas como <b>almacén abierto</b> con stock disponible.
                <br />
                <Text type="secondary" style={{ fontSize: 12 }}>
                  Importá un PDF (ej. BC Bering 4504281587) con el script para crear una.
                </Text>
              </span>
            }
          />
        ) : (
          <>
            <Form.Item label="OC Almacén Abierto" style={{ marginBottom: 12 }}>
              <Select
                value={ocAbiertaSel ?? undefined}
                onChange={(v) => setOcAbiertaSel(v ?? null)}
                placeholder="Elegí una OC"
                style={{ width: "100%" }}
                options={ocsAbiertas.map((oc) => ({
                  value: oc.id,
                  // Display: priorizamos `fuente_display` (que sale de
                  // compra.nombre — "BC BEARING — OC Abierta M260033") sobre
                  // el nombre del proveedor de la tabla. Decisión del user:
                  // la fuente real (BC Bearing) NO está en la tabla de
                  // proveedores; solo en la compra.
                  label: `${oc.numero_po} — ${oc.fuente_display} · ${oc.items.filter((i) => i.stock_disponible > 0).length}/${oc.items.length} items con stock`,
                }))}
              />
            </Form.Item>

            {ocAbiertaSel && (() => {
              const oc = ocsAbiertas.find((o) => o.id === ocAbiertaSel)!;
              const matches = matchReqsConOCAbierta(oc);
              const validos = matches.filter((m) => m.detalle && m.cantidadAConsumir > 0 && !m.error);
              const inválidos = matches.filter((m) => !m.detalle || m.error || m.cantidadAConsumir === 0);
              return (
                <>
                  <Alert
                    type="info"
                    showIcon
                    style={{ marginBottom: 12 }}
                    title={`${validos.length} item(s) se pueden consumir · ${inválidos.length} no aplican`}
                    description={
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        Cantidad referencial restante en la OC: {oc.items.reduce((s, i) => s + i.stock_disponible, 0)} unidades (se puede consumir por encima). Los items inválidos abajo no se procesarán.
                      </Text>
                    }
                  />

                  <Table
                    size="small"
                    rowKey={(r) => r.req.id}
                    dataSource={matches}
                    pagination={false}
                    scroll={{ x: 700, y: 320 }}
                    columns={[
                      {
                        title: "Req", key: "req", width: 90,
                        render: (_v, m) => <Tag color={brand.navy}>{m.req.nro_req ?? `#${m.req.id}`}/{m.req.item_req ?? "-"}</Tag>,
                      },
                      {
                        title: "Material", key: "mat", width: 260,
                        render: (_v, m) => (
                          <div>
                            <div style={{ fontSize: 12 }}><b>{m.req.material_codigo ?? "(sin código)"}</b></div>
                            <div style={{ fontSize: 11, color: brand.textSecondary }}>{m.req.descripcion?.slice(0, 60)}</div>
                          </div>
                        ),
                      },
                      {
                        // NP del material en la OC abierta — es la referencia
                        // que usa logística para identificar qué item está
                        // saliendo del stock fijo.
                        title: "NP (OC abierta)", key: "np", width: 130,
                        render: (_v, m) => m.detalle?.np
                          ? <Tag style={{ margin: 0, fontFamily: "monospace" }}>{m.detalle.np}</Tag>
                          : <Text type="secondary" style={{ fontSize: 11 }}>—</Text>,
                      },
                      {
                        title: "Pedido", key: "ped", width: 70, align: "right",
                        render: (_v, m) => Number(m.req.cantidad),
                      },
                      {
                        title: "Stock OC", key: "stock", width: 80, align: "right",
                        render: (_v, m) => m.detalle ? m.detalle.stock_disponible : "—",
                      },
                      {
                        title: "A consumir", key: "consumir", width: 90, align: "right",
                        render: (_v, m) => m.error
                          ? <Text type="secondary">—</Text>
                          : <b style={{ color: brand.success ?? "#52c41a" }}>{m.cantidadAConsumir}</b>,
                      },
                      {
                        title: "Precio fijo OC", key: "precio", width: 110, align: "right",
                        render: (_v, m) => m.detalle ? `${oc.moneda} ${m.detalle.precio_unitario.toFixed(2)}` : "—",
                      },
                      {
                        title: "Estado", key: "estado", width: 200,
                        render: (_v, m) => m.error
                          ? <Tag color="orange" style={{ whiteSpace: "normal" }}>{m.error}</Tag>
                          : "aviso" in m && m.aviso
                            ? <Tag color="gold" style={{ whiteSpace: "normal" }}>OK · {m.aviso}</Tag>
                            : <Tag color="green">OK</Tag>,
                      },
                    ]}
                  />

                  <Form.Item label="Comentarios" style={{ marginTop: 12, marginBottom: 0 }}>
                    <Input.TextArea
                      rows={2}
                      placeholder="Ej. Salida de stock para mantenimiento del 10/06"
                      value={comentariosAbierta}
                      onChange={(e) => setComentariosAbierta(e.target.value)}
                      maxLength={500}
                    />
                  </Form.Item>
                </>
              );
            })()}
          </>
        )}
      </Modal>

      {/* Modal Dividir Cantidad */}
      <Modal
        title={
          <Space>
            <ScissorOutlined style={{ color: brand.cyan }} />
            Dividir Cantidad — {modalDividir?.material_codigo || "Item"}
          </Space>
        }
        open={!!modalDividir}
        onCancel={cerrarModalDividir}
        width={modalWidth(screens, 600)}
        footer={null}
      >
        {modalDividir && (
          <div>
            <Card size="small" style={{ background: brand.bgPage, marginBottom: 12 }}>
              <Row gutter={[16, 8]}>
                <Col xs={24} sm={12}>
                  <Text type="secondary" style={{ fontSize: 12 }}>Descripción</Text>
                  <div style={{ fontWeight: 600 }}>{modalDividir.material_nombre || modalDividir.descripcion}</div>
                </Col>
                <Col xs={12} sm={6}>
                  <Statistic title="Cantidad Original" value={Number(modalDividir.cantidad)} />
                </Col>
                <Col xs={12} sm={6}>
                  <Statistic
                    title="Suma Actual"
                    value={partesDividir.reduce((s, p) => s + Number(p || 0), 0)}
                    styles={{
                      content: {
                        color: partesDividir.reduce((s, p) => s + Number(p || 0), 0) === Number(modalDividir.cantidad)
                          ? "#52c41a"
                          : "#faad14",
                      },
                    }}
                  />
                </Col>
              </Row>
            </Card>

            <Text strong>Partes (suma debe igualar la cantidad original):</Text>
            <div style={{ marginTop: 8, marginBottom: 12 }}>
              <Space wrap>
                {partesDividir.map((p, i) => (
                  <Space key={i} size={4}>
                    <InputNumber
                      min={1}
                      max={Number(modalDividir.cantidad)}
                      value={p}
                      onChange={(val) => {
                        const nuevas = [...partesDividir];
                        nuevas[i] = Number(val) || 1;
                        setPartesDividir(nuevas);
                      }}
                      style={{ width: 80 }}
                    />
                    {partesDividir.length > 2 && (
                      <Button
                        icon={<MinusOutlined />}
                        size="small"
                        onClick={() => setPartesDividir(partesDividir.filter((_, idx) => idx !== i))}
                      />
                    )}
                  </Space>
                ))}
                <Button
                  icon={<PlusOutlined />}
                  size="small"
                  onClick={() => setPartesDividir([...partesDividir, 1])}
                  disabled={partesDividir.length >= Number(modalDividir.cantidad)}
                >
                  Agregar parte
                </Button>
              </Space>
            </div>

            <Divider style={{ margin: "12px 0" }} />

            <Text strong>Sugerencias rápidas:</Text>
            <div style={{ marginTop: 8, display: "flex", flexWrap: "wrap", gap: 8 }}>
              {sugerenciaDividir(Number(modalDividir.cantidad)).map((sug, idx) => (
                <Button key={idx} size="small" onClick={() => setPartesDividir(sug)}>
                  {sug.join(" + ")}
                </Button>
              ))}
            </div>

            <Card size="small" style={{ marginTop: 16, background: "#fffbe6", border: "1px solid #ffe58f" }}>
              <Text style={{ fontSize: 12 }}>
                <InfoCircleOutlined /> Después de dividir, cada parte quedará como un requerimiento independiente
                y podrás asignarlas a diferentes proveedores o seleccionarlas por separado al crear OCs.
              </Text>
            </Card>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
              <Button onClick={cerrarModalDividir}>Cancelar</Button>
              <Button
                type="primary"
                icon={<ScissorOutlined />}
                loading={dividiendo}
                onClick={ejecutarDividir}
              >
                Dividir en {partesDividir.length} partes
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* ── Modal Importar desde otra OC (sub-modal del Crear OC) ──────── */}
      <Modal
        title={
          <Space>
            <CopyOutlined style={{ color: brand.cyan }} />
            Importar items desde otra OC
          </Space>
        }
        open={modalImportarOC}
        onCancel={() => setModalImportarOC(false)}
        okText="Importar"
        cancelText="Cancelar"
        okButtonProps={{ disabled: ocImportarSel == null }}
        confirmLoading={cargandoImportar}
        onOk={async () => {
          if (ocImportarSel == null) return;
          setCargandoImportar(true);
          try {
            const res = await fetch(`/api/compras/${ocImportarSel}`);
            const j = await res.json();
            const items = j.data?.detalles ?? [];
            // Cada CompraDetalle (catalogado) o repuesto se convierte en item libre.
            const nuevos: ItemLibreModal[] = items.map((det: { material?: { codigo?: string; descripcion?: string } | null; cantidad: number | string; precio_unitario: number | string }) => ({
              id: genIdLibre(),
              codigo: det.material?.codigo ?? "",
              descripcion: det.material?.descripcion ?? "",
              unidad_medida: "UNIDAD",
              cantidad: Number(det.cantidad ?? 0),
              precio_unitario: Number(det.precio_unitario ?? 0),
              // Hereda la F. Entrega global del header (ver "Agregar fila").
              fecha_entrega: (ocForm.getFieldValue("fecha_entrega_esperada") as Dayjs | null | undefined) ?? null,
            }));
            if (nuevos.length === 0) {
              message.warning("Esa OC no tiene items para importar");
              return;
            }
            setItemsLibresModal((prev) => [...prev, ...nuevos]);
            message.success(`${nuevos.length} item(s) importados como filas libres. Podés editarlos antes de generar la OC.`);
            setModalImportarOC(false);
          } catch (e) {
            message.error(e instanceof Error ? e.message : "Error al importar");
          } finally {
            setCargandoImportar(false);
          }
        }}
        width={modalWidth(screens, 640)}
        destroyOnHidden
      >
        <Text type="secondary" style={{ fontSize: 12 }}>
          Selecciona una OC de plantilla. Sus items se copiarán como filas
          libres editables. No se vinculan a ningún req — son nuevos items
          de esta OC.
        </Text>
        <div style={{ marginTop: 12 }}>
          <Select
            showSearch
            placeholder="Buscar OC por número, proveedor o nombre…"
            optionFilterProp="label"
            value={ocImportarSel ?? undefined}
            onChange={setOcImportarSel}
            loading={cargandoImportar}
            style={{ width: "100%" }}
            options={ocsImportables.map((o) => ({
              value: o.id,
              label: `${o.numero_po}${o.proveedor_nombre ? " · " + o.proveedor_nombre : ""}${o.nombre ? " — " + o.nombre : ""} (${o.n_items} items)`,
            }))}
          />
        </div>
      </Modal>

      {/* ── Modal Consumir de Almacén ─────────────────────────────────── */}
      {/* Modal "Vincular material" — para reqs sin material_id (creados como CAD
          o sin vincular). Permite asociarlos a un Material del catálogo. */}
      <Modal
        title={
          <Space>
            <LinkOutlined style={{ color: brand.cyan }} />
            Vincular material — {modalVincular?.nro_req ?? `#${modalVincular?.id ?? ""}`}/{modalVincular?.item_req ?? ""}
          </Space>
        }
        open={!!modalVincular}
        onCancel={() => setModalVincular(null)}
        onOk={confirmarVincular}
        confirmLoading={vinculando}
        okText="Vincular"
        okButtonProps={{ disabled: materialIdAVincular == null }}
        cancelText="Cancelar"
        width={modalWidth(screens, 620)}
        destroyOnHidden
      >
        <div style={{ marginBottom: 12 }}>
          <Text type="secondary" style={{ fontSize: 12 }}>
            Descripción actual del req: <b>{modalVincular?.descripcion ?? "—"}</b>
          </Text>
        </div>
        <div style={{ marginBottom: 12 }}>
          <div style={{ fontSize: 13, marginBottom: 6 }}>Material del catálogo</div>
          <Select
            showSearch
            placeholder="Buscar por código, descripción o N/P..."
            optionFilterProp="label"
            value={materialIdAVincular ?? undefined}
            onChange={(v) => setMaterialIdAVincular(v)}
            options={materialesVincular.map((m) => ({
              value: m.material_id,
              label: `${m.codigo} — ${m.descripcion}${m.np ? ` · NP ${m.np}` : ""}`,
            }))}
            style={{ width: "100%" }}
            virtual
          />
        </div>
        <Text type="secondary" style={{ fontSize: 11 }}>
          Al vincular: el tipo del req cambia a <b>MAC</b>, se asigna el material
          y se hereda unidad/fabricante. Si el req no tenía precio, se copia el
          del catálogo.
        </Text>
      </Modal>

      <Modal
        title={
          <Space>
            <InboxOutlined style={{ color: brand.cyan }} />
            Consumir de Almacén — {modalConsumir?.material_codigo || "Item"}
          </Space>
        }
        open={!!modalConsumir}
        onCancel={() => setModalConsumir(null)}
        onOk={confirmarConsumirDeAlmacen}
        confirmLoading={consumiendo}
        okText="Consumir"
        okButtonProps={{ disabled: consumirZonaId == null }}
        cancelText="Cancelar"
        width={modalWidth(screens, 560)}
        destroyOnHidden
      >
        {modalConsumir && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ fontSize: 13, color: brand.textSecondary }}>
              <div>
                <b>{modalConsumir.material_codigo}</b> · {modalConsumir.material_nombre ?? modalConsumir.descripcion ?? ""}
              </div>
              <div style={{ marginTop: 4 }}>
                Pedido: <b>{modalConsumir.cantidad} {modalConsumir.unidad_medida ?? ""}</b>
                {modalConsumir.numero_ot && (
                  <> · OT: <Tag color={brand.navy}>{modalConsumir.numero_ot}</Tag></>
                )}
              </div>
            </div>

            <Row gutter={12}>
              <Col span={12}>
                <Text strong style={{ display: "block", marginBottom: 4 }}>
                  Zona del almacén <Text type="danger">*</Text>
                </Text>
                <Select
                  value={consumirZonaId ?? undefined}
                  onChange={(v) => { setConsumirZonaId(v); setConsumirPosicionId(null); }}
                  placeholder="Elegir zona"
                  style={{ width: "100%" }}
                  options={zonas.map((z) => ({ value: z.id, label: `${z.codigo} — ${z.nombre}` }))}
                />
              </Col>
              <Col span={12}>
                <Text strong style={{ display: "block", marginBottom: 4 }}>
                  Posición                </Text>
                <Select
                  value={consumirPosicionId ?? undefined}
                  onChange={(v) => setConsumirPosicionId(v ?? null)}
                  placeholder={consumirZonaId == null ? "Elegí zona primero" : "Ej. A1"}
                  disabled={consumirZonaId == null}
                  allowClear
                  showSearch
                  optionFilterProp="label"
                  style={{ width: "100%" }}
                  options={posicionesDeZona.map((p) => ({
                    value: p.id,
                    label: p.nombre ? `${p.codigo} — ${p.nombre}` : p.codigo,
                  }))}
                />
              </Col>
            </Row>

            <Row gutter={12}>
              <Col span={12}>
                <Text strong style={{ display: "block", marginBottom: 4 }}>
                  Cantidad a consumir
                </Text>
                <InputNumber
                  style={{ width: "100%" }}
                  min={0.01}
                  max={modalConsumir.cantidad}
                  value={consumirCantidad ?? undefined}
                  onChange={(v) => setConsumirCantidad(typeof v === "number" ? v : null)}
                  placeholder={String(modalConsumir.cantidad)}
                />
                <Text type="secondary" style={{ fontSize: 11 }}>
                  Si dejás vacío usa la cantidad pedida ({modalConsumir.cantidad}).
                </Text>
              </Col>
              <Col span={12}>
                <Text strong style={{ display: "block", marginBottom: 4 }}>
                  Observación                </Text>
                <Input
                  value={consumirObs}
                  onChange={(e) => setConsumirObs(e.target.value)}
                  placeholder="Ej. entregado a técnico Juan"
                  maxLength={300}
                />
              </Col>
            </Row>

            <Alert
              type="info"
              showIcon
              title="El requerimiento pasará a estado CONSUMIDO_ALMACEN y ya no podrá volver a sacarse de stock."
            />
          </div>
        )}
      </Modal>

      {/* ── Modal Caja Chica ── */}
      <Modal
        title={
          <Space>
            <DollarOutlined style={{ color: brand.success }} />
            <span>Pagar con Caja Chica — {modalCajaChica?.material_codigo || modalCajaChica?.descripcion?.slice(0, 30) || "Item"}</span>
          </Space>
        }
        open={!!modalCajaChica}
        onCancel={() => setModalCajaChica(null)}
        onOk={confirmarCajaChica}
        confirmLoading={pagandoCaja}
        okText="Marcar como pagado"
        // Botón deshabilitado mientras el monto no sea válido. La validación
        // dura está en confirmarCajaChica + backend (defensa en profundidad).
        okButtonProps={{ type: "primary", disabled: cajaMonto == null || !(cajaMonto > 0) }}
        cancelText="Cancelar"
        destroyOnHidden
        width={520}
      >
        {modalCajaChica && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ background: "#fafafa", padding: 10, borderRadius: 4, fontSize: 12 }}>
              <div>
                <b>{modalCajaChica.material_codigo ?? "—"}</b> · {modalCajaChica.material_nombre ?? modalCajaChica.descripcion ?? ""}
              </div>
              <div style={{ color: brand.textSecondary, marginTop: 4 }}>
                Cantidad: <b>{modalCajaChica.cantidad} {modalCajaChica.unidad_medida ?? ""}</b>
                {modalCajaChica.numero_ot && (
                  <> · OT: <Tag color={brand.navy}>{modalCajaChica.numero_ot}</Tag></>
                )}
              </div>
            </div>

            <Row gutter={8}>
              <Col span={14}>
                <div style={{ fontSize: 12, color: brand.textSecondary, marginBottom: 2 }}>
                  Monto unitario pagado <span style={{ color: "#cf1322" }}>*</span>
                </div>
                <InputNumber
                  value={cajaMonto}
                  onChange={(v) => setCajaMonto(v == null ? null : Number(v))}
                  min={0.01}
                  step={0.01}
                  precision={2}
                  style={{ width: "100%" }}
                  placeholder="0.00"
                  status={cajaMonto == null || !(cajaMonto > 0) ? "error" : undefined}
                />
              </Col>
              <Col span={10}>
                <div style={{ fontSize: 12, color: brand.textSecondary, marginBottom: 2 }}>Moneda</div>
                <Select
                  value={cajaMoneda}
                  onChange={setCajaMoneda}
                  style={{ width: "100%" }}
                  options={[
                    { value: "SOL", label: "SOL (S/)" },
                    { value: "USD", label: "USD (US$)" },
                  ]}
                />
              </Col>
            </Row>

            <div>
              <div style={{ fontSize: 12, color: brand.textSecondary, marginBottom: 2 }}>Proveedor (opcional)</div>
              <Input
                value={cajaProveedor}
                onChange={(e) => setCajaProveedor(e.target.value)}
                placeholder="Ej. Ferretería La Esquina"
                maxLength={200}
              />
            </div>

            <div>
              <div style={{ fontSize: 12, color: brand.textSecondary, marginBottom: 2 }}>N° comprobante / boleta (opcional)</div>
              <Input
                value={cajaComprobante}
                onChange={(e) => setCajaComprobante(e.target.value)}
                placeholder="Ej. B001-12345"
                maxLength={100}
              />
            </div>

            <div>
              <div style={{ fontSize: 12, color: brand.textSecondary, marginBottom: 2 }}>Observación (opcional)</div>
              <Input.TextArea
                value={cajaObs}
                onChange={(e) => setCajaObs(e.target.value)}
                rows={2}
                maxLength={500}
                showCount
              />
            </div>

            <Alert
              type="success"
              showIcon
              title="Se marcará como ENTREGADO inmediatamente. No pasa por OC ni por despacho — el técnico ya recibió el material."
            />
          </div>
        )}
      </Modal>

      {/* ── Modal Caja Chica MASIVA ── */}
      <Modal
        title={
          <Space>
            <DollarOutlined style={{ color: brand.success }} />
            <span>Pagar con Caja Chica — {cajaLote?.length ?? 0} item(s)</span>
          </Space>
        }
        open={!!cajaLote}
        onCancel={() => setCajaLote(null)}
        onOk={confirmarCajaChicaLote}
        confirmLoading={pagandoCaja}
        okText={`Marcar ${cajaLote?.length ?? 0} como pagados`}
        okButtonProps={{ type: "primary", disabled: !cajaLoteCompleto }}
        cancelText="Cancelar"
        destroyOnHidden
        width={modalWidth(screens, 760)}
      >
        {cajaLote && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <Table<Requerimiento>
              rowKey="id"
              size="small"
              pagination={false}
              dataSource={cajaLote}
              scroll={{ x: 640, y: 300 }}
              columns={[
                { title: "Req / Item", key: "req", width: 110, render: (_, r) => `${r.nro_req ?? "—"}/${r.item_req ?? "—"}` },
                {
                  title: "Descripción", key: "desc", ellipsis: true,
                  render: (_, r) => <><b>{r.material_codigo ?? ""}</b> {r.material_nombre ?? r.descripcion ?? ""}</>,
                },
                { title: "Cant.", key: "cant", width: 80, render: (_, r) => `${r.cantidad} ${r.unidad_medida ?? ""}` },
                {
                  title: <>Monto unit. <span style={{ color: brand.error }}>*</span></>, key: "monto", width: 140,
                  render: (_, r) => (
                    <InputNumber
                      size="small"
                      value={cajaMontos[r.id] ?? null}
                      onChange={(v) => setCajaMontos((m) => ({ ...m, [r.id]: v == null ? null : Number(v) }))}
                      min={0.01}
                      step={0.01}
                      precision={2}
                      style={{ width: "100%" }}
                      placeholder="0.00"
                      status={(cajaMontos[r.id] ?? 0) > 0 ? undefined : "error"}
                    />
                  ),
                },
              ]}
            />

            <Row gutter={8}>
              <Col xs={24} sm={8}>
                <div style={{ fontSize: 12, color: brand.textSecondary, marginBottom: 2 }}>Moneda</div>
                <Select
                  value={cajaMoneda}
                  onChange={setCajaMoneda}
                  style={{ width: "100%" }}
                  options={[
                    { value: "SOL", label: "SOL (S/)" },
                    { value: "USD", label: "USD (US$)" },
                  ]}
                />
              </Col>
              <Col xs={24} sm={16}>
                <div style={{ fontSize: 12, color: brand.textSecondary, marginBottom: 2 }}>Proveedor (opcional)</div>
                <Input
                  value={cajaProveedor}
                  onChange={(e) => setCajaProveedor(e.target.value)}
                  placeholder="Ej. Ferretería La Esquina"
                  maxLength={200}
                />
              </Col>
            </Row>

            <div>
              <div style={{ fontSize: 12, color: brand.textSecondary, marginBottom: 2 }}>N° comprobante / boleta (opcional)</div>
              <Input
                value={cajaComprobante}
                onChange={(e) => setCajaComprobante(e.target.value)}
                placeholder="Ej. B001-12345"
                maxLength={100}
              />
            </div>

            <div>
              <div style={{ fontSize: 12, color: brand.textSecondary, marginBottom: 2 }}>Observación (opcional)</div>
              <Input.TextArea
                value={cajaObs}
                onChange={(e) => setCajaObs(e.target.value)}
                rows={2}
                maxLength={500}
                showCount
              />
            </div>

            <Alert
              type="success"
              showIcon
              title="Todos quedan ENTREGADOS inmediatamente, con el mismo comprobante. No pasan por OC ni por despacho."
            />
          </div>
        )}
      </Modal>
    </div>
  );
}
