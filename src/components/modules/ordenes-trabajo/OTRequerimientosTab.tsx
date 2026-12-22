"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Table, Button, Tag, Space, Modal, Form, Input, InputNumber, Select, DatePicker, AutoComplete,
  message, Popconfirm, Tooltip, Empty, Alert, Row, Col, Typography, Radio, Card, Popover, Pagination, Upload,
} from "antd";
import {
  PlusOutlined, ReloadOutlined, CloseOutlined, SaveOutlined,
  EditOutlined, DeleteOutlined, FileSyncOutlined, SendOutlined,
  PaperClipOutlined, CalendarOutlined, ThunderboltOutlined,
  EyeOutlined, SortAscendingOutlined, SortDescendingOutlined, SearchOutlined, StopOutlined,
  ExclamationCircleOutlined, DownloadOutlined, UploadOutlined,
} from "@ant-design/icons";
import { descargarFormatoRequerimiento, leerExcelRequerimiento, MAX_ITEMS_REQ } from "@/lib/requerimientos-excel";
import type { ColumnsType } from "antd/es/table";
import dayjs from "dayjs";
import { dateOnlyLocal, formatDateOnly } from "@/lib/dates";
import { brand } from "@/lib/theme";
import { useResponsive, modalWidth } from "@/lib/responsive";
import { useCachedFetch } from "@/lib/useCachedFetch";
import { esServicioCromado, observacionesConMedidas, type MedidasCromado } from "@/lib/medidas-cromado";
import {
  useColumnasOcultas,
  ColumnasToggleButton,
  visibleColumns,
  filtroPorColumna,
  useRangoFechas,
  RangoFechasFiltro,
  dentroDeRango,
  useColumnasRedimensionables,
} from "@/lib/tables";
import { uploadToR2 } from "@/lib/r2-client";
import { R2FileLink } from "@/components/R2FileLink";
import FabricanteSelect from "@/components/FabricanteSelect";
import {
  ServicioEstadoCell, ServicioSeguimientoDrawer, useServicioSeguimiento, type ServicioSer,
} from "@/components/modules/servicios/ServicioSeguimiento";

// Cantidad efectiva: con OC manda la de la OC (oc_cantidad), igual que el
// precio. Antes la columna/subtotal usaban la del req → la OT decía 18 ×
// 1,749 mientras la OC 260646 decía 20 × 1,749 (2026-12-22).
function cantidadEfectiva(r: { cantidad: string; po_id: number | null; oc_cantidad?: string | null }): number {
  if (r.po_id != null && r.oc_cantidad != null && Number.isFinite(Number(r.oc_cantidad))) return Number(r.oc_cantidad);
  return Number(r.cantidad);
}

const { Text } = Typography;

interface RequerimientoRow {
  id: number;
  nro_req: string | null;
  item_req: number | null;
  tipo_codigo: string;
  material_id: number | null;
  material_codigo: string | null;
  material: { codigo: string; descripcion: string; precio?: string | null; moneda_codigo?: string | null } | null;
  cantidad: string;
  unidad_medida: string | null;
  descripcion: string | null;
  texto: string | null;
  fabricante_codigo: string | null;
  fecha_solicitud: string;
  fecha_requerida: string | null;
  precio_unitario: string | null;
  moneda: string | null;
  status_requerimiento_codigo: string | null;
  status_cotizacion_codigo: string | null;
  status_oc_codigo: string | null;
  status_requerimiento: { codigo: string; nombre: string } | null;
  status_cotizacion: { codigo: string; nombre: string } | null;
  status_oc: { codigo: string; nombre: string } | null;
  proveedor: { id: number; razon_social: string } | null;
  compra: { id: number; numero_po: string; fecha_entrega_esperada: string | null; moneda_codigo: string | null } | null;
  adjuntos?: { id: number; nombre_archivo: string; r2_key: string; tamano: number }[];
  po_id: number | null;
  nro_oc: string | null;
  // Precio override desde el editor de OC: cuando el comprador modifica el
  // precio en la OC, queda acá sin pisar `precio_unitario` (el estimado del
  // requerimiento). Es el precio REAL al que se compró.
  oc_precio_unitario: string | null;
  // Cantidad override desde el editor de OC (misma idea que el precio).
  oc_cantidad?: string | null;
  es_adicional: boolean | null;
  observaciones: string | null;
  usuario_solicita: string;
  usuario_envia: string | null;
  fecha_envio_aprobacion: string | null;
  usuario_aprueba: string | null;
  fecha_aprobacion: string | null;
}

interface MaterialOpt {
  material_id: number;
  codigo: string;
  descripcion: string;
  fabricante_codigo: string | null;
  unidad_medida_codigo: string | null;
  precio: string | null;
  moneda_codigo: string | null;
  np: string | null;
}

interface Props {
  otId: number;
  /**
   * Tipo de OT. Determina:
   *   - URLs de la API (/api/ordenes-trabajo vs /api/ordenes-trabajo-internas)
   *   - Endpoint del template (aplicar-template vs aplicar-tasklist)
   *   - Botón "Generar desde template" vs "Aplicar Task List"
   *   - Validación de fecha_requerida contra fecha_recepcion (solo externa)
   *   - Equivalencias cil↔gl en cantidad y precio (solo interna)
   *   - Auto-rescale del precio referencial cuando la UM difiere (solo interna)
   * Default "externa" para compat con callers pre-existentes.
   */
  kind?: "externa" | "interna";
  codRepCodigo?: string | null;
  /** Fecha de recepción de la OT (solo externa). No aplica a OT interna. */
  otFechaRecepcion?: string | null;
  onUpdated?: () => void;
}

// ── Conversión entre unidades equivalentes (regla de OTs internas) ──
// Hoy solo cilindro ↔ galón (1 cil = 55 gal — combustibles/lubricantes HPK).
// Se usa para: mostrar el equivalente al lado de la cantidad y del precio, y
// re-escalar el precio referencial cuando la UM elegida en el draft difiere
// de la UM con la que el material está cotizado en catálogo.
// Solo aplica en modo kind="interna".
const CONVERSION_FACTORES: Record<string, Record<string, number>> = {
  cil: { gl: 55 },
  gl: { cil: 1 / 55 },
};

// Factor "from → to": 55 significa "1 unidad de FROM = 55 unidades de TO".
function factorEntreUM(from: string | null | undefined, to: string | null | undefined): number | null {
  const a = (from ?? "").toLowerCase();
  const b = (to ?? "").toLowerCase();
  if (!a || !b || a === b) return null;
  return CONVERSION_FACTORES[a]?.[b] ?? null;
}

// Equivalencia de una UM convertible: a qué unidad se traduce y con qué factor.
function equivalenteUM(um: string | null | undefined): { to: string; factor: number } | null {
  const u = (um ?? "").toLowerCase();
  if (u === "cil") return { to: "gl", factor: 55 };
  if (u === "gl") return { to: "cil", factor: 1 / 55 };
  return null;
}

// Formatea un número con hasta 4 decimales, sin ceros a la derecha.
const sinTildes = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** ¿El item coincide con el texto buscado? Todas las palabras deben aparecer. */
function coincideBusqueda(r: RequerimientoRow, busqueda: string): boolean {
  const palabras = sinTildes(busqueda).split(/\s+/).filter(Boolean);
  if (palabras.length === 0) return true;
  const texto = sinTildes([
    r.nro_req, r.material_codigo, r.material?.descripcion, r.descripcion, r.texto,
    r.fabricante_codigo, r.observaciones, r.proveedor?.razon_social, r.compra?.numero_po,
  ].filter(Boolean).join(" "));
  return palabras.every((p) => texto.includes(p));
}

/**
 * Motivo por el que logística devolvió el item a revisión. El endpoint
 * /observar lo anexa a `observaciones` como
 * "DEVUELTO A REVISIÓN el <fecha> por <usuario> — <motivo>"; se toma el último.
 */
function motivoObservado(observaciones: string | null | undefined): { fecha: string; por: string; motivo: string } | null {
  if (!observaciones) return null;
  const re = /DEVUELTO A REVISI[OÓ]N el (\S+) por (.+?) — ([^\n]*)/g;
  let ultimo: RegExpExecArray | null = null;
  for (let m = re.exec(observaciones); m; m = re.exec(observaciones)) ultimo = m;
  return ultimo ? { fecha: ultimo[1], por: ultimo[2], motivo: ultimo[3].trim() } : null;
}

function textoObservado(r: { observaciones: string | null }): string {
  const o = motivoObservado(r.observaciones);
  return o ? `Observado el ${o.fecha} por ${o.por}: ${o.motivo}` : "Observado por logística (sin motivo registrado)";
}

function fmtCant(n: number): string {
  return Number(n.toFixed(4)).toLocaleString("es-PE", { maximumFractionDigits: 4 });
}

const TIPO_COLOR: Record<string, string> = { MAC: "blue", CAD: "orange", SER: "purple" };
const REQ_COLOR: Record<string, string> = {
  BORRADOR: "warning",
  SIN_APROBACION: "default",
  APROBADO: "success",
  DESAPROBADO: "error",
  ANULADO: "default",
  CERRADO: "blue",
};
const COT_COLOR: Record<string, string> = {
  PEND_COT: "default",
  PEND_APROB: "processing",
  APROBADO: "success",
  COMPLETO: "success",
  ANULADO: "error",
};

// Deriva el estado de cotización a partir de los datos relacionados del item
// (precio, OC vinculada, status del requerimiento). El campo `status_cotizacion_codigo`
// en BD se quedaba congelado en "PEND_COT" porque no había triggers que lo
// avancen — esta función calcula el estado "real" al vuelo desde lo que se
// observa: ¿tiene OC? ¿está entregada? ¿tiene precio?
//
// Reglas (en orden de evaluación):
//   1. Requerimiento ANULADO/DESAPROBADO → ANULADO
//   2. Tiene compra (OC) entregada/completa → COMPLETO
//   3. Tiene compra (OC) en cualquier otro estado → APROBADO
//   4. Tiene precio_unitario > 0 pero sin OC → PEND_APROB
//   5. Sin precio y sin OC → PEND_COT
function deriveCot(r: RequerimientoRow): { codigo: string; nombre: string } {
  const reqStatus = r.status_requerimiento_codigo ?? "";
  if (reqStatus === "ANULADO" || reqStatus === "DESAPROBADO") {
    return { codigo: "ANULADO", nombre: "Anulado" };
  }
  if (r.compra) {
    const ocCodigo = r.status_oc?.codigo ?? "";
    if (ocCodigo === "ENTREGADO" || ocCodigo === "COMPLETO") {
      return { codigo: "COMPLETO", nombre: "Completo" };
    }
    return { codigo: "APROBADO", nombre: "Aprobado" };
  }
  const precio = r.precio_unitario != null ? Number(r.precio_unitario) : 0;
  if (Number.isFinite(precio) && precio > 0) {
    return { codigo: "PEND_APROB", nombre: "Pendiente de aprobación" };
  }
  return { codigo: "PEND_COT", nombre: "Pendiente de cotización" };
}
const OC_COLOR: Record<string, string> = {
  PEND_OC: "default",
  PROCESO: "processing",
  ENTREGADO: "success",
  COMPLETO: "success",
  INCOMPLETO: "warning",
  ANULADO: "error",
  DEVOLUCION: "warning",
};

// ── Inputs de texto del borrador con estado LOCAL ─────────────────────────
// El tipeo vive en el propio input y se comitea al draft global recién en
// onBlur. Antes eran controlados contra `draftItems` (estado del tab entero):
// CADA TECLA re-renderizaba la pestaña completa —borrador + los cientos de
// reqs existentes agrupados— y el tipeo se congelaba y aparecía "de golpe"
// (reporte del equipo 2026-08-27; con eventos sintéticos directamente colgaba
// la página). El commit único en blur elimina el re-render por tecla.
// Los cambios EXTERNOS del valor (ej. autollenado de descripción al elegir
// material) se sincronizan ajustando el estado durante el render (patrón
// "derive state from props" de la doc de React).
function DraftTextInput({ value, placeholder, onCommit }: {
  value?: string;
  placeholder?: string;
  onCommit: (v: string) => void;
}) {
  const [local, setLocal] = useState(value ?? "");
  const [prevValue, setPrevValue] = useState(value);
  if (value !== prevValue) {
    setPrevValue(value);
    setLocal(value ?? "");
  }
  return (
    <Input
      size="small"
      placeholder={placeholder}
      value={local}
      onChange={(e) => setLocal(e.target.value)}
      onBlur={() => { if ((value ?? "") !== local) onCommit(local); }}
    />
  );
}

// Ídem para el AutoComplete de servicios (SER): tipeo local; comitea al
// elegir una opción (onSelect) o al salir del campo (onBlur).
function DraftServicioAutoComplete({ value, options, onCommit }: {
  value?: string;
  options: { value: string; label: string }[];
  onCommit: (v: string) => void;
}) {
  const [local, setLocal] = useState(value ?? "");
  const [prevValue, setPrevValue] = useState(value);
  if (value !== prevValue) {
    setPrevValue(value);
    setLocal(value ?? "");
  }
  return (
    <AutoComplete
      size="small"
      placeholder="Tipeá un servicio (ej. SVC Cromado)..."
      value={local}
      onChange={(v) => setLocal(v)}
      onSelect={(v) => { setLocal(String(v)); onCommit(String(v)); }}
      onBlur={() => { if ((value ?? "") !== local) onCommit(local); }}
      options={options}
      filterOption={(input, option) => String(option?.value ?? "").toLowerCase().includes(input.toLowerCase())}
      style={{ width: "100%" }}
    />
  );
}

export default function OTRequerimientosTab({
  otId,
  kind = "externa",
  codRepCodigo,
  otFechaRecepcion,
  onUpdated,
}: Props) {
  // Convención: en interna no aplica fecha_recepcion aunque nos la pasen.
  const otFechaRecepcionEfectiva = kind === "interna" ? null : (otFechaRecepcion ?? null);

  // Prefijo base para las URLs del endpoint. Todas las rutas por-item
  // (/api/requerimientos/[id]/*) son polimórficas y se comparten entre
  // externa e interna, así que no dependen del kind.
  const apiPrefix = kind === "interna"
    ? `/api/ordenes-trabajo-internas/${otId}`
    : `/api/ordenes-trabajo/${otId}`;
  // "Aplicar template" es cod_rep en externa; "aplicar-tasklist" es equipo+PM en interna.
  const aplicarTemplatePath = kind === "interna" ? "aplicar-tasklist" : "aplicar-template";

  const [rows, setRows] = useState<RequerimientoRow[]>([]);
  const [loading, setLoading] = useState(false);
  // Evita doble "Generar desde template" (doble click / carga lenta).
  const [aplicandoTpl, setAplicandoTpl] = useState(false);
  const [roles, setRoles] = useState<string[]>([]);
  const isAdmin = roles.includes("admin");
  // Seguimiento de servicios externos (SER): ciclo salida → cotización →
  // llegada + checklist documental. Columna "Servicio" + drawer.
  const svcSeg = useServicioSeguimiento(kind === "interna" ? { otInternaId: otId } : { otId });
  const [svcDrawer, setSvcDrawer] = useState<number | null>(null);
  const svcSel: ServicioSer | null = svcDrawer != null ? (svcSeg.porRepuesto.get(svcDrawer) ?? null) : null;
  const puedeOperarSvc = isAdmin || roles.includes("logistica");
  // Al cambiar las filas (aprobar, anular, nuevo req) el estado del ciclo
  // puede cambiar (NO_APLICA → pendiente de envío): refrescar el seguimiento.
  useEffect(() => { void svcSeg.reload(); }, [rows, svcSeg.reload]);
  const [messageApi, contextHolder] = message.useMessage();
  const { screens } = useResponsive();
  const [modalApi, modalCtx] = Modal.useModal();
  // Namespaced por kind para que interna y externa mantengan preferencias de
  // columnas separadas (usuarios pueden querer distinto layout por tipo).
  const { ocultas, setOcultas } = useColumnasOcultas(
    kind === "interna" ? "ot-interna-requerimientos-cols-v2" : "ot-requerimientos-cols-v2",
  );
  const { rango: rangoSol, setRango: setRangoSol } = useRangoFechas();
  const { rango: rangoReq, setRango: setRangoReq } = useRangoFechas();
  // Buscador de texto del tab (pedido 2026-10-15: "¿en qué requerimiento
  // pidieron tal sello?"). Busca en descripción, material, nro_req,
  // fabricante, observaciones, proveedor y OC; sin distinguir tildes.
  const [busqueda, setBusqueda] = useState("");

  // Info de la OT interna (equipo + estrategia PM) — habilita "Aplicar Task List".
  // Equivalente al codRepCodigo de las OT externas. Solo se fetchea cuando kind=interna.
  const [otInfoInterna, setOtInfoInterna] = useState<{ equipo_codigo: string | null; estrategia_pm: string | null }>({
    equipo_codigo: null,
    estrategia_pm: null,
  });
  // Estrategias PM (PM1..PM4) exigen equipo — el task list se filtra por
  // equipo + PM. Las estrategias NON-PM en la whitelist (hoy solo
  // PEDIR_SUMI = Almacen de suministros) copian directo desde tabla Tarea
  // por estrategia_id y NO necesitan equipo. Cualquier otra estrategia
  // no-PM queda deshabilitada (mismo criterio que el backend).
  const ACTIVIDADES_NO_PM_HABILITADAS = new Set(["PEDIR_SUMI"]);
  const esEstrategiaPM = !!otInfoInterna.estrategia_pm && /^PM[1-4]$/i.test(otInfoInterna.estrategia_pm);
  const esEstrategiaAlmacen = !!otInfoInterna.estrategia_pm
    && ACTIVIDADES_NO_PM_HABILITADAS.has(otInfoInterna.estrategia_pm.toUpperCase());
  const taskListDisponible = kind === "interna"
    ? (esEstrategiaPM ? !!otInfoInterna.equipo_codigo : esEstrategiaAlmacen)
    : false;
  useEffect(() => {
    if (kind !== "interna") return;
    let cancelado = false;
    (async () => {
      try {
        const res = await fetch(`/api/ordenes-trabajo-internas/${otId}`);
        if (!res.ok) return;
        const j = await res.json();
        if (cancelado) return;
        setOtInfoInterna({
          equipo_codigo: j.data?.equipo_codigo ?? null,
          estrategia_pm: j.data?.estrategia?.actividad_codigo ?? null,
        });
      } catch {
        /* silent */
      }
    })();
    return () => { cancelado = true; };
  }, [kind, otId]);

  // Modal solo para editar 1 item
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  type Adjunto = { id: number; nombre_archivo: string; r2_key: string; tamano: number; fecha_subida: string };
  const [editAdjuntos, setEditAdjuntos] = useState<Adjunto[]>([]);
  const [uploadingFile, setUploadingFile] = useState(false);

  async function fetchAdjuntos(itemId: number) {
    try {
      const res = await fetch(`/api/requerimientos/${itemId}/adjuntos`);
      if (res.ok) {
        const j = await res.json();
        setEditAdjuntos(j.data ?? []);
      }
    } catch { /* noop */ }
  }
  async function subirAdjuntoExistente(file: File) {
    if (!editingId) return;
    setUploadingFile(true);
    try {
      const meta = await uploadToR2({
        file,
        uploadUrlEndpoint: `/api/requerimientos/${editingId}/adjuntos/upload-url`,
      });
      const res = await fetch(`/api/requerimientos/${editingId}/adjuntos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(meta),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        messageApi.error(err?.error ?? "Error al registrar archivo.");
        return;
      }
      messageApi.success("Archivo adjuntado.");
      await fetchAdjuntos(editingId);
    } catch (e) {
      messageApi.error(e instanceof Error ? e.message : "Error al subir archivo.");
    } finally {
      setUploadingFile(false);
    }
  }
  async function eliminarAdjunto(adjuntoId: number) {
    if (!editingId) return;
    const res = await fetch(`/api/requerimientos/${editingId}/adjuntos`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ adjunto_id: adjuntoId }),
    });
    if (!res.ok) {
      messageApi.error("Error al eliminar adjunto.");
      return;
    }
    setEditAdjuntos((prev) => prev.filter((a) => a.id !== adjuntoId));
  }

  // Draft inline: crear nuevo requerimiento con múltiples items
  type DraftItem = {
    id: string; // local UUID
    tipo_codigo: "MAC" | "CAD" | "SER";
    material_codigo?: string;
    servicio_codigo?: string;
    descripcion: string;
    cantidad: number;
    unidad_medida?: string;
    fabricante_codigo?: string;
    fecha_requerida?: dayjs.Dayjs | null;
    observaciones?: string;
    archivos?: File[]; // archivos pendientes de subir
    // Precio referencial para SER y CAD (MAC usa el del catálogo).
    precio_unitario?: number;
    moneda?: "USD" | "SOL";
  };
  const [draftOpen, setDraftOpen] = useState(false);
  // Medidas de vástago de la evaluación (solo OT externa) para autollenar
  // observaciones de los SER de cromado en el borrador. Se piden al abrirlo.
  const [medidasCromado, setMedidasCromado] = useState<MedidasCromado | null>(null);
  useEffect(() => {
    if (!draftOpen || kind === "interna") return;
    let vivo = true;
    fetch(`/api/ordenes-trabajo/${otId}/medidas-cromado`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (vivo) setMedidasCromado(j?.data ?? null); })
      .catch(() => { /* sin medidas: el servidor igual las escribe al guardar */ });
    return () => { vivo = false; };
  }, [draftOpen, kind, otId]);
  const [draftItems, setDraftItems] = useState<DraftItem[]>([]);
  const [draftFilasNuevas, setDraftFilasNuevas] = useState<number>(1);
  const [savingDraft, setSavingDraft] = useState(false);
  // Si está seteado, los items del draft se agregan a este nro_req (en vez de crear uno nuevo).
  const [draftAppendToNroReq, setDraftAppendToNroReq] = useState<string | null>(null);

  function abrirDraft(appendToNroReq: string | null = null) {
    setDraftAppendToNroReq(appendToNroReq);
    setDraftItems([{
      id: crypto.randomUUID(),
      tipo_codigo: "MAC",
      descripcion: "",
      cantidad: 1,
    }]);
    setDraftOpen(true);
  }
  function cerrarDraft() {
    setDraftOpen(false);
    setDraftItems([]);
    setDraftFilasNuevas(1);
    setDraftAppendToNroReq(null);
    setDraftSelected([]);
    setDraftBulkUM(undefined);
    setDraftBulkTipo(undefined);
    setDraftBulkPrecio(undefined);
    setDraftBulkMoneda(undefined);
  }
  // Aplica U.M., Tipo, precio y/o moneda a los items del borrador
  // seleccionados (edición masiva al momento de crear). Cambiar el tipo reusa
  // la limpieza de actualizarDraftItem. El precio/moneda no pisa a un MAC con
  // precio de catálogo en OT externa (ahí el precio es fijo, read-only).
  function aplicarBulkDraft() {
    if (draftSelected.length === 0) return;
    if (!draftBulkUM && !draftBulkTipo && draftBulkPrecio == null && !draftBulkMoneda) {
      messageApi.info("Elegí U.M., Tipo, precio y/o moneda para aplicar.");
      return;
    }
    const sel = new Set(draftSelected);
    let saltadosPrecio = 0;
    setDraftItems((prev) => prev.map((it) => {
      if (!sel.has(it.id)) return it;
      let next = { ...it };
      // Tipo primero (limpia campos dependientes al cambiar de tipo).
      if (draftBulkTipo && draftBulkTipo !== it.tipo_codigo) {
        next = {
          ...next,
          tipo_codigo: draftBulkTipo,
          material_codigo: undefined,
          servicio_codigo: undefined,
          descripcion: "",
          fabricante_codigo: undefined,
          cantidad: 1,
          unidad_medida: undefined,
        };
      }
      if (draftBulkUM) next.unidad_medida = draftBulkUM;
      if (draftBulkPrecio != null || draftBulkMoneda) {
        const mat = next.tipo_codigo === "MAC" && next.material_codigo
          ? materiales.find((m) => m.codigo === next.material_codigo)
          : null;
        if (kind !== "interna" && mat?.precio) {
          saltadosPrecio++;
        } else {
          if (draftBulkPrecio != null) next.precio_unitario = draftBulkPrecio;
          if (draftBulkMoneda) next.moneda = draftBulkMoneda;
        }
      }
      return next;
    }));
    messageApi.success(`Aplicado a ${draftSelected.length} item(s).`);
    if (saltadosPrecio > 0) {
      messageApi.info(`${saltadosPrecio} material(es) con precio de catálogo conservan su precio.`);
    }
    setDraftSelected([]);
    setDraftBulkUM(undefined);
    setDraftBulkTipo(undefined);
    setDraftBulkPrecio(undefined);
    setDraftBulkMoneda(undefined);
  }
  // Agrega N filas vacías de una vez (para reqs largos, no ir de a una).
  function agregarItemDraft(n: number = 1) {
    const total = Math.max(1, Math.min(100, Math.floor(n) || 1));
    setDraftItems((prev) => [
      ...prev,
      ...Array.from({ length: total }, (): DraftItem => ({
        id: crypto.randomUUID(),
        tipo_codigo: "MAC",
        descripcion: "",
        cantidad: 1,
      })),
    ]);
  }
  function quitarItemDraft(id: string) {
    setDraftItems((prev) => prev.filter((it) => it.id !== id));
  }
  // Carga masiva desde Excel: llena el borrador (no guarda). Las filas vacías
  // del borrador se reemplazan; las ya cargadas a mano se conservan.
  const [cargandoExcel, setCargandoExcel] = useState(false);
  async function cargarExcelEnDraft(file: File) {
    setCargandoExcel(true);
    try {
      const { filas, errores } = await leerExcelRequerimiento(file, { materiales, unidades, fabricantes: fabricantesCat });
      const conDatos = draftItems.filter((it) => it.descripcion.trim() || it.material_codigo);
      if (conDatos.length + filas.length > MAX_ITEMS_REQ) {
        modalApi.error({
          title: "Demasiados items",
          content: `El Excel trae ${filas.length} item(s) y el borrador ya tiene ${conDatos.length}. El máximo por requerimiento es ${MAX_ITEMS_REQ}: dividilo en varios requerimientos.`,
        });
        return;
      }
      const nuevos: DraftItem[] = filas.map((f) => {
        const it: DraftItem = {
          id: crypto.randomUUID(),
          tipo_codigo: f.tipo_codigo,
          material_codigo: f.material_codigo,
          descripcion: f.descripcion,
          cantidad: f.cantidad,
          unidad_medida: f.unidad_medida,
          fabricante_codigo: f.fabricante_codigo,
          precio_unitario: f.precio_unitario,
          moneda: f.moneda,
          fecha_requerida: f.fecha_requerida ?? null,
          observaciones: f.observaciones,
        };
        // Igual que a mano: SER de cromado lleva las medidas de la evaluación.
        if (medidasCromado && esServicioCromado(it.tipo_codigo, it.descripcion)) {
          it.observaciones = observacionesConMedidas(it.observaciones, medidasCromado, it.descripcion) ?? undefined;
        }
        return it;
      });
      if (nuevos.length > 0) setDraftItems([...conDatos, ...nuevos]);
      // Resumen por ítem del formulario (no por fila del Excel): qué completar.
      const base = conDatos.length;
      const porCompletar: string[] = [];
      const ajustes: string[] = [];
      filas.forEach((f, i) => {
        const etiqueta = `Ítem ${base + i + 1} (fila ${f.fila} del Excel)`;
        if (f.pendientes.length) porCompletar.push(`${etiqueta}: completar ${f.pendientes.join(", ")}`);
        for (const a of f.avisos) ajustes.push(`${etiqueta}: ${a}`);
      });
      if (errores.length > 0 && nuevos.length === 0) {
        modalApi.error({ title: "No se pudo cargar el Excel", content: errores.join(" ") });
        return;
      }
      if (porCompletar.length === 0 && ajustes.length === 0) {
        messageApi.success(`${nuevos.length} item(s) cargado(s) en el borrador. Revisalos y guardá.`);
      } else {
        (porCompletar.length > 0 ? modalApi.warning : modalApi.info)({
          title: `${nuevos.length} item(s) cargado(s) en el borrador${porCompletar.length ? ` · ${porCompletar.length} por completar antes de guardar` : ""}`,
          width: 680,
          content: (
            <div style={{ maxHeight: 340, overflow: "auto", fontSize: 12 }}>
              {porCompletar.length > 0 && <div style={{ fontWeight: 600, margin: "4px 0" }}>Completar en el formulario:</div>}
              {porCompletar.map((t) => <div key={t}>• {t}</div>)}
              {ajustes.length > 0 && <div style={{ fontWeight: 600, margin: "8px 0 4px" }}>Valores ajustados (revisar):</div>}
              {ajustes.map((t) => <div key={t}>• {t}</div>)}
            </div>
          ),
        });
      }
    } catch {
      messageApi.error("No se pudo leer el archivo. Usá el formato descargado (.xlsx).");
    } finally {
      setCargandoExcel(false);
    }
  }
  function actualizarDraftItem(id: string, patch: Partial<DraftItem>) {
    setDraftItems((prev) => prev.map((it) => {
      if (it.id !== id) return it;
      let next = { ...it, ...patch };
      // Si cambió el tipo: limpiar TODOS los datos dependientes del tipo
      // (material/servicio/descripción/fabricante/cantidad/UM) para evitar arrastrar datos del tipo anterior.
      if (patch.tipo_codigo && patch.tipo_codigo !== it.tipo_codigo) {
        next = {
          ...next,
          material_codigo: undefined,
          servicio_codigo: undefined,
          descripcion: "",
          fabricante_codigo: undefined,
          cantidad: 1,
          unidad_medida: undefined,
        };
      }
      // Si cambió material_codigo: auto-llenar descripcion/fabricante/unidad
      if (patch.material_codigo && patch.material_codigo !== it.material_codigo) {
        const m = materiales.find((x) => x.codigo === patch.material_codigo);
        if (m) {
          next.descripcion = m.descripcion;
          next.fabricante_codigo = m.fabricante_codigo ?? undefined;
          next.unidad_medida = m.unidad_medida_codigo ?? next.unidad_medida ?? "UNIDAD";
        }
      }
      // Si cambió servicio_codigo: auto-llenar descripcion
      if (patch.servicio_codigo && patch.servicio_codigo !== it.servicio_codigo) {
        const s = servicios.find((x) => x.codigo === patch.servicio_codigo);
        if (s) {
          next.descripcion = s.nombre;
        }
      }
      // SER de cromado en OT externa: poner las medidas de vástago de la
      // evaluación en observaciones apenas se elige el servicio (antes solo
      // aparecían después de guardar). Reemplaza la línea, no duplica.
      if (medidasCromado && esServicioCromado(next.tipo_codigo, next.descripcion)) {
        next.observaciones = observacionesConMedidas(next.observaciones, medidasCromado, next.descripcion) ?? undefined;
      }
      // Auto-rescale del precio cuando cambia UM en OTs internas (cil↔gl).
      // El material puede estar cotizado en cil pero elegimos gl para el req;
      // sin esto, el precio referencial se queda con la escala anterior.
      // Solo aplica a MAC con material catalogado y para la conversión cil↔gl.
      if (kind === "interna"
          && patch.unidad_medida
          && patch.unidad_medida !== it.unidad_medida
          && next.tipo_codigo === "MAC"
          && next.material_codigo) {
        const m = materiales.find((x) => x.codigo === next.material_codigo);
        const catUm = m?.unidad_medida_codigo ?? undefined;
        const catPrecio = m?.precio != null ? Number(m.precio) : null;
        if (catUm && catPrecio != null && Number.isFinite(catPrecio)) {
          const factor = factorEntreUM(catUm, patch.unidad_medida);
          if (factor != null) {
            // Precio en UM elegida = precio catálogo × factor de conversión inverso.
            // Si 1 cil = 55 gl y el catálogo dice $110/cil, entonces $2/gl.
            next.precio_unitario = Number((catPrecio / factor).toFixed(4));
          }
        }
      }
      return next;
    }));
  }
  async function guardarDraft() {
    // Validar
    const errors: string[] = [];
    const fechaRecepcion = otFechaRecepcionEfectiva ? dayjs(String(otFechaRecepcionEfectiva).slice(0, 10)) : null;
    for (const [idx, it] of draftItems.entries()) {
      if (!it.descripcion?.trim()) errors.push(`Item ${idx + 1}: descripción requerida`);
      if (!it.cantidad || it.cantidad <= 0) errors.push(`Item ${idx + 1}: cantidad debe ser > 0`);
      if (it.tipo_codigo === "MAC" && !it.material_codigo) errors.push(`Item ${idx + 1}: tipo MAC requiere material`);
      // Precio referencial OBLIGATORIO al crear. Excepción: MAC con precio en
      // catálogo — ahí el precio sale del material (input read-only) y el
      // backend lo resuelve por material_id, así que el draft va vacío y es
      // válido. Para SER/CAD y MAC sin precio de catálogo, exigimos > 0.
      const matCatalogo = it.tipo_codigo === "MAC" && it.material_codigo
        ? materiales.find((m) => m.codigo === it.material_codigo)
        : null;
      const tienePrecioCatalogo = matCatalogo?.precio != null && Number(matCatalogo.precio) > 0;
      if (!tienePrecioCatalogo && (it.precio_unitario == null || it.precio_unitario <= 0)) {
        errors.push(`Item ${idx + 1}: precio referencial requerido (> 0)`);
      }
      // F. requerida es OPCIONAL al CREAR. Se vuelve obligatoria al ENVIAR a
      // aprobación (lo valida el endpoint /enviar). Si la cargan ahora, solo
      // validamos que no sea anterior a la recepción de la OT.
      if (it.fecha_requerida && fechaRecepcion && it.fecha_requerida.isBefore(fechaRecepcion, "day")) {
        errors.push(`Item ${idx + 1}: F. requerida no puede ser anterior a la recepción de la OT.`);
      }
    }
    if (errors.length > 0) {
      messageApi.error(errors[0]);
      return;
    }
    setSavingDraft(true);
    try {
      const payload = {
        items: draftItems.map((it) => ({
          tipo_codigo: it.tipo_codigo,
          material_codigo: it.material_codigo ?? null,
          cantidad: it.cantidad,
          descripcion: it.descripcion,
          unidad_medida: it.unidad_medida ?? "UNIDAD",
          fabricante_codigo: it.fabricante_codigo ?? null,
          fecha_requerida: it.fecha_requerida ? it.fecha_requerida.format("YYYY-MM-DD") : null,
          observaciones: it.observaciones ?? null,
          // Precio referencial:
          //   - SER/CAD → manual del usuario.
          //   - MAC con precio en catálogo → null (el backend lo resuelve por material_id).
          //   - MAC sin precio en catálogo → manual del usuario.
          precio_unitario: it.precio_unitario ?? null,
          moneda: it.moneda ?? "USD",
        })),
        nro_req: draftAppendToNroReq ?? undefined,
      };
      const res = await fetch(`${apiPrefix}/requerimientos/bulk`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        messageApi.error(err?.error ?? "Error al crear requerimiento.");
        return;
      }
      const j = await res.json();
      // Subir archivos de cada item (si los hay). j.items viene en el mismo orden de payload.items
      const itemsCreados: { id: number; item_req: number }[] = j.items ?? [];
      let archivosSubidos = 0;
      let archivosFallidos = 0;
      for (let i = 0; i < draftItems.length; i++) {
        const archivos = draftItems[i].archivos ?? [];
        if (archivos.length === 0) continue;
        const creado = itemsCreados[i];
        if (!creado) continue;
        for (const file of archivos) {
          try {
            const meta = await uploadToR2({
              file,
              uploadUrlEndpoint: `/api/requerimientos/${creado.id}/adjuntos/upload-url`,
            });
            const r = await fetch(`/api/requerimientos/${creado.id}/adjuntos`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(meta),
            });
            if (r.ok) archivosSubidos++;
            else archivosFallidos++;
          } catch {
            archivosFallidos++;
          }
        }
      }
      // Los SER tipeados YA NO se registran solos en el catálogo (2026-10-15):
      // el catálogo se llenaba de descripciones de un solo uso con medidas
      // ("SVC Cromado dia 69.92 x 730.00"). Ahora es una lista curada de
      // servicios genéricos que se administra desde Catálogos; las medidas y
      // el detalle de cada trabajo van en observaciones.
      messageApi.success(
        (draftAppendToNroReq
          ? `Agregados ${j.creados} item(s) a ${j.nro_req}.`
          : `Requerimiento ${j.nro_req} creado con ${j.creados} item(s).`) +
        (archivosSubidos > 0 ? ` ${archivosSubidos} archivo(s) subido(s).` : "") +
        (archivosFallidos > 0 ? ` ${archivosFallidos} archivo(s) fallaron.` : "")
      );
      cerrarDraft();
      fetchData();
      onUpdated?.();
    } finally {
      setSavingDraft(false);
    }
  }
  const [form] = Form.useForm<{
    tipo_codigo: "MAC" | "CAD" | "SER";
    material_codigo?: string;
    cantidad: number;
    descripcion: string;
    unidad_medida?: string;
    fabricante_codigo?: string;
    fecha_requerida?: dayjs.Dayjs | null;
    observaciones?: string;
    nro_req?: string | null;
    precio_unitario?: number;
    moneda?: string;
  }>();
  const tipoSeleccionado = Form.useWatch("tipo_codigo", form);

  // Catálogos cacheados
  type Wrapped<T> = { data: T[] } | null;
  const matsRes = useCachedFetch<Wrapped<MaterialOpt>>("/api/materiales?limit=10000");
  const materiales = matsRes?.data ?? [];
  const sersRes = useCachedFetch<Wrapped<{ codigo: string; nombre: string; descripcion: string | null }>>("/api/catalogos?tabla=servicioReparacion");
  const servicios = sersRes?.data ?? [];
  const umsRes = useCachedFetch<Wrapped<{ codigo: string; nombre: string; abreviatura?: string }>>("/api/catalogos?tabla=unidadMedida");
  const unidades = umsRes?.data ?? [];
  // Fabricantes (misma URL que FabricanteSelect → comparte caché): la carga por
  // Excel hace coincidir la Marca con el catálogo.
  const fabsRes = useCachedFetch<Wrapped<{ codigo: string; nombre: string }>>("/api/catalogos?tabla=fabricante");
  const fabricantesCat = fabsRes?.data ?? [];

  // ── Edición masiva de items del BORRADOR (al crear un nuevo requerimiento) ──
  const [draftSelected, setDraftSelected] = useState<string[]>([]);
  const [draftBulkUM, setDraftBulkUM] = useState<string | undefined>();
  const [draftBulkTipo, setDraftBulkTipo] = useState<"MAC" | "CAD" | "SER" | undefined>();
  const [draftBulkPrecio, setDraftBulkPrecio] = useState<number | undefined>();
  const [draftBulkMoneda, setDraftBulkMoneda] = useState<"USD" | "SOL" | undefined>();

  // Roles del usuario (para acciones admin/aprobador)
  useEffect(() => {
    fetch("/api/me").then((r) => r.ok ? r.json() : null).then((d) => {
      if (Array.isArray(d?.user?.roles)) setRoles(d.user.roles);
    }).catch(() => { /* noop */ });
  }, []);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${apiPrefix}/requerimientos`);
      if (res.ok) {
        const j = await res.json();
        // Sobreescribimos status_cotizacion con el derivado porque el campo en
        // BD no se actualiza tras crear el req (ver deriveCot arriba).
        const enriched: RequerimientoRow[] = (j.data ?? []).map((r: RequerimientoRow) => {
          const cot = deriveCot(r);
          return { ...r, status_cotizacion: cot, status_cotizacion_codigo: cot.codigo };
        });
        setRows(enriched);
      }
    } finally {
      setLoading(false);
    }
  }, [otId]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // ── Aplicar template ──
  async function aplicarTemplate(estrategia: "replace_pending" | "keep_all" | "skip_if_any") {
    if (aplicandoTpl) return; // re-entrada (doble click)
    setAplicandoTpl(true);
    try {
      const res = await fetch(`${apiPrefix}/requerimientos/${aplicarTemplatePath}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ estrategia }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        messageApi.error(err?.error ?? `Error al aplicar ${kind === "interna" ? "task list" : "template"}.`);
        return;
      }
      const j = await res.json();
      if (j.skipped) {
        messageApi.info(`No se hizo nada: ya hay ${j.existentes} requerimientos.`);
      } else {
        const nounSuccess = kind === "interna" ? "Task list aplicado" : "Template aplicado";
        messageApi.success(`${nounSuccess}: ${j.creados} creados${j.eliminados ? `, ${j.eliminados} reemplazados` : ""}.`);
      }
      fetchData();
      onUpdated?.();
    } catch {
      messageApi.error(`Error al aplicar ${kind === "interna" ? "task list" : "template"}.`);
    } finally {
      setAplicandoTpl(false);
    }
  }

  // Etiquetas contextuales según kind: "template" habla de cod_rep en externa,
  // "task list" habla de equipo + PM en interna.
  const templateNoun = kind === "interna" ? "task list" : "template";
  const templateSource = kind === "interna"
    ? (otInfoInterna.equipo_codigo && otInfoInterna.estrategia_pm
        ? `${otInfoInterna.equipo_codigo} + ${otInfoInterna.estrategia_pm}`
        : "equipo + estrategia PM")
    : codRepCodigo;

  function abrirDialogTemplate() {
    if (kind === "interna") {
      if (!taskListDisponible) {
        messageApi.warning(
          !otInfoInterna.estrategia_pm
            ? "La OT no tiene estrategia asignada. Asignala en el tab Detalle."
            : esEstrategiaPM && !otInfoInterna.equipo_codigo
              ? "La estrategia es PM — necesita equipo asignado. Asigná uno en el tab Detalle."
              : `La estrategia "${otInfoInterna.estrategia_pm}" no está habilitada para aplicar sin equipo. Usá PM1/PM2/PM3/PM4 o PEDIR_SUMI.`,
        );
        return;
      }
    } else {
      if (!codRepCodigo) {
        messageApi.warning("La OT no tiene cod_rep asignado.");
        return;
      }
    }
    if (rows.length === 0) {
      // Sin requerimientos, aplicar directo
      aplicarTemplate("replace_pending");
      return;
    }
    modalApi.confirm({
      title: `Aplicar ${templateNoun} de requerimientos`,
      content: (
        <div>
          <p>La OT ya tiene <strong>{rows.length}</strong> requerimiento(s). ¿Qué hacemos con los del {templateNoun} de <strong>{templateSource}</strong>?</p>
          <ul style={{ marginLeft: 20, marginTop: 8 }}>
            <li><strong>Reemplazar pendientes</strong>: borra los SIN_APROBACION sin OC y aplica el {templateNoun} (los aprobados o con OC se mantienen).</li>
            <li><strong>Sumar todos</strong>: agrega los del {templateNoun} encima sin tocar lo existente (puede generar duplicados).</li>
          </ul>
        </div>
      ),
      okText: "Reemplazar pendientes",
      cancelText: "Cancelar",
      okButtonProps: { type: "primary" },
      onOk: () => aplicarTemplate("replace_pending"),
      // Botón extra: "Sumar todos" — uso footer custom
      footer: (_, { OkBtn, CancelBtn }) => (
        <>
          <CancelBtn />
          <Button onClick={() => { Modal.destroyAll(); aplicarTemplate("keep_all"); }}>
            Sumar todos
          </Button>
          <OkBtn />
        </>
      ),
    });
  }

  // ── Modal crear/editar ──
  function abrirCrear() {
    setEditingId(null);
    form.resetFields();
    form.setFieldsValue({ tipo_codigo: "MAC", cantidad: 1, moneda: "USD" });
    setModalOpen(true);
  }
  function abrirEditar(r: RequerimientoRow) {
    setEditingId(r.id);
    setEditAdjuntos([]);
    fetchAdjuntos(r.id);
    // Mismo comportamiento que crear: si el item no tiene descripción /
    // fabricante / unidad cargados, se usa lo del catálogo del material.
    // Si ya tiene valores propios, se mantienen.
    const matFromCat = r.material_codigo ? materiales.find((x) => x.codigo === r.material_codigo) : null;
    form.setFieldsValue({
      tipo_codigo: r.tipo_codigo as "MAC" | "CAD" | "SER",
      material_codigo: r.material_codigo ?? undefined,
      cantidad: Number(r.cantidad),
      descripcion: r.descripcion ?? matFromCat?.descripcion ?? "",
      unidad_medida: r.unidad_medida ?? matFromCat?.unidad_medida_codigo ?? undefined,
      fabricante_codigo: r.fabricante_codigo ?? matFromCat?.fabricante_codigo ?? undefined,
      fecha_requerida: r.fecha_requerida ? dayjs(dateOnlyLocal(r.fecha_requerida)) : null,
      observaciones: r.observaciones ?? undefined,
      precio_unitario: r.precio_unitario != null ? Number(r.precio_unitario) : undefined,
      moneda: r.moneda ?? "USD",
    });
    setModalOpen(true);
  }
  function onMaterialSelect(codigo: string | undefined) {
    if (!codigo) return;
    const m = materiales.find((x) => x.codigo === codigo);
    if (!m) return;
    // Autocomplete: pisa descripcion/fabricante/unidad/precio/moneda con el
    // material seleccionado. El precio del catálogo se usa como estimado
    // inicial del requerimiento. Compras puede sobreescribirlo después.
    const patch: Record<string, unknown> = {
      descripcion: m.descripcion,
      fabricante_codigo: m.fabricante_codigo ?? undefined,
      unidad_medida: m.unidad_medida_codigo ?? undefined,
    };
    if (m.precio != null) {
      patch.precio_unitario = Number(m.precio);
      patch.moneda = m.moneda_codigo === "SOL" ? "SOL" : "USD";
    }
    form.setFieldsValue(patch);
  }
  function onServicioSelect(codigo: string | undefined) {
    if (!codigo) return;
    const s = servicios.find((x) => x.codigo === codigo);
    if (!s) return;
    form.setFieldsValue({
      descripcion: s.nombre,
      observaciones: s.descripcion ?? form.getFieldValue("observaciones") ?? undefined,
    });
  }
  async function onSubmit(keepOpen = false) {
    const values = await form.validateFields().catch(() => null);
    if (!values) return;
    setSaving(true);
    try {
      const payload = {
        ...values,
        fecha_requerida: values.fecha_requerida ? values.fecha_requerida.format("YYYY-MM-DD") : null,
      };
      const url = editingId
        ? `/api/requerimientos/${editingId}`
        : `${apiPrefix}/requerimientos`;
      const method = editingId ? "PUT" : "POST";
      const res = await fetch(url, {
        method, headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        messageApi.error(err?.error ?? "Error al guardar.");
        return;
      }
      const j = await res.json().catch(() => null);
      messageApi.success(editingId ? "Requerimiento actualizado." : "Item creado.");
      fetchData();
      onUpdated?.();
      if (keepOpen && !editingId) {
        // Mantener nro_req del item recién creado para agregar más al mismo requerimiento
        const nroReq = j?.data?.nro_req ?? values.nro_req;
        form.resetFields();
        form.setFieldsValue({ tipo_codigo: "MAC", cantidad: 1, nro_req: nroReq });
      } else {
        setModalOpen(false);
      }
    } finally {
      setSaving(false);
    }
  }

  // ── Enviar a aprobación ──
  // En la UI siempre enviamos el requerimiento completo (todos los items de un nro_req).
  async function enviarTodosBorrador() {
    const borradores = rows.filter((r) => r.status_requerimiento_codigo === "BORRADOR");
    if (borradores.length === 0) return;
    const gruposUnicos = [...new Set(borradores.map((r) => r.nro_req).filter((n): n is string => !!n))];
    let ok = 0, errs = 0;
    const motivos: string[] = [];
    for (const nro of gruposUnicos) {
      const res = await fetch(
        `${apiPrefix}/requerimientos/${encodeURIComponent(nro)}/enviar`,
        { method: "POST" },
      );
      if (res.ok) ok++;
      else {
        errs++;
        // Mostrar el motivo (ej. falta la medida en un servicio de cromado).
        const j = await res.json().catch(() => null);
        if (j?.error) motivos.push(`${nro}: ${j.error}`);
      }
    }
    if (ok > 0) messageApi.success(`${ok} requerimiento(s) enviados a aprobación.`);
    if (errs > 0) messageApi.warning({ content: `${errs} con error. ${motivos.slice(0, 3).join(" · ")}`, duration: 8 });
    fetchData();
    onUpdated?.();
  }
  async function setFechaRequeridaGrupo(nroReq: string, fecha: dayjs.Dayjs | null) {
    const res = await fetch(
      `${apiPrefix}/requerimientos/${encodeURIComponent(nroReq)}/fecha-requerida`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fecha_requerida: fecha ? fecha.format("YYYY-MM-DD") : null }),
      },
    );
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      messageApi.error(err?.error ?? "Error al actualizar fecha requerida.");
      return;
    }
    const j = await res.json().catch(() => null);
    messageApi.success(
      fecha
        ? `Fecha requerida actualizada en ${j?.data?.actualizados ?? 0} item(s).`
        : `Fecha requerida limpiada en ${j?.data?.actualizados ?? 0} item(s).`,
    );
    fetchData();
    onUpdated?.();
  }
  async function enviarGrupo(nroReq: string) {
    const res = await fetch(
      `${apiPrefix}/requerimientos/${encodeURIComponent(nroReq)}/enviar`,
      { method: "POST" },
    );
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      messageApi.error(err?.error ?? "Error al enviar requerimiento.");
      return;
    }
    const j = await res.json().catch(() => null);
    const enviados = j?.data?.enviados ?? 0;
    messageApi.success(
      `${nroReq} enviado a aprobación (${enviados} item${enviados !== 1 ? "s" : ""}).` +
      (j?.data?.promovido ? " OT: Recursos solicitados." : ""),
    );
    fetchData();
    onUpdated?.();
  }

  // (Aprobar/desaprobar se gestionan desde el módulo /requerimientos por admin.)
  // Items OBSERVADO (logística los devolvió a revisión): desde acá el
  // solicitante los corrige y reenvía, o los anula si ya no van (pedido
  // 2026-10-15: nadie usaba el módulo de observados).
  async function reenviar(r: RequerimientoRow) {
    const res = await fetch(`/api/requerimientos/${r.id}/enviar-a-aprobacion`, { method: "POST" });
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      messageApi.error(err?.error ?? "Error al reenviar.");
      return;
    }
    messageApi.success("Reenviado a aprobación.");
    fetchData();
    onUpdated?.();
  }
  const [anulando, setAnulando] = useState<RequerimientoRow | null>(null);
  const [motivoAnular, setMotivoAnular] = useState("");
  const [guardandoAnular, setGuardandoAnular] = useState(false);
  async function confirmarAnular() {
    if (!anulando || !motivoAnular.trim()) return;
    setGuardandoAnular(true);
    try {
      const res = await fetch(`/api/requerimientos/${anulando.id}/anular`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ motivo: motivoAnular.trim() }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        messageApi.error(err?.error ?? "Error al anular.");
        return;
      }
      messageApi.success("Item anulado.");
      setAnulando(null);
      setMotivoAnular("");
      fetchData();
      onUpdated?.();
    } finally {
      setGuardandoAnular(false);
    }
  }

  async function eliminar(r: RequerimientoRow) {
    const res = await fetch(`/api/requerimientos/${r.id}`, { method: "DELETE" });
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      messageApi.error(err?.error ?? "Error al eliminar.");
      return;
    }
    messageApi.success("Eliminado.");
    fetchData();
    onUpdated?.();
  }

  // Eliminar varios items en paralelo. El backend valida por item (rechaza los
  // que ya tienen OC / están APROBADO / ANULADO), acá recolectamos éxitos vs
  // errores y reportamos con un solo toast al final para no spamear.
  async function eliminarLote(ids: number[]) {
    if (ids.length === 0) return;
    const resultados = await Promise.allSettled(
      ids.map((id) => fetch(`/api/requerimientos/${id}`, { method: "DELETE" }).then(async (r) => {
        if (!r.ok) {
          const err = await r.json().catch(() => null);
          throw new Error(err?.error ?? "Error");
        }
        return id;
      })),
    );
    const ok = resultados.filter((r) => r.status === "fulfilled").length;
    const errs = resultados.length - ok;
    if (ok > 0) messageApi.success(`Eliminados: ${ok}${errs ? ` · Fallaron: ${errs}` : ""}`);
    if (errs > 0 && ok === 0) messageApi.error(`No se pudo eliminar ningún item (${errs} con error).`);
    fetchData();
    onUpdated?.();
  }

  // ── Stats ──
  const stats = useMemo(() => {
    let borrador = 0, aprobados = 0, sinAprob = 0, conOC = 0, anulados = 0;
    // Totales por moneda. Para cada item: si tiene precio_unitario lo usa (real/quote),
    // si no usa el precio del catálogo del material (estimado). Si no hay ninguno → no suma.
    const totalReal: Record<string, number> = {};
    const totalEstimado: Record<string, number> = {};
    let itemsConPrecio = 0, itemsSinPrecio = 0;
    for (const r of rows) {
      const sr = r.status_requerimiento_codigo;
      if (sr === "BORRADOR") borrador++;
      else if (sr === "APROBADO") aprobados++;
      else if (sr === "SIN_APROBACION") sinAprob++;
      else if (sr === "ANULADO") anulados++;
      if (r.po_id) conOC++;
      if (sr === "ANULADO" || sr === "DESAPROBADO") continue; // no cuentan en costo
      // Con OC mandan cantidad y precio de la OC (mismo criterio que las columnas).
      const cant = cantidadEfectiva(r);
      const pu = r.oc_precio_unitario != null ? Number(r.oc_precio_unitario)
        : r.precio_unitario != null ? Number(r.precio_unitario) : null;
      const moneda = r.moneda ?? "USD";
      if (pu != null && Number.isFinite(pu)) {
        totalReal[moneda] = (totalReal[moneda] ?? 0) + cant * pu;
        itemsConPrecio++;
      } else if (r.material?.precio != null) {
        const cat = Number(r.material.precio);
        const monedaCat = r.material.moneda_codigo ?? moneda;
        totalEstimado[monedaCat] = (totalEstimado[monedaCat] ?? 0) + cant * cat;
        itemsConPrecio++;
      } else {
        itemsSinPrecio++;
      }
    }
    return { borrador, aprobados, sinAprob, conOC, anulados, totalReal, totalEstimado, itemsConPrecio, itemsSinPrecio };
  }, [rows]);
  const hayBorradores = stats.borrador > 0;
  // Helper para mostrar precio efectivo de un item (real o catálogo).
  // Jerarquía de precio:
  //   1. oc_precio_unitario  → REAL: el comprador lo seteó en la OC
  //   2. precio_unitario con po_id → REAL: precio del req copiado a CompraDetalle al crear OC
  //   3. precio_unitario sin OC → ESTIMADO: cotización pendiente
  //   4. material.precio → ESTIMADO: precio de catálogo (fallback)
  function precioEfectivo(r: RequerimientoRow): { precio: number; moneda: string; esEstimado: boolean } | null {
    // La moneda de la OC vinculada gana sobre r.moneda si el rep esta
    // pegado a una OC. Sin esto, items con moneda desincronizada muestran
    // USD 900 mientras la OC dice SOL 900. Normalizamos PEN legacy → SOL.
    const monedaOCRaw = r.compra?.moneda_codigo;
    const monedaOC = monedaOCRaw === "PEN" ? "SOL" : monedaOCRaw;
    const preferMoneda = (fallback: string): string => monedaOC ?? fallback;
    if (r.oc_precio_unitario != null) {
      const pu = Number(r.oc_precio_unitario);
      if (Number.isFinite(pu)) return { precio: pu, moneda: preferMoneda(r.moneda ?? "USD"), esEstimado: false };
    }
    if (r.precio_unitario != null) {
      const pu = Number(r.precio_unitario);
      if (Number.isFinite(pu)) return { precio: pu, moneda: preferMoneda(r.moneda ?? "USD"), esEstimado: r.po_id == null };
    }
    if (r.material?.precio != null) {
      const pu = Number(r.material.precio);
      if (Number.isFinite(pu)) return { precio: pu, moneda: preferMoneda(r.material.moneda_codigo ?? r.moneda ?? "USD"), esEstimado: true };
    }
    return null;
  }
  function fmtMonto(n: number): string {
    return n.toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  // Valores únicos para filtros derivados de relaciones
  const reqStatusValores = [...new Set(rows.map((r) => r.status_requerimiento?.nombre).filter(Boolean) as string[])]
    .sort().map((v) => ({ text: v, value: v }));
  const cotStatusValores = [...new Set(rows.map((r) => r.status_cotizacion?.nombre).filter(Boolean) as string[])]
    .sort().map((v) => ({ text: v, value: v }));
  const ocStatusValores = [...new Set(rows.map((r) => r.status_oc?.nombre).filter(Boolean) as string[])]
    .sort().map((v) => ({ text: v, value: v }));

  // ── Columnas ──
  const columns: ColumnsType<RequerimientoRow> = [
    {
      key: "item_req", title: "#", dataIndex: "item_req", width: 50, align: "center",
      sorter: (a, b) => (a.item_req ?? 0) - (b.item_req ?? 0),
      filters: [...new Set(rows.map((r) => r.item_req).filter((v): v is number => v != null))]
        .sort((a, b) => a - b).map((v) => ({ text: String(v), value: String(v) })),
      filterSearch: true,
      onFilter: (value, r) => String(r.item_req) === value,
    },
    {
      title: "Nro Req", key: "nro", width: 130,
      ...filtroPorColumna(rows, "nro_req"),
      render: (_, r) => (
        <Space size={4} orientation="vertical" style={{ lineHeight: 1.2 }}>
          <Text strong style={{ fontSize: 11 }}>{r.nro_req ?? "—"}</Text>
          {r.es_adicional && <Tag color="gold" style={{ fontSize: 9, margin: 0 }}>ADICIONAL</Tag>}
        </Space>
      ),
    },
    {
      key: "tipo_codigo",
      title: "Tipo", dataIndex: "tipo_codigo", width: 70, align: "center",
      filters: [
        { text: "MAC", value: "MAC" },
        { text: "CAD", value: "CAD" },
        { text: "SER", value: "SER" },
      ],
      onFilter: (value, r) => r.tipo_codigo === value,
      render: (v: string) => <Tag color={TIPO_COLOR[v] ?? "default"} style={{ margin: 0 }}>{v}</Tag>,
    },
    {
      title: "Cód. Material", key: "material_codigo", width: 120,
      ...filtroPorColumna(rows, "material_codigo"),
      render: (_, r) => r.material_codigo
        ? <Tag style={{ fontSize: 10, margin: 0 }}>{r.material_codigo}</Tag>
        : <Text type="secondary" style={{ fontSize: 11 }}>—</Text>,
    },
    {
      title: "Descripción", key: "desc", width: 280, ellipsis: true,
      ...filtroPorColumna(rows, "descripcion"),
      render: (_, r) => {
        // Para MAC con material vinculado, mostrar la descripción REAL del material
        // (no la genérica heredada del cod_rep que viene en r.descripcion).
        const descripcionMostrada = r.tipo_codigo === "MAC" && r.material?.descripcion
          ? r.material.descripcion
          : r.descripcion;
        return (
          <div style={{ lineHeight: 1.3 }}>
            <div style={{ fontSize: 12 }}>{descripcionMostrada}</div>
            {r.fabricante_codigo && (
              <Text type="secondary" style={{ fontSize: 10 }}>{r.fabricante_codigo}</Text>
            )}
          </div>
        );
      },
    },
    {
      title: "Cant.", key: "qty", width: 90, align: "right",
      sorter: (a, b) => cantidadEfectiva(a) - cantidadEfectiva(b),
      filters: [...new Set(rows.map((r) => cantidadEfectiva(r)))]
        .sort((a, b) => a - b).map((v) => ({ text: String(v), value: String(v) })),
      filterSearch: true,
      onFilter: (value, r) => String(cantidadEfectiva(r)) === value,
      render: (_, r) => {
        const cant = cantidadEfectiva(r);
        const pedida = Number(r.cantidad);
        if (Math.abs(cant - pedida) > 0.0001) {
          return (
            <Tooltip title={`Cantidad de la OC ${r.compra?.numero_po ?? ""}. Al pedirlo figuraba ${pedida.toLocaleString()}.`}>
              <span style={{ borderBottom: `1px dotted ${brand.textSecondary}` }}>{cant.toLocaleString()}</span>
            </Tooltip>
          );
        }
        // En interna mostramos la equivalencia cil↔gl como subline si aplica
        // (1 cil ≈ 55 gl y viceversa). Ayuda al usuario a leer sin convertir.
        if (kind === "interna") {
          const eq = equivalenteUM(r.unidad_medida);
          if (eq) {
            return (
              <div style={{ lineHeight: 1.1 }}>
                <div>{cant.toLocaleString()}</div>
                <Text type="secondary" style={{ fontSize: 10 }}>
                  ≈ {fmtCant(cant * eq.factor)} {eq.to}
                </Text>
              </div>
            );
          }
        }
        return cant.toLocaleString();
      },
    },
    {
      title: "P. Unit.", key: "precio_unit", width: 110, align: "right",
      sorter: (a, b) => {
        const pa = precioEfectivo(a)?.precio ?? -1;
        const pb = precioEfectivo(b)?.precio ?? -1;
        return pa - pb;
      },
      render: (_, r) => {
        const eff = precioEfectivo(r);
        if (!eff) return <Text type="secondary">—</Text>;
        return (
          <Tooltip title={eff.esEstimado ? "Precio del catálogo (estimado)" : "Precio cargado (real)"}>
            <div style={{ lineHeight: 1.1 }}>
              <Text style={{ fontSize: 12, color: eff.esEstimado ? "#888" : brand.navy }}>
                {eff.moneda} {fmtMonto(eff.precio)}
              </Text>
              {eff.esEstimado && (
                <div style={{ fontSize: 9, color: "#aaa" }}>estimado</div>
              )}
            </div>
          </Tooltip>
        );
      },
    },
    {
      title: "Subtotal", key: "subtotal", width: 130, align: "right",
      sorter: (a, b) => {
        const pa = (precioEfectivo(a)?.precio ?? 0) * cantidadEfectiva(a);
        const pb = (precioEfectivo(b)?.precio ?? 0) * cantidadEfectiva(b);
        return pa - pb;
      },
      render: (_, r) => {
        const eff = precioEfectivo(r);
        if (!eff) return <Text type="secondary">—</Text>;
        const sub = eff.precio * cantidadEfectiva(r);
        return (
          <Text strong style={{ fontSize: 12, color: eff.esEstimado ? "#888" : brand.navy }}>
            {eff.moneda} {fmtMonto(sub)}
          </Text>
        );
      },
    },
    {
      title: "U.M.", key: "unidad_medida", width: 90,
      ...filtroPorColumna(rows, "unidad_medida"),
      render: (_, r) => r.unidad_medida
        ? <Text style={{ fontSize: 12 }}>{r.unidad_medida}</Text>
        : <Text type="secondary">—</Text>,
    },
    {
      title: "F. Requerida", key: "fecha_requerida", width: 120,
      sorter: (a, b) => (a.fecha_requerida ?? "").localeCompare(b.fecha_requerida ?? ""),
      render: (_, r) => r.fecha_requerida
        ? <Text style={{ fontSize: 12 }}>{formatDateOnly(r.fecha_requerida)}</Text>
        : <Text type="secondary">—</Text>,
    },
    {
      title: "Observaciones / Adjuntos", key: "observaciones", width: 240,
      render: (_, r) => (
        <div style={{ lineHeight: 1.3 }}>
          {r.observaciones && (
            <div style={{ fontSize: 12, marginBottom: r.adjuntos?.length ? 4 : 0 }}>
              {r.observaciones}
            </div>
          )}
          {r.adjuntos && r.adjuntos.length > 0 && (
            <Space size={4} wrap>
              {r.adjuntos.map((a) => (
                <Tooltip key={a.id} title={`${a.nombre_archivo} (${(a.tamano / 1024).toFixed(1)} KB)`}>
                  <Tag style={{ fontSize: 10, margin: 0, cursor: "pointer" }}>
                    <R2FileLink
                      resource="req-adjunto"
                      resourceId={a.id}
                      r2Key={a.r2_key}
                      style={{ color: "inherit" }}
                    >
                      <PaperClipOutlined /> {a.nombre_archivo.length > 18 ? a.nombre_archivo.slice(0, 15) + "…" : a.nombre_archivo}
                    </R2FileLink>
                  </Tag>
                </Tooltip>
              ))}
            </Space>
          )}
          {!r.observaciones && (!r.adjuntos || r.adjuntos.length === 0) && (
            <Text type="secondary">—</Text>
          )}
        </div>
      ),
    },
    {
      title: "REQ", key: "req", width: 110, align: "center",
      filters: reqStatusValores, filterSearch: true,
      onFilter: (value, r) => r.status_requerimiento?.nombre === value,
      render: (_, r) => r.status_requerimiento ? (
        <Tag color={REQ_COLOR[r.status_requerimiento.codigo] ?? "default"} style={{ margin: 0, fontSize: 10 }}>
          {r.status_requerimiento.nombre}
        </Tag>
      ) : "—",
    },
    {
      title: "F. Enviado", key: "fecha_envio_aprobacion", width: 110,
      sorter: (a, b) => (a.fecha_envio_aprobacion ?? "").localeCompare(b.fecha_envio_aprobacion ?? ""),
      render: (_, r) => r.fecha_envio_aprobacion ? (
        <Tooltip title={r.usuario_envia ? `Enviado por ${r.usuario_envia}` : undefined}>
          <Text style={{ fontSize: 11 }}>{formatDateOnly(r.fecha_envio_aprobacion)}</Text>
        </Tooltip>
      ) : <Text type="secondary">—</Text>,
    },
    {
      title: "F. Aprobado", key: "fecha_aprobacion", width: 110,
      sorter: (a, b) => (a.fecha_aprobacion ?? "").localeCompare(b.fecha_aprobacion ?? ""),
      render: (_, r) => r.fecha_aprobacion ? (
        <Tooltip title={r.usuario_aprueba ? `Aprobado por ${r.usuario_aprueba}` : undefined}>
          <Text style={{ fontSize: 11 }}>{formatDateOnly(r.fecha_aprobacion)}</Text>
        </Tooltip>
      ) : <Text type="secondary">—</Text>,
    },
    {
      title: "COT", key: "cot", width: 110, align: "center",
      filters: cotStatusValores, filterSearch: true,
      onFilter: (value, r) => r.status_cotizacion?.nombre === value,
      render: (_, r) => r.status_cotizacion ? (
        <Tag color={COT_COLOR[r.status_cotizacion.codigo] ?? "default"} style={{ margin: 0, fontSize: 10 }}>
          {r.status_cotizacion.nombre}
        </Tag>
      ) : "—",
    },
    {
      title: "OC", key: "oc", width: 150, align: "center",
      filters: ocStatusValores, filterSearch: true,
      onFilter: (value, r) => r.status_oc?.nombre === value,
      render: (_, r) => (
        <Space orientation="vertical" size={2} style={{ lineHeight: 1.2 }}>
          {r.status_oc ? (
            <Tag color={OC_COLOR[r.status_oc.codigo] ?? "default"} style={{ margin: 0, fontSize: 10 }}>
              {r.status_oc.nombre}
            </Tag>
          ) : <Text type="secondary">—</Text>}
          {r.compra?.numero_po && (
            <Space size={2}>
              <Text style={{ fontSize: 10 }} code>{r.compra.numero_po}</Text>
              <Tooltip title="Ver PDF de la OC">
                <Button
                  type="text"
                  size="small"
                  icon={<EyeOutlined style={{ fontSize: 12 }} />}
                  onClick={() => window.open(`/api/compras/${r.compra?.id}/pdf`, "_blank")}
                  style={{ padding: "0 4px", height: 18, lineHeight: 1 }}
                />
              </Tooltip>
            </Space>
          )}
          {r.compra?.fecha_entrega_esperada && (
            <Text type="secondary" style={{ fontSize: 10 }}>
              📦 Llega: {formatDateOnly(r.compra.fecha_entrega_esperada)}
            </Text>
          )}
        </Space>
      ),
    },
    {
      title: "Servicio", key: "servicio", width: 150, align: "center",
      render: (_, r) => r.tipo_codigo === "SER"
        ? <ServicioEstadoCell ser={svcSeg.porRepuesto.get(r.id)} onOpen={() => setSvcDrawer(r.id)} />
        : <Text type="secondary" style={{ fontSize: 11 }}>—</Text>,
    },
    {
      title: "", key: "actions", width: 130, fixed: "right",
      render: (_, r) => {
        const sr = r.status_requerimiento_codigo;
        // En el tab OT solo permitimos editar/eliminar mientras está en BORRADOR.
        // El envío a aprobación es a nivel de requerimiento completo (botón en la cabecera del card).
        // OBSERVADO (sin OC): editar, reenviar a aprobación o anular.
        const isBorrador = sr === "BORRADOR";
        const isObservado = sr === "OBSERVADO" && r.po_id == null;
        const canEdit = isBorrador || isObservado;
        const canDelete = isBorrador;
        return (
          <Space size={0}>
            {isObservado && (
              <Tooltip title={textoObservado(r)}>
                <ExclamationCircleOutlined style={{ color: brand.warning, margin: "0 6px" }} />
              </Tooltip>
            )}
            {isObservado && (
              <Popconfirm
                title="Reenviar a aprobación"
                description={<div style={{ maxWidth: 320 }}>{textoObservado(r)}<br />¿Ya está corregido? El item vuelve a la cola de aprobación.</div>}
                onConfirm={() => reenviar(r)}
                okText="Reenviar" cancelText="Cancelar"
              >
                <Tooltip title="Reenviar a aprobación">
                  <Button type="text" size="small" icon={<SendOutlined />} />
                </Tooltip>
              </Popconfirm>
            )}
            {isObservado && (
              <Tooltip title="Anular (ya no va)">
                <Button type="text" size="small" danger icon={<StopOutlined />} onClick={() => { setAnulando(r); setMotivoAnular(""); }} />
              </Tooltip>
            )}
            {canEdit && (
              <Tooltip title="Editar">
                <Button type="text" size="small" icon={<EditOutlined />} onClick={() => abrirEditar(r)} />
              </Tooltip>
            )}
            {canDelete && (
              <Popconfirm title="Eliminar permanentemente" onConfirm={() => eliminar(r)} okText="Eliminar" okButtonProps={{ danger: true }} cancelText="Cancelar">
                <Tooltip title="Eliminar">
                  <Button type="text" size="small" danger icon={<DeleteOutlined />} />
                </Tooltip>
              </Popconfirm>
            )}
            {!isBorrador && !isObservado && (
              <Tooltip title="Gestión disponible solo desde Logística → Requerimientos">
                <Text type="secondary" style={{ fontSize: 11 }}>—</Text>
              </Tooltip>
            )}
          </Space>
        );
      },
    },
  ];

  const { columnas: columnsResizable, components: tableComponents, resetAnchos, TableDragWrapper } =
    useColumnasRedimensionables<RequerimientoRow>(columns, "ot-req-cols-widths-v1");

  const monedasActivas = useMemo(() => {
    return [...new Set([...Object.keys(stats.totalReal), ...Object.keys(stats.totalEstimado)])].sort();
  }, [stats.totalReal, stats.totalEstimado]);

  return (
    <div>
      {contextHolder}
      <Modal
        open={anulando != null}
        title={`Anular ${anulando?.nro_req ?? "item"}`}
        width={modalWidth(screens, 480)}
        okText="Anular"
        okButtonProps={{ danger: true, disabled: !motivoAnular.trim(), loading: guardandoAnular }}
        cancelText="Cancelar"
        onOk={confirmarAnular}
        onCancel={() => setAnulando(null)}
        destroyOnHidden
      >
        <Text type="secondary" style={{ display: "block", marginBottom: 8 }}>
          {anulando?.descripcion}
        </Text>
        {anulando && (
          <Alert type="warning" showIcon style={{ marginBottom: 12 }} title={textoObservado(anulando)} />
        )}
        <Text style={{ display: "block", marginBottom: 4 }}>Motivo (obligatorio)</Text>
        <Input.TextArea
          rows={3}
          autoFocus
          placeholder="Ej. se optó por fabricación, ya no aplica"
          value={motivoAnular}
          onChange={(e) => setMotivoAnular(e.target.value)}
        />
      </Modal>
      {modalCtx}
      <ServicioSeguimientoDrawer
        ser={svcSel}
        open={svcDrawer != null}
        onClose={() => setSvcDrawer(null)}
        puedeOperar={puedeOperarSvc}
        onChanged={async () => { await svcSeg.reload(); await fetchData(); onUpdated?.(); }}
      />
      {/* Card de costos estimados/reales */}
      {rows.length > 0 && monedasActivas.length > 0 && (
        <Card
          size="small"
          style={{
            marginBottom: 12,
            background: `color-mix(in srgb, ${brand.cyan} 5%, var(--erp-surface))`,
            borderColor: `color-mix(in srgb, ${brand.cyan} 25%, var(--erp-border))`,
          }}
          styles={{ body: { padding: 12 } }}
        >
          <Row gutter={12} align="middle">
            <Col flex="auto">
              <Space size={20} wrap>
                {monedasActivas.map((moneda) => {
                  const real = stats.totalReal[moneda] ?? 0;
                  const est = stats.totalEstimado[moneda] ?? 0;
                  const total = real + est;
                  return (
                    <div key={moneda} style={{ lineHeight: 1.2 }}>
                      <Text type="secondary" style={{ fontSize: 11 }}>Costo total ({moneda})</Text>
                      <div style={{ fontSize: 18, fontWeight: 700, color: brand.navy }}>
                        {moneda} {fmtMonto(total)}
                      </div>
                      <div style={{ fontSize: 10, color: "#888" }}>
                        Real (PO/quote): <b>{fmtMonto(real)}</b>
                        {est > 0 && <> · Estimado catálogo: <b>{fmtMonto(est)}</b></>}
                      </div>
                    </div>
                  );
                })}
              </Space>
            </Col>
            <Col>
              <Space size={6} orientation="vertical" style={{ textAlign: "right" }}>
                <Tag color="success">{stats.itemsConPrecio} item(s) con precio</Tag>
                {stats.itemsSinPrecio > 0 && (
                  <Tooltip title="Items sin precio_unitario y sin precio de catálogo. Editá el item o cargá precio al material.">
                    <Tag color="warning">{stats.itemsSinPrecio} sin precio</Tag>
                  </Tooltip>
                )}
              </Space>
            </Col>
          </Row>
        </Card>
      )}
      {/* Toolbar */}
      <Row gutter={12} style={{ marginBottom: 12 }} wrap>
        <Col flex="auto">
          <Space wrap>
            <Tag color={brand.navy}>Total: {rows.length}</Tag>
            {stats.borrador > 0 && <Tag color="warning">Borrador: {stats.borrador}</Tag>}
            <Tag color="default">Sin aprob.: {stats.sinAprob}</Tag>
            <Tag color="success">Aprobados: {stats.aprobados}</Tag>
            <Tag color="processing">Con OC: {stats.conOC}</Tag>
            {stats.anulados > 0 && <Tag>Anulados: {stats.anulados}</Tag>}
          </Space>
        </Col>
        <Col>
          <Space>
            {hayBorradores && (
              <Popconfirm
                title={`Enviar ${stats.borrador} borrador(es) a aprobación`}
                description="Una vez enviados, no podrás editarlos desde acá. Solo un admin desde el módulo Requerimientos."
                onConfirm={enviarTodosBorrador}
                okText="Enviar todos" cancelText="Cancelar"
              >
                <Button type="primary" ghost icon={<SendOutlined />}>
                  Enviar todos a aprobación ({stats.borrador})
                </Button>
              </Popconfirm>
            )}
            <ColumnasToggleButton<RequerimientoRow>
              columns={columns}
              ocultas={ocultas}
              setOcultas={setOcultas}
              obligatorias={["item_req", "desc"]}
            />
          <Button onClick={resetAnchos}>Restablecer anchos</Button>
            <Button icon={<ReloadOutlined />} onClick={fetchData}>Refrescar</Button>
            {kind === "interna" ? (
              <Tooltip
                title={
                  taskListDisponible
                    ? `Copia los items del task list del equipo ${otInfoInterna.equipo_codigo} + cascada ${otInfoInterna.estrategia_pm}`
                    : (!otInfoInterna.equipo_codigo
                        ? "Falta equipo — asignalo en el tab Detalle"
                        : "Falta estrategia PM1..PM4 — asignala en el tab Detalle")
                }
              >
                <Button
                  icon={<ThunderboltOutlined />}
                  onClick={abrirDialogTemplate}
                  loading={aplicandoTpl}
                  disabled={aplicandoTpl || !taskListDisponible}
                >
                  Aplicar Task List{otInfoInterna.estrategia_pm ? ` (${otInfoInterna.estrategia_pm})` : ""}
                </Button>
              </Tooltip>
            ) : (
              codRepCodigo && (
                <Tooltip title={`Copia los items del template del cod_rep ${codRepCodigo}`}>
                  <Button icon={<FileSyncOutlined />} onClick={abrirDialogTemplate} loading={aplicandoTpl} disabled={aplicandoTpl}>
                    Generar desde template
                  </Button>
                </Tooltip>
              )
            )}
            <Button type="primary" icon={<PlusOutlined />} onClick={() => abrirDraft()} disabled={draftOpen}>
              Nuevo Requerimiento
            </Button>
          </Space>
        </Col>
      </Row>

      {kind === "externa" && !codRepCodigo && rows.length === 0 && (
        <Alert
          type="info" showIcon style={{ marginBottom: 12 }}
          title="Sin cod_rep asignado"
          description="Esta OT no tiene código de reparación, por lo que no hay template para aplicar. Agregá los items manualmente con 'Nuevo Requerimiento'."
        />
      )}
      {kind === "interna" && !taskListDisponible && rows.length === 0 && (
        <Alert
          type="info" showIcon style={{ marginBottom: 12 }}
          title="Sin task list aplicable"
          description={
            !otInfoInterna.estrategia_pm
              ? "Esta OT no tiene estrategia asignada. Asigná una en el tab Detalle."
              : esEstrategiaPM && !otInfoInterna.equipo_codigo
                ? "La estrategia es PM y necesita equipo asignado. Asigná uno en el tab Detalle para poder aplicar el task list."
                : `La estrategia "${otInfoInterna.estrategia_pm}" no está habilitada para aplicar sin equipo. Solo PM1..PM4 (con equipo) o PEDIR_SUMI (Almacén de suministros).`
          }
        />
      )}

      {/* ── Draft inline: nuevo requerimiento con múltiples items ── */}
      {draftOpen && (
        <Card
          size="small"
          style={{ marginBottom: 16, borderColor: brand.cyan, background: "#F0FAFB" }}
          styles={{ body: { padding: 16 } }}
          title={
            <Space>
              <span style={{ fontWeight: 600 }}>
                {draftAppendToNroReq ? `Agregar items a ${draftAppendToNroReq}` : "Nuevo Requerimiento"}
              </span>
              <Tag color="orange">BORRADOR</Tag>
              <Text type="secondary" style={{ fontSize: 12 }}>
                ({draftItems.length} item{draftItems.length !== 1 ? "s" : ""})
              </Text>
            </Space>
          }
          extra={
            <Space size={4}>
              {/* Carga masiva: el formato tiene las columnas de este formulario. */}
              <Tooltip title="Descargar el formato Excel para cargar varios items">
                <Button size="small" icon={<DownloadOutlined />} onClick={() => { void descargarFormatoRequerimiento(unidades, fabricantesCat); }}>
                  Formato Excel
                </Button>
              </Tooltip>
              <Upload
                accept=".xlsx,.xls"
                showUploadList={false}
                beforeUpload={(file) => { void cargarExcelEnDraft(file as File); return false; }}
              >
                <Tooltip title="Cargar los items desde el formato Excel (quedan en el borrador para revisar)">
                  <Button size="small" icon={<UploadOutlined />} loading={cargandoExcel}>Cargar Excel</Button>
                </Tooltip>
              </Upload>
              <Button size="small" type="text" icon={<CloseOutlined />} onClick={cerrarDraft} aria-label="Cerrar" />
            </Space>
          }
        >
          {/* Edición masiva: marcá varios items y asignales U.M., Tipo, precio y/o moneda de una. */}
          {draftSelected.length > 0 && (
            <div style={{ marginBottom: 12, padding: 8, borderRadius: 6, background: "#E6FFFB", border: `1px solid ${brand.cyan}` }}>
              <Row gutter={[8, 8]} align="middle">
                <Col flex="0 0 auto">
                  <Tag color={brand.cyan} style={{ fontWeight: 600, margin: 0 }}>
                    {draftSelected.length} seleccionado{draftSelected.length === 1 ? "" : "s"}
                  </Tag>
                </Col>
                <Col flex="1 1 200px">
                  <Select
                    size="small"
                    placeholder="Cambiar U.M. a…"
                    value={draftBulkUM}
                    onChange={setDraftBulkUM}
                    options={unidades.map((u) => ({ value: u.codigo, label: u.abreviatura ? `${u.nombre} (${u.abreviatura})` : u.nombre }))}
                    allowClear showSearch optionFilterProp="label"
                    style={{ width: "100%" }}
                  />
                </Col>
                <Col flex="1 1 180px">
                  <Select
                    size="small"
                    placeholder="Cambiar Tipo a…"
                    value={draftBulkTipo}
                    onChange={(v) => setDraftBulkTipo(v as "MAC" | "CAD" | "SER" | undefined)}
                    options={[
                      { value: "MAC", label: "MAC (material)" },
                      { value: "CAD", label: "CAD" },
                      { value: "SER", label: "SER (servicio)" },
                    ]}
                    allowClear
                    style={{ width: "100%" }}
                  />
                </Col>
                <Col flex="1 1 200px">
                  <Space.Compact size="small" style={{ width: "100%" }}>
                    <InputNumber
                      size="small"
                      placeholder="Precio ref."
                      min={0}
                      step={0.01}
                      value={draftBulkPrecio}
                      onChange={(v) => setDraftBulkPrecio(v == null ? undefined : Number(v))}
                      style={{ width: "100%" }}
                    />
                    <Select
                      size="small"
                      placeholder="Moneda"
                      value={draftBulkMoneda}
                      onChange={(v) => setDraftBulkMoneda(v as "USD" | "SOL" | undefined)}
                      options={[{ value: "USD", label: "USD" }, { value: "SOL", label: "SOL" }]}
                      allowClear
                      style={{ width: 90 }}
                    />
                  </Space.Compact>
                </Col>
                <Col flex="0 0 auto">
                  <Space size={6}>
                    <Button size="small" type="primary" onClick={aplicarBulkDraft}>Aplicar</Button>
                    <Button size="small" onClick={() => { setDraftSelected([]); setDraftBulkUM(undefined); setDraftBulkTipo(undefined); setDraftBulkPrecio(undefined); setDraftBulkMoneda(undefined); }}>Cancelar</Button>
                  </Space>
                </Col>
              </Row>
              {draftBulkTipo && (
                <Text type="secondary" style={{ fontSize: 11, display: "block", marginTop: 6 }}>
                  Cambiar el tipo reinicia material / descripción / cantidad de esos items.
                </Text>
              )}
            </div>
          )}
          <Table
            dataSource={draftItems}
            rowKey="id"
            pagination={false}
            size="small"
            scroll={{ x: 1200 }}
            rowSelection={{
              selectedRowKeys: draftSelected,
              onChange: (keys) => setDraftSelected(keys as string[]),
            }}
            columns={[
              {
                title: "Ítem", key: "n", width: 50, align: "center",
                render: (_: unknown, _r: DraftItem, idx: number) => idx + 1,
              },
              {
                title: "Tipo", key: "tipo", width: 80,
                render: (_: unknown, r: DraftItem) => (
                  <Select showSearch optionFilterProp="label"
                    size="small" style={{ width: "100%" }}
                    value={r.tipo_codigo}
                    onChange={(v) => actualizarDraftItem(r.id, { tipo_codigo: v as "MAC" | "CAD" | "SER", material_codigo: undefined })}
                    options={[
                      { value: "MAC", label: "MAC" },
                      { value: "CAD", label: "CAD" },
                      { value: "SER", label: "SER" },
                    ]}
                  />
                ),
              },
              {
                title: "Material / Servicio", key: "mat", width: 240,
                render: (_: unknown, r: DraftItem) => {
                  if (r.tipo_codigo === "MAC") {
                    return (
                      <Select
                        size="small" style={{ width: "100%" }}
                        placeholder="Buscar material…"
                        showSearch optionFilterProp="label" allowClear
                        // Después de seleccionar muestra solo el código (la descripción ya va en su propio campo).
                        optionLabelProp="value"
                        value={r.material_codigo}
                        onChange={(v) => {
                          const m = v ? materiales.find((x) => x.codigo === v) : undefined;
                          const patch: Partial<DraftItem> = { material_codigo: v };
                          if (m?.precio != null) {
                            patch.precio_unitario = Number(m.precio);
                            patch.moneda = m.moneda_codigo === "SOL" ? "SOL" : "USD";
                          }
                          actualizarDraftItem(r.id, patch);
                        }}
                        options={materiales.map((m) => ({
                          value: m.codigo,
                          label: `${m.codigo} — ${m.descripcion}${m.np ? ` · NP ${m.np}` : ""}`,
                        }))}
                      />
                    );
                  }
                  // SER y CAD: no usan dropdown — la descripción es donde el usuario tipea el servicio/cargo.
                  return <Text type="secondary" style={{ fontSize: 11 }}>—</Text>;
                },
              },
              {
                title: "Descripción *", key: "desc", width: 250,
                render: (_: unknown, r: DraftItem) => {
                  // Para SER usamos AutoComplete con sugerencias del catálogo de servicios
                  // (lo que escriben se guarda al guardar; reutilizable después).
                  if (r.tipo_codigo === "SER") {
                    // Usamos `descripcion` del catálogo (es el "nombre visible" del servicio).
                    // Fallback a `nombre` por compatibilidad con entries viejos.
                    const opciones = servicios.map((s) => {
                      const valor = s.descripcion?.trim() || s.nombre;
                      return { value: valor, label: valor };
                    });
                    return (
                      <DraftServicioAutoComplete
                        value={r.descripcion}
                        options={opciones}
                        onCommit={(v) => actualizarDraftItem(r.id, { descripcion: v })}
                      />
                    );
                  }
                  return (
                    <DraftTextInput
                      placeholder="Descripción"
                      value={r.descripcion}
                      onCommit={(v) => actualizarDraftItem(r.id, { descripcion: v })}
                    />
                  );
                },
              },
              {
                title: "Marca", key: "marca", width: 140,
                render: (_: unknown, r: DraftItem) => (
                  <FabricanteSelect
                    size="small" style={{ width: "100%" }} conCodigo={false}
                    placeholder="Marca"
                    value={r.fabricante_codigo}
                    onChange={(v) => actualizarDraftItem(r.id, { fabricante_codigo: v })}
                  />
                ),
              },
              {
                title: "Cant. *", key: "cant", width: 80, align: "right",
                render: (_: unknown, r: DraftItem) => (
                  <InputNumber
                    size="small" style={{ width: "100%" }}
                    min={0.01} step={1}
                    value={r.cantidad}
                    onChange={(v) => actualizarDraftItem(r.id, { cantidad: Number(v ?? 0) })}
                  />
                ),
              },
              {
                title: "U.M.", key: "um", width: 110,
                render: (_: unknown, r: DraftItem) => (
                  <Select
                    size="small" style={{ width: "100%" }}
                    placeholder="U.M."
                    showSearch optionFilterProp="label" allowClear
                    value={r.unidad_medida}
                    onChange={(v) => actualizarDraftItem(r.id, { unidad_medida: v })}
                    options={unidades.map((u) => ({
                      value: u.codigo,
                      label: `${u.nombre}${u.abreviatura ? ` (${u.abreviatura})` : ""}`,
                    }))}
                  />
                ),
              },
              {
                // Precio referencial:
                //   - MAC con material y precio en catálogo → muestra el del
                //     catálogo en read-only (con tooltip).
                //   - MAC sin precio en catálogo (o sin material elegido aún)
                //     → input editable, igual que SER/CAD.
                //   - SER/CAD → siempre editable.
                title: kind === "interna" ? "Precio ref." : "Precio ref. *", key: "precio", width: 150, align: "right",
                render: (_: unknown, r: DraftItem) => {
                  const mat = r.tipo_codigo === "MAC" && r.material_codigo
                    ? materiales.find((m) => m.codigo === r.material_codigo)
                    : null;
                  const eqUM = kind === "interna" ? equivalenteUM(r.unidad_medida) : null;
                  // En interna, mostramos el read-only solo cuando el usuario
                  // NO tocó el precio explícitamente. Si actualizarDraftItem
                  // hizo auto-rescale (cil↔gl) queremos ver ese, no el catálogo.
                  const preservaPropio = kind === "interna" && r.precio_unitario != null;
                  if (mat?.precio && !preservaPropio) {
                    const precio = Number(mat.precio);
                    return (
                      <Tooltip title="Precio del catálogo de material">
                        <div style={{ lineHeight: 1.1 }}>
                          <Text style={{ fontSize: 12 }}>
                            {precio.toFixed(2)} {mat.moneda_codigo ?? "USD"}
                          </Text>
                          {eqUM && (
                            <div>
                              <Text type="secondary" style={{ fontSize: 10 }}>
                                ≈ {(precio / eqUM.factor).toFixed(2)}/{eqUM.to}
                              </Text>
                            </div>
                          )}
                        </div>
                      </Tooltip>
                    );
                  }
                  // Input editable: SER, CAD, o MAC sin precio en catálogo.
                  return (
                    <Space.Compact style={{ width: "100%" }}>
                      <InputNumber
                        size="small" style={{ width: 80 }}
                        min={0} step={0.01}
                        placeholder="0.00"
                        value={r.precio_unitario}
                        onChange={(v) => actualizarDraftItem(r.id, { precio_unitario: v == null ? undefined : Number(v) })}
                      />
                      <Select showSearch optionFilterProp="label"
                        size="small" style={{ width: 70 }}
                        value={r.moneda ?? "USD"}
                        onChange={(v) => actualizarDraftItem(r.id, { moneda: v })}
                        options={[
                          { value: "USD", label: "USD" },
                          { value: "SOL", label: "SOL" },
                        ]}
                      />
                    </Space.Compact>
                  );
                },
              },
              {
                title: <span>F. requerida</span>, key: "freq", width: 130,
                render: (_: unknown, r: DraftItem) => (
                  <DatePicker
                    size="small" style={{ width: "100%" }}
                    format="DD/MM/YYYY"
                    value={r.fecha_requerida ?? null}
                    onChange={(d) => actualizarDraftItem(r.id, { fecha_requerida: d })}
                    disabledDate={(current) => {
                      if (!otFechaRecepcionEfectiva || !current) return false;
                      return current.isBefore(dayjs(String(otFechaRecepcionEfectiva).slice(0, 10)), "day");
                    }}
                  />
                ),
              },
              {
                title: "Observaciones / Adjuntos", key: "obs",
                render: (_: unknown, r: DraftItem) => (
                  <div>
                    <Space.Compact style={{ width: "100%" }}>
                      <DraftTextInput
                        placeholder="Obs."
                        value={r.observaciones ?? ""}
                        onCommit={(v) => actualizarDraftItem(r.id, { observaciones: v })}
                      />
                      <Tooltip title="Adjuntar archivo(s)">
                        <Button
                          size="small"
                          icon={<PaperClipOutlined />}
                          onClick={() => {
                            const input = document.createElement("input");
                            input.type = "file";
                            input.multiple = true;
                            input.onchange = (e) => {
                              const files = Array.from((e.target as HTMLInputElement).files ?? []);
                              if (files.length === 0) return;
                              actualizarDraftItem(r.id, {
                                archivos: [...(r.archivos ?? []), ...files],
                              });
                            };
                            input.click();
                          }}
                        />
                      </Tooltip>
                    </Space.Compact>
                    {(r.archivos ?? []).length > 0 && (
                      <Space size={4} wrap style={{ marginTop: 4 }}>
                        {(r.archivos ?? []).map((f, i) => (
                          <Tag
                            key={i}
                            closable
                            onClose={() => actualizarDraftItem(r.id, {
                              archivos: (r.archivos ?? []).filter((_, j) => j !== i),
                            })}
                            style={{ fontSize: 10, margin: 0 }}
                          >
                            <PaperClipOutlined /> {f.name.length > 20 ? f.name.slice(0, 17) + "…" : f.name}
                          </Tag>
                        ))}
                      </Space>
                    )}
                  </div>
                ),
              },
              {
                title: "", key: "del", width: 40, align: "center",
                render: (_: unknown, r: DraftItem) => (
                  <Button
                    type="text" size="small" danger icon={<DeleteOutlined />}
                    disabled={draftItems.length === 1}
                    onClick={() => quitarItemDraft(r.id)}
                  />
                ),
              },
            ]}
          />
          <Row justify="space-between" align="middle" style={{ marginTop: 12 }}>
            <Col>
              <Space.Compact>
                <InputNumber
                  min={1}
                  max={100}
                  precision={0}
                  value={draftFilasNuevas}
                  onChange={(v) => setDraftFilasNuevas(typeof v === "number" ? v : 1)}
                  onPressEnter={() => agregarItemDraft(draftFilasNuevas)}
                  style={{ width: 72 }}
                  aria-label="Cantidad de filas a agregar"
                />
                <Button icon={<PlusOutlined />} onClick={() => agregarItemDraft(draftFilasNuevas)}>
                  {draftFilasNuevas > 1 ? `Agregar ${draftFilasNuevas} ítems` : "Agregar otro ítem"}
                </Button>
              </Space.Compact>
            </Col>
            <Col>
              <Space>
                <Button onClick={cerrarDraft}>Cancelar</Button>
                <Button type="primary" icon={<SaveOutlined />} loading={savingDraft} onClick={guardarDraft}>
                  Guardar Requerimiento
                </Button>
              </Space>
            </Col>
          </Row>
        </Card>
      )}

      <Row gutter={[12, 8]} style={{ marginBottom: 12 }}>
        <Col xs={24}>
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="Buscar en los requerimientos: descripción, código de material, N° req, fabricante, proveedor, OC…"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
          />
        </Col>
        <Col xs={24} md={12}>
          <RangoFechasFiltro label="Fecha solicitud" value={rangoSol} onChange={setRangoSol} />
        </Col>
        <Col xs={24} md={12}>
          <RangoFechasFiltro label="Fecha requerida" value={rangoReq} onChange={setRangoReq} />
        </Col>
      </Row>

      {rows.length === 0 ? (
        <Empty description="Sin requerimientos. Aplicá el template o agregá uno nuevo." />
      ) : (
        <RequerimientosAgrupados
          rows={rows.filter((r) =>
            dentroDeRango(r, "fecha_solicitud", rangoSol) &&
            dentroDeRango(r, "fecha_requerida", rangoReq) &&
            coincideBusqueda(r, busqueda)
          )}
          busqueda={busqueda}
          totalGruposOT={new Set(rows.map((r) => r.nro_req ?? "(sin nro)")).size}
          columns={visibleColumns(columnsResizable, ocultas, ["item_req", "desc"])}
          components={tableComponents}
          DragWrapper={TableDragWrapper}
          loading={loading}
          onAddItems={(nro) => abrirDraft(nro)}
          onEnviarGrupo={enviarGrupo}
          onSetFechaRequerida={setFechaRequeridaGrupo}
          otFechaRecepcion={otFechaRecepcionEfectiva}
          onEliminarLote={eliminarLote}
        />
      )}

      {/* Modal crear/editar */}
      <Modal
        title={editingId ? "Editar requerimiento" : "Nuevo requerimiento adicional"}
        open={modalOpen}
        onCancel={() => setModalOpen(false)}
        confirmLoading={saving}
        width={modalWidth(screens, 680)}
        destroyOnHidden
        footer={[
          <Button key="cancel" onClick={() => setModalOpen(false)}>Cancelar</Button>,
          ...(editingId
            ? [<Button key="save" type="primary" loading={saving} onClick={() => onSubmit(false)}>Guardar</Button>]
            : [
                <Button key="saveAdd" loading={saving} onClick={() => onSubmit(true)}>Guardar y agregar otro</Button>,
                <Button key="save" type="primary" loading={saving} onClick={() => onSubmit(false)}>Guardar y cerrar</Button>,
              ]),
        ]}
      >
        <Form form={form} layout="vertical">
          {!editingId && (
            <Form.Item
              name="nro_req"
              label="Requerimiento"
              extra="Crear uno nuevo o agregar este item a uno existente (solo BORRADOR / SIN_APROBACION)."
              initialValue={null}
            >
              <Select showSearch optionFilterProp="label"
                placeholder="Crear nuevo requerimiento"
                allowClear
                options={[
                  ...(() => {
                    // Agrupar items por nro_req y mostrar los editables
                    const byReq = new Map<string, RequerimientoRow[]>();
                    for (const r of rows) {
                      if (!r.nro_req) continue;
                      const status = r.status_requerimiento_codigo ?? "BORRADOR";
                      if (!["BORRADOR", "SIN_APROBACION"].includes(status)) continue;
                      if (!byReq.has(r.nro_req)) byReq.set(r.nro_req, []);
                      byReq.get(r.nro_req)!.push(r);
                    }
                    return [...byReq.entries()].map(([nro, items]) => ({
                      value: nro,
                      label: `${nro} — ${items.length} item${items.length !== 1 ? "s" : ""}`,
                    }));
                  })(),
                ]}
              />
            </Form.Item>
          )}
          <Form.Item
            name="tipo_codigo"
            label="Tipo"
            rules={[{ required: true }]}
          >
            <Radio.Group disabled={!!editingId}>
              <Radio.Button value="MAC">MAC (Material catalogado)</Radio.Button>
              <Radio.Button value="CAD">CAD (Cargo directo)</Radio.Button>
              <Radio.Button value="SER">SER (Servicio)</Radio.Button>
            </Radio.Group>
          </Form.Item>

          {tipoSeleccionado === "MAC" && (
            <Form.Item
              name="material_codigo"
              label="Material"
              rules={[{ required: true, message: "Material requerido para tipo MAC" }]}
            >
              <Select
                showSearch
                placeholder="Buscá por código o descripción…"
                optionFilterProp="label"
                optionLabelProp="value"
                onChange={onMaterialSelect}
                options={materiales.map((m) => ({
                  value: m.codigo,
                  label: `${m.codigo} — ${m.descripcion}${m.fabricante_codigo ? ` [${m.fabricante_codigo}]` : ""}`,
                }))}
              />
            </Form.Item>
          )}

          {tipoSeleccionado === "SER" && (
            <Form.Item
              label="Servicio (catálogo)"
              extra="Seleccioná uno del catálogo y se autocompleta la descripción. Podés editar después."
            >
              <Select
                showSearch
                placeholder="Buscar servicio del catálogo…"
                optionFilterProp="label"
                onChange={onServicioSelect}
                allowClear
                options={servicios.map((s) => ({
                  value: s.codigo,
                  label: `${s.codigo} — ${s.nombre}`,
                }))}
              />
            </Form.Item>
          )}

          <Form.Item
            name="descripcion"
            label="Descripción"
            rules={[{ required: true, max: 500 }]}
          >
            <Input.TextArea rows={2} maxLength={500} />
          </Form.Item>

          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="cantidad" label="Cantidad" rules={[{ required: true }]}>
                <InputNumber min={0.01} step={1} style={{ width: "100%" }} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="unidad_medida" label="Unidad">
                <Input placeholder="UNIDAD" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="fabricante_codigo" label="Fabricante">
                <FabricanteSelect placeholder="Elegir fabricante…" />
              </Form.Item>
            </Col>
          </Row>

          {/* Precio referencial para SER / CAD — no se piden para MAC porque
              ese ya viene del catálogo de material. Es manual y orientativo;
              el precio definitivo lo carga el comprador en la OC. */}
          {(tipoSeleccionado === "SER" || tipoSeleccionado === "CAD") && (
            <Row gutter={12}>
              <Col span={12}>
                <Form.Item
                  name="precio_unitario"
                  label="Precio referencial"
                  tooltip="Precio orientativo de quien crea el requerimiento. El precio definitivo lo carga el área de compras en la OC."
                  rules={[
                    { required: true, message: "Precio referencial requerido" },
                    { type: "number", min: 0.01, message: "Debe ser mayor a 0" },
                  ]}
                >
                  <InputNumber min={0.01} step={0.01} style={{ width: "100%" }} placeholder="0.00" />
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item name="moneda" label="Moneda" initialValue="USD">
                  <Select showSearch optionFilterProp="label"
                    options={[
                      { value: "USD", label: "USD ($)" },
                      { value: "SOL", label: "SOL (S/)" },
                    ]}
                  />
                </Form.Item>
              </Col>
            </Row>
          )}

          <Form.Item
            name="fecha_requerida"
            label="Fecha requerida"
            tooltip="Opcional al crear. Se vuelve obligatoria al enviar el requerimiento a aprobación."
            rules={[
              () => ({
                validator(_, value) {
                  if (!value || !otFechaRecepcionEfectiva) return Promise.resolve();
                  const recep = dayjs(String(otFechaRecepcionEfectiva).slice(0, 10));
                  if (value.isBefore(recep, "day")) {
                    return Promise.reject(new Error("No puede ser anterior a la recepción de la OT"));
                  }
                  return Promise.resolve();
                },
              }),
            ]}
          >
            <DatePicker
              style={{ width: 200 }}
              format="DD/MM/YYYY"
              disabledDate={(current) => {
                if (!otFechaRecepcionEfectiva || !current) return false;
                return current.isBefore(dayjs(String(otFechaRecepcionEfectiva).slice(0, 10)), "day");
              }}
            />
          </Form.Item>

          <Form.Item name="observaciones" label="Observaciones">
            <Input.TextArea rows={2} />
          </Form.Item>

          {editingId && (
            <Form.Item label="Adjuntos">
              <Space orientation="vertical" size={8} style={{ width: "100%" }}>
                <Button
                  size="small" icon={<PaperClipOutlined />} loading={uploadingFile}
                  onClick={() => {
                    const input = document.createElement("input");
                    input.type = "file";
                    input.multiple = true;
                    input.onchange = async (e) => {
                      const files = Array.from((e.target as HTMLInputElement).files ?? []);
                      for (const f of files) await subirAdjuntoExistente(f);
                    };
                    input.click();
                  }}
                >
                  Subir archivo(s)
                </Button>
                {editAdjuntos.length === 0 ? (
                  <Text type="secondary" style={{ fontSize: 12 }}>Sin adjuntos.</Text>
                ) : (
                  <Space size={4} wrap>
                    {editAdjuntos.map((a) => (
                      <Tag
                        key={a.id}
                        closable
                        onClose={(e) => { e.preventDefault(); eliminarAdjunto(a.id); }}
                        style={{ fontSize: 11, margin: 0 }}
                      >
                        <PaperClipOutlined />{" "}
                        <R2FileLink resource="req-adjunto" resourceId={a.id} r2Key={a.r2_key}>
                          {a.nombre_archivo}
                        </R2FileLink>
                      </Tag>
                    ))}
                  </Space>
                )}
              </Space>
            </Form.Item>
          )}
        </Form>
      </Modal>

      <style jsx global>{`
        .req-anulado > td { background: #FFF1F0 !important; opacity: 0.7; }
      `}</style>
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────────
// Componente: items agrupados por nro_req como Cards colapsables.
// ───────────────────────────────────────────────────────────────────────────
function RequerimientosAgrupados({
  rows,
  columns,
  components,
  loading,
  onAddItems,
  onEnviarGrupo,
  onSetFechaRequerida,
  otFechaRecepcion,
  onEliminarLote,
  DragWrapper,
  busqueda = "",
  totalGruposOT,
}: {
  rows: RequerimientoRow[];
  // Texto del buscador: con búsqueda activa los grupos se muestran expandidos.
  busqueda?: string;
  // Cantidad de requerimientos de la OT SIN filtros (para detectar uno nuevo).
  totalGruposOT?: number;
  columns: ColumnsType<RequerimientoRow>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  components?: any;
  loading: boolean;
  onAddItems?: (nroReq: string) => void;
  onEnviarGrupo?: (nroReq: string) => void;
  onSetFechaRequerida?: (nroReq: string, fecha: dayjs.Dayjs | null) => Promise<void>;
  otFechaRecepcion?: string | Date | null;
  onEliminarLote?: (ids: number[]) => Promise<void>;
  // Wrapper DndContext del hook useColumnasRedimensionables — habilita el
  // drag-to-reorder de columnas. Se envuelve CADA tabla de grupo por separado
  // para no duplicar ids de sortable dentro de un mismo contexto.
  DragWrapper?: React.ComponentType<{ children: React.ReactNode }>;
}) {
  // Selección multi-item por grupo. Guardamos las keys por nro_req para que
  // colapsar/expandir o cambiar de grupo no pierda la selección de otros.
  const [selByGrupo, setSelByGrupo] = useState<Record<string, React.Key[]>>({});
  const setSelDelGrupo = (nro: string, keys: React.Key[]) =>
    setSelByGrupo((prev) => ({ ...prev, [nro]: keys }));
  // Sentido del orden de los grupos (pedido 2026-09-03): asc = secuencia
  // natural (-1, -2, …); desc = el requerimiento más nuevo arriba. Persistido
  // por navegador para que la preferencia sobreviva a la recarga.
  const [ordenDesc, setOrdenDesc] = useState(false);
  useEffect(() => {
    // Hidratación post-mount desde localStorage (patrón del repo: leerlo en
    // el initializer causa hydration mismatch con SSR — ver tables.tsx).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    try { setOrdenDesc(localStorage.getItem("ot-reqs-orden-grupos-v1") === "desc"); } catch { /* ignore */ }
  }, []);
  const toggleOrden = () => {
    setOrdenDesc((prev) => {
      const next = !prev;
      try { localStorage.setItem("ot-reqs-orden-grupos-v1", next ? "desc" : "asc"); } catch { /* ignore */ }
      return next;
    });
  };
  // Agrupar por nro_req (preservando orden por fecha desc del primer item de cada grupo)
  const groups = useMemo(() => {
    const m = new Map<string, RequerimientoRow[]>();
    for (const r of rows) {
      const key = r.nro_req ?? "(sin nro)";
      if (!m.has(key)) m.set(key, []);
      m.get(key)!.push(r);
    }
    // Ordenar grupos por SUFIJO NUMERICO ascendente del nro_req.
    // Antes se ordenaba por fecha_solicitud desc, que daba un orden
    // "temporal" util al ver la actividad reciente pero rompia la
    // secuencia natural de los requerimientos (aparecia OI003126-6
    // antes que -2). Se extrae el numero despues del ultimo guion
    // (comun a todos los formatos: OI003126-N, V000126-N, 3926-N).
    // "(sin nro)" queda al final.
    const suffijoNum = (nro: string): number => {
      if (nro === "(sin nro)") return Number.MAX_SAFE_INTEGER;
      const m = nro.match(/-(\d+)$/);
      return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
    };
    return [...m.entries()]
      .map(([nro, items]) => {
        const sorted = [...items].sort((a, b) => (a.item_req ?? 0) - (b.item_req ?? 0));
        return { nro, items: sorted };
      })
      .sort((a, b) => {
        // "(sin nro)" siempre al final, sin importar el sentido del orden.
        const sinA = a.nro === "(sin nro)";
        const sinB = b.nro === "(sin nro)";
        if (sinA !== sinB) return sinA ? 1 : -1;
        const na = suffijoNum(a.nro);
        const nb = suffijoNum(b.nro);
        if (na !== nb) return ordenDesc ? nb - na : na - nb;
        // Tiebreak: nro_req completo alfabetico (para distintos prefijos
        // en una misma OT — raro pero posible).
        return ordenDesc ? b.nro.localeCompare(a.nro) : a.nro.localeCompare(b.nro);
      });
  }, [rows, ordenDesc]);

  // Estado de colapso por grupo. Por defecto (pedido 2026-10-13) solo quedan
  // expandidos los requerimientos que necesitan algo (BORRADOR, OBSERVADO o
  // SIN_APROBACION); los que ya avanzaron arrancan contraídos. Lo que el
  // usuario abre/cierra a mano pisa ese default.
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const ESTADOS_PENDIENTES = new Set(["BORRADOR", "OBSERVADO", "SIN_APROBACION"]);
  const estaContraido = (nro: string, items: RequerimientoRow[]) =>
    collapsed[nro] ?? !items.some((i) => ESTADOS_PENDIENTES.has(i.status_requerimiento_codigo ?? "BORRADOR"));
  function toggle(nro: string, items: RequerimientoRow[]) {
    const actual = estaContraido(nro, items);
    setCollapsed((prev) => ({ ...prev, [nro]: !actual }));
  }
  const todoExpandido = groups.every(({ nro, items }) => !estaContraido(nro, items));
  function expandirTodo(expandir: boolean) {
    setCollapsed(Object.fromEntries(groups.map(({ nro }) => [nro, !expandir])));
  }

  // Paginación por requerimiento (nro_req). OTs internas largas (OI003126:
  // 80 reqs / 485 items, 2026-10-13) dibujaban todas las tablas a la vez y la
  // pestaña se trababa al crear/editar. Se dibujan solo los grupos de la página.
  const [pagina, setPagina] = useState(1);
  const [porPagina, setPorPagina] = useState(10);
  const totalPaginas = Math.max(1, Math.ceil(groups.length / porPagina));
  const paginaActual = Math.min(pagina, totalPaginas);
  const gruposPagina = groups.slice((paginaActual - 1) * porPagina, paginaActual * porPagina);
  // Al aparecer un requerimiento nuevo, ir a la página donde queda (la última
  // en orden natural, la primera en "último primero") para que se vea.
  // Se compara contra el total SIN filtros: achicar/limpiar un filtro no es
  // "un requerimiento nuevo".
  const totalOT = totalGruposOT ?? groups.length;
  const [cantGrupos, setCantGrupos] = useState(totalOT);
  if (totalOT !== cantGrupos) {
    setCantGrupos(totalOT);
    if (totalOT > cantGrupos && cantGrupos > 0 && !busqueda) {
      setPagina(ordenDesc ? 1 : Math.max(1, Math.ceil(groups.length / porPagina)));
    }
  }
  // Al cambiar la búsqueda, volver a la primera página de resultados.
  const [busquedaPrev, setBusquedaPrev] = useState(busqueda);
  if (busqueda !== busquedaPrev) {
    setBusquedaPrev(busqueda);
    setPagina(1);
  }
  const paginacion = groups.length > porPagina || porPagina !== 10 ? (
    <Pagination
      size="small"
      current={paginaActual}
      pageSize={porPagina}
      total={groups.length}
      pageSizeOptions={[5, 10, 20, 50]}
      showSizeChanger
      showTotal={(t) => `${t} requerimientos`}
      onChange={(p, s) => { setPagina(p); setPorPagina(s); }}
    />
  ) : null;

  if (loading && rows.length === 0) return <div style={{ padding: 16 }}><Text type="secondary">Cargando…</Text></div>;

  return (
    <Space orientation="vertical" size={12} style={{ width: "100%" }}>
      {/* Toggle del sentido de orden de los grupos (primero→último / último→primero) */}
      {groups.length > 1 && (
        <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          {paginacion}
          <Button size="small" onClick={() => expandirTodo(!todoExpandido)}>
            {todoExpandido ? "Contraer todo" : "Expandir todo"}
          </Button>
          <Tooltip title={ordenDesc
            ? "Mostrando el requerimiento más NUEVO primero — clic para ver la secuencia natural (-1, -2, …)"
            : "Mostrando la secuencia natural (-1, -2, …) — clic para ver el más NUEVO primero"}>
            <Button
              size="small"
              icon={ordenDesc ? <SortDescendingOutlined /> : <SortAscendingOutlined />}
              onClick={() => { toggleOrden(); setPagina(1); }}
            >
              {ordenDesc ? "Último primero" : "Primero → último"}
            </Button>
          </Tooltip>
        </div>
      )}
      {gruposPagina.map(({ nro, items }) => {
        const first = items[0];
        const status = first?.status_requerimiento?.nombre ?? first?.status_requerimiento_codigo ?? "BORRADOR";
        const statusColor = REQ_COLOR[first?.status_requerimiento_codigo ?? "BORRADOR"] ?? "default";
        const isCollapsed = busqueda.trim() ? false : estaContraido(nro, items);
        const hasBorrador = items.some((i) => i.status_requerimiento_codigo === "BORRADOR");
        const allEditable = items.every(
          (i) => i.status_requerimiento_codigo === "BORRADOR" || i.status_requerimiento_codigo === "SIN_APROBACION",
        );
        const isRealReq = nro !== "(sin nro)";
        const cantBorradores = items.filter((i) => i.status_requerimiento_codigo === "BORRADOR").length;
        // Subtotal del grupo por moneda. Misma jerarquía que precioEfectivo:
        // oc_precio_unitario (real) > precio_unitario > material.precio (estimado).
        // Excluye ANULADO/DESAPROBADO.
        const subtotalGrupo: Record<string, number> = {};
        for (const it of items) {
          const sr = it.status_requerimiento_codigo;
          if (sr === "ANULADO" || sr === "DESAPROBADO") continue;
          const cant = cantidadEfectiva(it);
          let pu: number | null = null;
          // La moneda de la OC vinculada (compra.moneda_codigo) es la
          // fuente de verdad — pisa a it.moneda si difieren. Sin esto,
          // items cuyo OTRepuesto.moneda quedo desincronizado (OC creada
          // en USD y luego cambiada a SOL en el editor pre-fix) siguen
          // mostrando la moneda vieja aunque el PDF de la OC muestre la
          // nueva. Normalizamos PEN legacy → SOL.
          const monedaOC = it.compra?.moneda_codigo === "PEN" ? "SOL" : it.compra?.moneda_codigo;
          let moneda = monedaOC ?? it.moneda ?? "USD";
          if (it.oc_precio_unitario != null) {
            pu = Number(it.oc_precio_unitario);
          } else if (it.precio_unitario != null) {
            pu = Number(it.precio_unitario);
          } else if (it.material?.precio != null) {
            pu = Number(it.material.precio);
            // Si NO hay OC vinculada, el fallback al material puede tener
            // su propia moneda. Con OC vinculada, ya se decidio antes.
            if (!monedaOC) moneda = it.material.moneda_codigo ?? moneda;
          }
          if (pu != null && Number.isFinite(pu)) {
            subtotalGrupo[moneda] = (subtotalGrupo[moneda] ?? 0) + cant * pu;
          }
        }
        const subtotalTexto = Object.entries(subtotalGrupo)
          .map(([m, t]) => `${m} ${t.toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
          .join(" · ");
        // Fecha del header: la más lejana de llegada de OC (fecha_entrega_esperada
        // de las OCs vinculadas a los items del grupo). Sirve para saber cuándo
        // llegará el requerimiento completo. Si ningún item tiene OC todavía,
        // cae a fecha_solicitud del primer item.
        const fechasOC = items
          .map((i) => i.compra?.fecha_entrega_esperada)
          .filter((d): d is string => !!d);
        const fechaMaxOC = fechasOC.length > 0
          ? fechasOC.reduce((a, b) => (a > b ? a : b))
          : null;
        const fechaHeader = fechaMaxOC ?? first?.fecha_solicitud ?? null;
        const fechaHeaderTooltip = fechaMaxOC
          ? "Fecha de llegada del último requerimiento en llegar"
          : "Fecha de solicitud (aún no hay OCs vinculadas)";
        return (
          <Card
            key={nro}
            size="small"
            styles={{ body: { padding: isCollapsed ? 0 : 0 } }}
            title={
              <Space size={8}>
                <Button
                  type="text" size="small"
                  icon={<span style={{ fontSize: 12 }}>{isCollapsed ? "▶" : "▼"}</span>}
                  onClick={() => toggle(nro, items)}
                />
                <Text strong style={{ fontSize: 13 }}>{nro}</Text>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {items.length} ítem{items.length !== 1 ? "s" : ""}
                  {fechaHeader && (
                    <Tooltip title={fechaHeaderTooltip}>
                      <span style={{ marginLeft: 4 }}>· {formatDateOnly(fechaHeader)}</span>
                    </Tooltip>
                  )}
                </Text>
                {subtotalTexto && (
                  <Tooltip title="Subtotal del requerimiento (precio real + estimado catálogo)">
                    <Tag color="blue" style={{ marginLeft: 4 }}>
                      💰 {subtotalTexto}
                    </Tag>
                  </Tooltip>
                )}
              </Space>
            }
            extra={
              <Space size={6}>
                {(() => {
                  const seleccionados = (selByGrupo[nro] ?? []) as number[];
                  if (!onEliminarLote || seleccionados.length === 0) return null;
                  return (
                    <Popconfirm
                      title={`Eliminar ${seleccionados.length} item(s) seleccionados`}
                      description="El backend solo permite eliminar items sin OC y que no estén APROBADO/ANULADO. El resto se salta."
                      okText="Eliminar" okButtonProps={{ danger: true }} cancelText="Cancelar"
                      onConfirm={async () => {
                        await onEliminarLote(seleccionados);
                        setSelDelGrupo(nro, []);
                      }}
                    >
                      <Button size="small" danger icon={<DeleteOutlined />}>
                        Eliminar seleccionados ({seleccionados.length})
                      </Button>
                    </Popconfirm>
                  );
                })()}
                {isRealReq && allEditable && onSetFechaRequerida && (
                  <FechaRequeridaBulkButton
                    nroReq={nro}
                    onApply={onSetFechaRequerida}
                    otFechaRecepcion={otFechaRecepcion}
                  />
                )}
                {isRealReq && allEditable && onAddItems && (
                  <Tooltip title="Agregar más items a este requerimiento">
                    <Button size="small" icon={<PlusOutlined />} onClick={() => onAddItems(nro)}>
                      Agregar items
                    </Button>
                  </Tooltip>
                )}
                {isRealReq && hasBorrador && onEnviarGrupo && (
                  <Popconfirm
                    title={`Enviar ${nro} a aprobación`}
                    description={`Se enviarán los ${cantBorradores} item(s) en BORRADOR. Después no se podrá editar desde acá.`}
                    onConfirm={() => onEnviarGrupo(nro)}
                    okText="Enviar" cancelText="Cancelar"
                  >
                    <Button size="small" type="primary" icon={<SendOutlined />}>
                      Enviar requerimiento ({cantBorradores})
                    </Button>
                  </Popconfirm>
                )}
                {(() => {
                  const obs = items.filter((i) => i.status_requerimiento_codigo === "OBSERVADO");
                  if (obs.length === 0) return null;
                  return (
                    <Tooltip title={<div>{obs.map((i) => <div key={i.id}>• {i.descripcion ?? `Item ${i.item_req ?? i.id}`} — {motivoObservado(i.observaciones)?.motivo ?? "sin motivo registrado"}</div>)}</div>}>
                      <Tag color="warning" icon={<ExclamationCircleOutlined />}>
                        {obs.length} observado{obs.length === 1 ? "" : "s"}
                      </Tag>
                    </Tooltip>
                  );
                })()}
                <Tag color={statusColor}>{status}</Tag>
              </Space>
            }
          >
            {!isCollapsed && (() => {
              const tabla = (
                <Table
                  rowKey="id"
                  columns={columns.filter((c) => (c as { key?: React.Key }).key !== "nro")}
                  components={components as never}
                  dataSource={items}
                  pagination={false}
                  size="small"
                  scroll={{ x: 2310 }}
                  rowClassName={(r) => r.status_requerimiento_codigo === "ANULADO" ? "req-anulado" : ""}
                  rowSelection={onEliminarLote ? {
                    selectedRowKeys: (selByGrupo[nro] ?? []),
                    onChange: (keys) => setSelDelGrupo(nro, keys),
                    // Solo permitimos seleccionar items eliminables por el backend:
                    // sin OC y en estados donde DELETE está aceptado (BORRADOR /
                    // SIN_APROBACION / DESAPROBADO). Los ya aprobados / con OC /
                    // anulados salen greyed-out.
                    getCheckboxProps: (r) => {
                      const sr = r.status_requerimiento_codigo ?? "BORRADOR";
                      const tieneOC = r.po_id != null;
                      const bloqueado = tieneOC || sr === "APROBADO" || sr === "ANULADO";
                      return { disabled: bloqueado };
                    },
                  } : undefined}
                />
              );
              return DragWrapper ? <DragWrapper>{tabla}</DragWrapper> : tabla;
            })()}
          </Card>
        );
      })}
      {paginacion && <div style={{ display: "flex", justifyContent: "flex-end" }}>{paginacion}</div>}
    </Space>
  );
}

// Botón con Popover que abre un DatePicker para setear fecha_requerida en todos los items del grupo.
function FechaRequeridaBulkButton({
  nroReq,
  onApply,
  otFechaRecepcion,
}: {
  nroReq: string;
  onApply: (nroReq: string, fecha: dayjs.Dayjs | null) => Promise<void>;
  otFechaRecepcion?: string | Date | null;
}) {
  const [open, setOpen] = useState(false);
  const [fecha, setFecha] = useState<dayjs.Dayjs | null>(null);
  const [saving, setSaving] = useState(false);
  const minDate = otFechaRecepcion ? dayjs(String(otFechaRecepcion).slice(0, 10)) : null;

  async function aplicar() {
    setSaving(true);
    try {
      await onApply(nroReq, fecha);
      setOpen(false);
      setFecha(null);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      trigger="click"
      placement="bottomRight"
      content={
        <div style={{ width: 240 }}>
          <Text strong style={{ fontSize: 12, display: "block", marginBottom: 6 }}>
            Fecha requerida para todo {nroReq}
          </Text>
          <DatePicker
            value={fecha}
            onChange={setFecha}
            format="DD/MM/YYYY"
            style={{ width: "100%" }}
            disabledDate={(d) => !!minDate && d.isBefore(minDate, "day")}
          />
          <Space style={{ marginTop: 10, width: "100%", justifyContent: "flex-end" }}>
            <Button size="small" onClick={() => { setOpen(false); setFecha(null); }}>
              Cancelar
            </Button>
            <Button size="small" type="primary" onClick={aplicar} loading={saving} disabled={!fecha}>
              Aplicar a todos
            </Button>
          </Space>
        </div>
      }
    >
      <Tooltip title="Fijar fecha requerida en todos los items del requerimiento">
        <Button size="small" icon={<CalendarOutlined />}>F. Requerida</Button>
      </Tooltip>
    </Popover>
  );
}
