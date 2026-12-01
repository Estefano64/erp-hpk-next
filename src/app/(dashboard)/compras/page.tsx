"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { useRouter } from "next/navigation";
import {
  Typography,
  Table,
  Button,
  Input,
  Tag,
  Row,
  Col,
  Card,
  Space,
  Tooltip,
  App,
  Statistic,
  Popconfirm,
  Segmented,
  Tabs,
  Badge,
  Upload,
  Select,
} from "antd";
import { TabIngresoPO } from "@/components/modules/inventario/MovimientosTabs";
import { OCAbiertasTab } from "@/app/(dashboard)/compras/oc-abiertas/page";
import {
  SearchOutlined,
  ReloadOutlined,
  EyeOutlined,
  EditOutlined,
  DeleteOutlined,
  StopOutlined,
  UnorderedListOutlined,
  ShoppingCartOutlined,
  ClockCircleOutlined,
  CheckCircleOutlined,
  WarningOutlined,
  HourglassOutlined,
  ExclamationCircleOutlined,
  InfoCircleOutlined,
  InboxOutlined,
  DatabaseOutlined,
  FilePdfOutlined,
  MessageOutlined,
  CheckOutlined,
  UploadOutlined,
  FileTextOutlined,
} from "@ant-design/icons";
import {
  numeracionColumn,
  paginacionEstandar,
  PAGINATION_PAGE_SIZE,
  useColumnasOcultas,
  ColumnasToggleButton,
  visibleColumns,
  filtroPorColumna,
  RangoFechasFiltro,
  dentroDeRango,
  useColumnasRedimensionables,
  usePersistedState,
  useRangoFechasPersistente,
  useAbortableFetch,
  columnasParaExcel,
  type ColumnasConExcel,
} from "@/lib/tables";
import { Popover, Divider } from "antd";
import { brand } from "@/lib/theme";
import { useEscrituraApi } from "@/lib/use-escritura";
import { useSession } from "next-auth/react";
import { rolesDesdeUser } from "@/lib/permisos";
import dayjs from "dayjs";
import CompraDetalleModal from "@/components/modules/compras/CompraDetalleModal";
import { ExportarExcelButton } from "@/components/ExportarExcelButton";
import { R2FileLink } from "@/components/R2FileLink";
import { uploadToR2 } from "@/lib/r2-client";

import { formatDateOnly, dateOnlyLocal } from "@/lib/dates";
const { Title, Text } = Typography;

interface Compra {
  id: number;
  numero_po: string;
  nombre: string | null;
  numero_req: string | null;
  ot_id: number | null;
  ot_numero: string | null;
  proveedor_id: number;
  proveedor_nombre: string | null;
  almacen_nombre: string | null;
  fecha_solicitud: string;
  fecha_entrega_esperada: string | null;
  fecha_entrega_real: string | null;
  estado: string;
  // Código real del estado: la etiqueta "En Proceso" también cubre INCOMPLETO
  // (ya recibido en parte), que NO se puede anular.
  status_oc_codigo?: string | null;
  subtotal: number;
  impuesto: number;
  total: number;
  moneda: string;
  tipo_pago: string | null;
  nro_factura: string | null;
  nro_guia: string | null;
  observaciones: string | null;
  cantidad_items: number;
  usuario_solicita: string;
  fecha_oc_creacion: string | null;
  fecha_req_creacion: string | null;
  // Adjuntos físicos (R2). El patrón "legacy" guardaba 1 guía/factura/pago en
  // los campos *_key de Compra. El nuevo permite N filas en compra_adjunto[].
  // El endpoint GET /api/compras devuelve ambos shapes — los unimos en la UI.
  guia_key: string | null;
  guia_nombre: string | null;
  factura_key: string | null;
  factura_nombre: string | null;
  pago_key: string | null;
  pago_nombre: string | null;
  adjuntos: { id: number; tipo: string; r2_key: string; nombre_archivo: string; tipo_mime: string | null; tamano: number | null; fecha_subida: string }[];
}

// Nombres de archivos de un tipo (legacy + multi) para el Excel, "; "-separados.
function nombresArchivos(r: Compra, tipo: string): string {
  const legacy = tipo === "guia" ? [r.guia_key, r.guia_nombre]
    : tipo === "factura" ? [r.factura_key, r.factura_nombre]
    : tipo === "pago" ? [r.pago_key, r.pago_nombre]
    : [null, null];
  const nombres: string[] = [];
  if (legacy[0]) nombres.push(legacy[1] || "(sin nombre)");
  for (const a of r.adjuntos ?? []) if (a.tipo === tipo) nombres.push(a.nombre_archivo || "(sin nombre)");
  return nombres.join("; ");
}

const estadoColor: Record<string, string> = {
  Pendiente: "gold",
  Aprobado: "blue",
  "En Proceso": "cyan",
  Recibido: "green",
  Cancelado: "red",
};

export default function ComprasPage() {
  const router = useRouter();
  const { message, modal } = App.useApp();
  // Editar/eliminar OCs es de logística (misma matriz que el servidor);
  // producción/contabilidad/etc. ven el listado en solo-lectura.
  const esLogistica = useEscrituraApi("/api/compras", "POST");
  // Anular una OC ya aceptada (En Proceso): admin, gerencia o logística
  // (el servidor valida lo mismo).
  const { data: session } = useSession();
  const puedeAnularEnProceso = rolesDesdeUser(session?.user as { roles?: string[] } | undefined)
    .some((r) => r === "admin" || r === "gerencia" || r === "logistica");

  const [data, setData] = useState<Compra[]>([]);
  const [loading, setLoading] = useState(false);
  // Filtros persistidos por usuario.
  const [search, setSearch] = usePersistedState<string>("compras-list-search", "");
  const [estado, setEstado] = usePersistedState<string>("compras-list-estado", "");
  // Filtro por estado de documentación (guía + factura). "todos" = no filtra,
  // "completos" = ambas cargadas, "incompletos" = falta al menos una.
  const [filtroDocs, setFiltroDocs] = usePersistedState<"todos" | "completos" | "incompletos">(
    "compras-list-filtro-docs", "todos",
  );
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGINATION_PAGE_SIZE);

  const [modalId, setModalId] = useState<number | null>(null);
  const { ocultas, setOcultas } = useColumnasOcultas("compras-list-cols-v2", [
    "numero_req", "ot_numero", "fecha_entrega_real", "impuesto", "moneda",
  ]);
  const { rango: rangoSolicitud, setRango: setRangoSolicitud } = useRangoFechasPersistente("compras-list-rango-solicitud");
  const { rango: rangoEntrega, setRango: setRangoEntrega } = useRangoFechasPersistente("compras-list-rango-entrega");
  // Filas después de TODOS los filtros (búsqueda + rangos de fecha + filtros de
  // columna). La setea el Table.onChange. Si está null, el export cae a
  // `data` filtrada solo por los rangos de fecha (sin filtros de columna).
  const [vistaActual, setVistaActual] = useState<Compra[] | null>(null);

  const abortable = useAbortableFetch();
  const fetchData = useCallback(async () => {
    const controller = abortable.start();
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (search) params.set("search", search);
      if (estado) params.set("estado", estado);
      const res = await fetch(`/api/compras?${params}`, { signal: controller.signal });
      const json = await res.json();
      if (controller.signal.aborted) return;
      setData(json.data ?? []);
    } catch (e) {
      if (abortable.isAbort(e)) return;
      message.error("Error al cargar compras");
    } finally {
      if (abortable.isCurrent(controller)) setLoading(false);
    }
  }, [search, estado, message, abortable]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  function handleDelete(id: number) {
    // Pre-check del estado de la OC. El endpoint DELETE solo permite borrar
    // OCs en estado Pendiente (PEND_OC). Si está aceptada / en proceso /
    // recibida, hay que usar "Anular" desde /aprobaciones (que marca
    // status_oc = ANULADO sin perder la traza). Antes el user clickeaba
    // Eliminar, recibía un error breve y no sabía qué hacer.
    const compra = data.find((c) => c.id === id);
    if (compra && compra.estado !== "Pendiente") {
      modal.error({
        title: "Esta OC no se puede eliminar",
        content: (
          <div style={{ marginTop: 8 }}>
            <Text>
              La OC <b>{compra.numero_po}</b> está en estado <b>{compra.estado}</b>.
            </Text>
            <Text style={{ display: "block", marginTop: 8 }}>
              Solo las OCs en estado <b>Pendiente</b> se pueden eliminar (porque aún no se
              recibieron ni se procesaron). Para esta OC corresponde
              <b> Anular</b>, que la marca como cancelada sin perder la traza
              en el historial.
            </Text>
            <Text type="secondary" style={{ display: "block", marginTop: 8, fontSize: 12 }}>
              Si está <b>En Proceso</b> (aceptada y sin recibir), usá el botón
              <b> Anular OC</b> (ícono rojo) en la columna Acciones.
            </Text>
          </div>
        ),
        okText: "Entendido",
        width: 480,
      });
      return;
    }

    let motivo = "";
    modal.confirm({
      title: "Eliminar compra",
      content: (
        <div style={{ marginTop: 8 }}>
          <Text style={{ fontSize: 12 }}>Motivo</Text>
          <Input.TextArea
            rows={3}
            maxLength={500}
            showCount
            placeholder="Ej. cancelación del cliente, error de proveedor"
            onChange={(e) => { motivo = e.target.value; }}
            style={{ marginTop: 8 }}
          />
        </div>
      ),
      okText: "Eliminar",
      okButtonProps: { danger: true },
      cancelText: "Cancelar",
      width: 460,
      onOk: async () => {
        const txt = motivo.trim();
        try {
          const res = await fetch(`/api/compras/${id}`, {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ motivo: txt || null }),
          });
          const json = await res.json().catch(() => ({} as { error?: string; message?: string }));
          if (!res.ok) {
            // Surface server's actual error message — antes mostraba el
            // genérico "Error al eliminar" y el user no sabía qué fallaba.
            throw new Error(json.error || `Error al eliminar (HTTP ${res.status})`);
          }
          message.success(json.message || "OC anulada y requerimientos liberados");
        } catch (err: unknown) {
          message.error(err instanceof Error ? err.message : "Error desconocido");
          throw err;
        } finally {
          // Siempre refrescar: el backend puede haber cambiado el estado aún
          // cuando la respuesta llegó mal. Esto evita ver la fila vieja
          // como "Pendiente" después de un soft-delete exitoso.
          fetchData();
        }
      },
    });
  }

  // Anula una OC aceptada que todavía no se recibió (PROCESO). Los
  // requerimientos vuelven a "Listos para OC" para generar otra OC.
  function handleAnular(r: Compra) {
    let motivo = "";
    modal.confirm({
      title: `Anular OC ${r.numero_po}`,
      width: 500,
      content: (
        <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 8 }}>
          <Text style={{ fontSize: 12 }}>
            La OC queda <b>Cancelada</b> (con su historial). Sus requerimientos vuelven a
            <b> Listos para OC</b> para comprarlos con otra OC; los ítems agregados solo en esta
            OC se eliminan.
          </Text>
          <div>
            <Text style={{ fontSize: 12 }}>Motivo *</Text>
            <Input.TextArea
              rows={3}
              maxLength={500}
              showCount
              placeholder="Ej. proveedor no puede atender, cambio de proveedor, error en la OC"
              onChange={(e) => { motivo = e.target.value; }}
              style={{ marginTop: 4 }}
            />
          </div>
        </div>
      ),
      okText: "Anular OC",
      okButtonProps: { danger: true },
      cancelText: "Volver",
      onOk: async () => {
        const txt = motivo.trim();
        if (!txt) {
          message.warning("Escribí el motivo de la anulación.");
          throw new Error("motivo");
        }
        try {
          const res = await fetch(`/api/compras/${r.id}/anular`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ motivo: txt }),
          });
          const json = await res.json().catch(() => ({} as { error?: string }));
          if (!res.ok) throw new Error(json.error || `Error al anular (HTTP ${res.status})`);
          message.success(`OC ${r.numero_po} anulada; sus requerimientos quedaron listos para otra OC.`);
        } catch (err: unknown) {
          message.error(err instanceof Error ? err.message : "Error al anular");
          throw err;
        } finally {
          fetchData();
        }
      },
    });
  }

  function handleAceptar(id: number) {
    // Tres campos opcionales (mismo patrón que /aprobaciones):
    //   descripcion → resumen corto (etiqueta en listados, ≤300)
    //   detalle     → texto largo (motivo, contexto)
    //   comentario  → nota libre (≤500)
    let descripcion = "";
    let detalle = "";
    let comentario = "";
    modal.confirm({
      title: "Aceptar OC",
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
              placeholder="Ej. aprobada después de revisar precios"
              onChange={(e) => { comentario = e.target.value; }}
              style={{ marginTop: 4 }}
            />
          </div>
        </div>
      ),
      okText: "Aceptar OC",
      cancelText: "Cancelar",
      width: 520,
      onOk: async () => {
        try {
          const res = await fetch(`/api/compras/${id}/aceptar`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              comentario: comentario.trim() || null,
              descripcion: descripcion.trim() || null,
              detalle: detalle.trim() || null,
            }),
          });
          const json = await res.json();
          if (!res.ok) throw new Error(json.error || "Error al aceptar OC");
          message.success("OC aceptada");
          fetchData();
        } catch (err: unknown) {
          message.error(err instanceof Error ? err.message : "Error");
          throw err;
        }
      },
    });
  }

  // KPIs
  const pendientes = data.filter((c) => c.estado === "Pendiente").length;
  const enProceso = data.filter((c) => c.estado === "En Proceso" || c.estado === "Aprobado").length;
  // "Faltan por llegar": cualquier OC que NO esté recibida ni anulada (es decir,
  // toda OC con material en camino o esperando aprobación). Cubre Pendiente,
  // En Proceso, Aprobado, Incompleto.
  const ESTADOS_LLEGADOS = new Set(["Recibido", "Completo", "Anulado"]);
  const faltanLlegar = data.filter((c) => !ESTADOS_LLEGADOS.has(c.estado)).length;
  // "Próximos a llegar": OC no recibida con fecha de entrega esperada dentro
  // de los próximos 7 días (incluye hoy). Para que aparezca, la fecha debe
  // existir y no estar vencida.
  const hoy = dayjs().startOf("day");
  const limiteProximo = hoy.add(7, "day").endOf("day");
  const proximosLlegar = data.filter((c) => {
    if (ESTADOS_LLEGADOS.has(c.estado)) return false;
    if (!c.fecha_entrega_esperada) return false;
    const f = dayjs(c.fecha_entrega_esperada);
    if (!f.isValid()) return false;
    return !f.isBefore(hoy) && !f.isAfter(limiteProximo);
  }).length;
  // "Vencidos": OC no recibida cuya fecha de entrega esperada ya pasó (anterior
  // a hoy). Estos son los que generan alerta — el proveedor se demoró.
  const vencidos = data.filter((c) => {
    if (ESTADOS_LLEGADOS.has(c.estado)) return false;
    if (!c.fecha_entrega_esperada) return false;
    const f = dayjs(c.fecha_entrega_esperada);
    if (!f.isValid()) return false;
    return f.isBefore(hoy);
  }).length;
  // Suma del valor total sin IGV (= subtotal). El usuario pidió ver montos
  // sin IGV en este listado.
  const totalValor = data.reduce((s, c) => s + Number(c.subtotal || 0), 0);

  // Filas que efectivamente se muestran en la tabla (rangos aplicados).
  // El Table.onChange aplica encima los filtros de columna y lo persistimos
  // en `vistaActual` para que el export respete esos filtros también.
  const filasMostradas = useMemo(
    () => data.filter((r) => {
      if (!dentroDeRango(r, "fecha_solicitud", rangoSolicitud)) return false;
      if (!dentroDeRango(r, "fecha_entrega_esperada", rangoEntrega)) return false;
      if (filtroDocs !== "todos") {
        const completa = !!(r.nro_guia && r.nro_factura);
        if (filtroDocs === "completos" && !completa) return false;
        if (filtroDocs === "incompletos" && completa) return false;
      }
      return true;
    }),
    [data, rangoSolicitud, rangoEntrega, filtroDocs],
  );

  // Reset cuando cambian datos o rangos: el Table reaplica filtros sobre el
  // nuevo dataset y vuelve a avisarnos vía onChange.
  useEffect(() => { setVistaActual(null); }, [filasMostradas]);

  // Valores unicos para filtros
  const valoresUnicos = (campo: keyof Compra) => {
    const set = new Set<string>();
    data.forEach((r) => {
      const v = r[campo];
      if (v !== null && v !== undefined && v !== "") set.add(String(v));
    });
    return [...set].sort().map((v) => ({ text: v, value: v }));
  };

  const popoverContent = (r: Compra) => (
    <div style={{ maxWidth: 340, fontSize: 12 }}>
      <div style={{ fontWeight: 600, color: brand.navy, marginBottom: 6 }}>OC: {r.numero_po}</div>
      <Row gutter={[8, 4]}>
        <Col span={12}><span style={{ color: "#888" }}>Proveedor:</span> <b>{r.proveedor_nombre || "-"}</b></Col>
        <Col span={12}><span style={{ color: "#888" }}>Almacén:</span> <b>{r.almacen_nombre || "-"}</b></Col>
        <Col span={12}><span style={{ color: "#888" }}>Items:</span> <b>{r.cantidad_items}</b></Col>
        <Col span={12}><span style={{ color: "#888" }}>Moneda:</span> <b>{r.moneda}</b></Col>
        <Col span={24}><span style={{ color: "#888" }}>F. Solicitud:</span> <b>{formatDateOnly(r.fecha_solicitud)}</b></Col>
        <Col span={24}><span style={{ color: "#888" }}>F. Entrega Esp:</span> <b>{r.fecha_entrega_esperada ? formatDateOnly(r.fecha_entrega_esperada) : "-"}</b></Col>
        <Col span={24}><span style={{ color: "#888" }}>F. Entrega Real:</span> <b>{r.fecha_entrega_real ? formatDateOnly(r.fecha_entrega_real) : "-"}</b></Col>
        <Col span={12}><span style={{ color: "#888" }}>Subtotal:</span> <b>{Number(r.subtotal).toFixed(2)}</b></Col>
        <Col span={12}><span style={{ color: "#888" }}>IGV:</span> <b>{Number(r.impuesto).toFixed(2)}</b></Col>
        <Col span={24}><span style={{ color: "#888" }}>Total:</span> <b style={{ color: brand.navy }}>{r.moneda} {Number(r.total).toFixed(2)}</b></Col>
        {r.nro_factura && <Col span={24}><span style={{ color: "#888" }}>Factura:</span> <b>{r.nro_factura}</b></Col>}
        {r.usuario_solicita && <Col span={24}><span style={{ color: "#888" }}>Usuario:</span> <b>{r.usuario_solicita}</b></Col>}
      </Row>
      <Divider style={{ margin: "8px 0" }} />
      <Tag color={estadoColor[r.estado] || "default"}>{r.estado}</Tag>
      {r.observaciones && <div style={{ marginTop: 6, fontSize: 11, fontStyle: "italic" }}>{r.observaciones}</div>}
    </div>
  );

  // ── Helpers de adjuntos para las columnas Guía / Factura / Comprobante Pago ──
  // Refactor (2026-06): se trajo la funcionalidad de /compras/contabilidad
  // a la tabla principal de Compras, así el equipo sube/elimina guías y
  // facturas sin cambiar de pantalla.
  type TipoArchivo = "guia" | "factura" | "pago" | "guia_llegada";
  const ETIQUETA_TIPO: Record<TipoArchivo, string> = {
    guia: "Guía",
    factura: "Factura",
    pago: "Comprobante de pago",
    guia_llegada: "Guía de llegada",
  };
  const [uploadingSlot, setUploadingSlot] = useState<string | null>(null);

  const subirArchivo = async (compraId: number, tipo: TipoArchivo, file: File) => {
    const slot = `${compraId}-${tipo}`;
    setUploadingSlot(slot);
    try {
      const meta = await uploadToR2({
        file,
        uploadUrlEndpoint: `/api/compras/${compraId}/guia/upload-url?tipo=${tipo}`,
      });
      const res = await fetch(`/api/compras/${compraId}/adjuntos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tipo, ...meta }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Error al registrar archivo");
      message.success(`${ETIQUETA_TIPO[tipo]} subida`);
      fetchData();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "Error al subir");
    } finally {
      setUploadingSlot(null);
    }
  };
  const eliminarLegacy = async (compraId: number, tipo: TipoArchivo) => {
    try {
      const res = await fetch(`/api/compras/${compraId}/guia?tipo=${tipo}`, { method: "DELETE" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Error al eliminar archivo");
      message.success("Archivo eliminado");
      fetchData();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "Error al eliminar");
    }
  };
  const eliminarAdjunto = async (compraId: number, adjuntoId: number) => {
    try {
      const res = await fetch(`/api/compras/${compraId}/adjuntos/${adjuntoId}`, { method: "DELETE" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Error al eliminar adjunto");
      message.success("Archivo eliminado");
      fetchData();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "Error al eliminar");
    }
  };

  // Renderiza la lista de archivos del tipo (legacy + multi) + botón "Subir".
  const archivoCell = (
    r: Compra,
    tipo: TipoArchivo,
    resource: "compra-guia" | "compra-factura" | "compra-pago" | "compra-guia-llegada",
  ) => {
    const label = ETIQUETA_TIPO[tipo];
    const slot = `${r.id}-${tipo}`;
    const uploading = uploadingSlot === slot;
    // guia_llegada NO tiene campo legacy en Compra — solo vive en CompraAdjunto.
    const legacyKey = tipo === "guia" ? r.guia_key
      : tipo === "factura" ? r.factura_key
      : tipo === "pago" ? r.pago_key
      : null;
    const legacyNombre = tipo === "guia" ? r.guia_nombre
      : tipo === "factura" ? r.factura_nombre
      : tipo === "pago" ? r.pago_nombre
      : null;
    const multi = (r.adjuntos ?? []).filter((a) => a.tipo === tipo);
    const filas: Array<{ adjId: number | null; r2Key: string; nombre: string | null }> = [];
    if (legacyKey) filas.push({ adjId: null, r2Key: legacyKey, nombre: legacyNombre });
    for (const a of multi) filas.push({ adjId: a.id, r2Key: a.r2_key, nombre: a.nombre_archivo });
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        {filas.length === 0 ? (
          <Tag color="default" style={{ margin: 0, fontSize: 10 }}>Sin {label.toLowerCase()}</Tag>
        ) : (
          filas.map((f) => (
            <Space key={f.adjId ?? `legacy-${f.r2Key}`} size={4}>
              <R2FileLink resource={resource} resourceId={r.id} r2Key={f.r2Key} style={{ fontSize: 11 }}>
                <FileTextOutlined style={{ color: brand.cyan, marginRight: 4 }} />
                {f.nombre || `Ver ${label.toLowerCase()}`}
              </R2FileLink>
              <Popconfirm
                title={`¿Eliminar este ${label.toLowerCase()}?`}
                onConfirm={() => (f.adjId == null ? eliminarLegacy(r.id, tipo) : eliminarAdjunto(r.id, f.adjId))}
                okType="danger"
                okText="Eliminar"
                cancelText="Cancelar"
              >
                <Button size="small" type="text" danger icon={<DeleteOutlined />} />
              </Popconfirm>
            </Space>
          ))
        )}
        <Upload
          showUploadList={false}
          accept=".pdf,image/*"
          beforeUpload={(file) => { subirArchivo(r.id, tipo, file as File); return false; }}
          disabled={uploading}
        >
          <Button size="small" icon={<UploadOutlined />} loading={uploading}>
            {filas.length > 0 ? "Subir otra" : "Subir"}
          </Button>
        </Upload>
      </div>
    );
  };

  // Guarda nro_guia / nro_factura desde la tabla. Patch al endpoint general
  // de compras (que ya acepta esos campos).
  const guardarNro = async (compraId: number, campo: "nro_guia" | "nro_factura", valor: string) => {
    try {
      const res = await fetch(`/api/compras/${compraId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [campo]: valor.trim() || null }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error ?? "Error al guardar");
      }
      message.success(`${campo === "nro_guia" ? "Nro de guía" : "Nro de factura"} actualizado`);
      fetchData();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "Error al guardar");
    }
  };

  // Componente local de edición inline multi-valor. Cada número (guía o
  // factura) es un Tag con botón X para eliminarlo individualmente. Para
  // agregar uno nuevo: escribir y Enter (o blur con texto).
  //
  // La BD persiste como string coma-separado; convertimos array<->string
  // al cargar/guardar para que el endpoint PUT no necesite cambiar.
  const NroEditable = ({ compraId, campo, valor }: { compraId: number; campo: "nro_guia" | "nro_factura"; valor: string | null }) => {
    const partes = useMemo(
      () => (valor ?? "").split(/[,\n]/).map((s) => s.trim()).filter(Boolean),
      [valor],
    );
    const [savingLocal, setSavingLocal] = useState(false);
    const guardarLista = async (nueva: string[]) => {
      setSavingLocal(true);
      try {
        await guardarNro(compraId, campo, nueva.join(", "));
      } finally {
        setSavingLocal(false);
      }
    };
    return (
      <Select
        mode="tags"
        size="small"
        value={partes}
        onChange={(vals) => guardarLista(vals as string[])}
        placeholder="Tipeá y Enter para agregar"
        tokenSeparators={[",", "\n"]}
        suffixIcon={null}
        style={{ width: "100%", fontSize: 12 }}
        disabled={savingLocal}
        notFoundContent={null}
      />
    );
  };

  const columns: ColumnasConExcel<Compra> = [
    { ...numeracionColumn<Compra>({ current: page, pageSize }), excel: false },
    {
      key: "numero_po",
      excel: { label: "Nro OC", value: (r: Compra) => r.numero_po },
      title: "Nro OC",
      dataIndex: "numero_po",
      width: 130,
      filters: valoresUnicos("numero_po"),
      filterSearch: true,
      onFilter: (value, r) => r.numero_po === value,
      sorter: (a, b) => a.numero_po.localeCompare(b.numero_po),
      render: (v, r) => (
        <Popover content={popoverContent(r)} placement="right" mouseEnterDelay={0.3} trigger="hover">
          <div style={{ cursor: "help", display: "flex", alignItems: "center", gap: 4 }}>
            <InfoCircleOutlined style={{ color: brand.cyan, fontSize: 11 }} />
            <Tag color={brand.navy}>{v}</Tag>
          </div>
        </Popover>
      ),
    },
    {
      key: "nombre",
      excel: { label: "Nombre OC", value: (r: Compra) => r.nombre ?? "" },
      title: "Nombre OC",
      dataIndex: "nombre",
      width: 240,
      sorter: (a, b) => (a.nombre || "").localeCompare(b.nombre || ""),
      render: (v: string | null) => v ? (
        <span style={{ fontSize: 12, color: "#1C2B5B" }}>{v}</span>
      ) : (
        <span style={{ fontSize: 11, color: "#bbb", fontStyle: "italic" }}>—</span>
      ),
    },
    {
      key: "estado",
      excel: { label: "Estado", value: (r: Compra) => r.estado },
      title: "Estado",
      dataIndex: "estado",
      width: 110,
      filters: [
        { text: "Pendiente", value: "Pendiente" },
        { text: "Aprobado", value: "Aprobado" },
        { text: "En Proceso", value: "En Proceso" },
        { text: "Recibido", value: "Recibido" },
        { text: "Cancelado", value: "Cancelado" },
      ],
      onFilter: (value, r) => r.estado === value,
      render: (v: string) => <Tag color={estadoColor[v] || "default"}>{v}</Tag>,
    },
    {
      key: "proveedor_nombre",
      excel: { label: "Proveedor", value: (r: Compra) => r.proveedor_nombre ?? "" },
      title: "Proveedor",
      dataIndex: "proveedor_nombre",
      width: 200,
      ellipsis: true,
      filters: valoresUnicos("proveedor_nombre"),
      filterSearch: true,
      onFilter: (value, r) => r.proveedor_nombre === value,
      sorter: (a, b) => (a.proveedor_nombre ?? "").localeCompare(b.proveedor_nombre ?? ""),
    },
    {
      key: "almacen_nombre",
      excel: { label: "Almacén", value: (r: Compra) => r.almacen_nombre ?? "" },
      title: "Almacén",
      dataIndex: "almacen_nombre",
      width: 140,
      ellipsis: true,
      filters: valoresUnicos("almacen_nombre"),
      filterSearch: true,
      onFilter: (value, r) => r.almacen_nombre === value,
    },
    {
      key: "fecha_solicitud",
      excel: { label: "F. Solicitud", value: (r: Compra) => dateOnlyLocal(r.fecha_solicitud) },
      title: "F. Solicitud",
      dataIndex: "fecha_solicitud",
      width: 110,
      render: (v: string) => formatDateOnly(v),
      sorter: (a, b) => (a.fecha_solicitud ?? "").localeCompare(b.fecha_solicitud ?? ""),
    },
    {
      key: "fecha_req_creacion",
      excel: { label: "Creación REQ", value: (r: Compra) => dateOnlyLocal(r.fecha_req_creacion) },
      title: "Creación REQ",
      dataIndex: "fecha_req_creacion",
      width: 120,
      align: "center",
      sorter: (a, b) => (a.fecha_req_creacion ?? "").localeCompare(b.fecha_req_creacion ?? ""),
      render: (v: string | null) => v ? dayjs(v).format("DD/MM/YY") : <span style={{ color: "#bbb" }}>—</span>,
    },
    {
      key: "fecha_oc_creacion",
      excel: { label: "Creación OC", value: (r: Compra) => (r.fecha_oc_creacion ? new Date(r.fecha_oc_creacion) : null), z: "dd/mm/yyyy hh:mm" },
      title: "Creación OC",
      dataIndex: "fecha_oc_creacion",
      width: 130,
      align: "center",
      sorter: (a, b) => (a.fecha_oc_creacion ?? "").localeCompare(b.fecha_oc_creacion ?? ""),
      render: (v: string | null) => v ? dayjs(v).format("DD/MM/YY HH:mm") : <span style={{ color: "#bbb" }}>—</span>,
    },
    {
      key: "fecha_entrega_esperada",
      excel: { label: "F. Entrega Esp.", value: (r: Compra) => dateOnlyLocal(r.fecha_entrega_esperada) },
      title: "F. Entrega Esp.",
      dataIndex: "fecha_entrega_esperada",
      width: 120,
      sorter: (a, b) => (a.fecha_entrega_esperada ?? "").localeCompare(b.fecha_entrega_esperada ?? ""),
      filters: [...new Set(data.map((r) => r.fecha_entrega_esperada).filter(Boolean) as string[])]
        .sort().map((v) => ({ text: formatDateOnly(v), value: v })),
      filterSearch: true,
      onFilter: (value, r) => r.fecha_entrega_esperada === value,
      render: (v: string | null) => (v ? formatDateOnly(v) : "-"),
    },
    {
      key: "cantidad_items",
      excel: { label: "Items", value: (r: Compra) => r.cantidad_items },
      title: "Items",
      dataIndex: "cantidad_items",
      width: 70,
      align: "center",
      sorter: (a, b) => a.cantidad_items - b.cantidad_items,
      filters: [...new Set(data.map((r) => r.cantidad_items))].sort((a, b) => a - b)
        .map((v) => ({ text: String(v), value: String(v) })),
      filterSearch: true,
      onFilter: (value, r) => String(r.cantidad_items) === value,
    },
    {
      // "PU (sin igv)" = precio unitario promedio sin IGV = subtotal / cantidad_items.
      // Para OCs de un único item equivale al precio unitario exacto; para OCs
      // multi-item es el promedio. Útil como referencia.
      key: "pu_sin_igv",
      excel: { label: "PU (sin IGV)", value: (r: Compra) => (r.cantidad_items > 0 ? Number((Number(r.subtotal) / r.cantidad_items).toFixed(2)) : 0), z: "#,##0.00" },
      title: "PU (sin IGV)",
      width: 110,
      align: "right",
      sorter: (a, b) => {
        const puA = a.cantidad_items > 0 ? Number(a.subtotal) / a.cantidad_items : 0;
        const puB = b.cantidad_items > 0 ? Number(b.subtotal) / b.cantidad_items : 0;
        return puA - puB;
      },
      render: (_: unknown, r: Compra) => {
        const pu = r.cantidad_items > 0 ? Number(r.subtotal) / r.cantidad_items : 0;
        return pu.toFixed(2);
      },
    },
    {
      // "Total (sin IGV) = PU × CANT" — es el subtotal del modelo (sin IGV).
      // Antes acá se mostraba `total` que SÍ incluye IGV; el usuario pidió ver
      // el total sin IGV en este listado.
      key: "total_sin_igv",
      excel: { label: "Total (sin IGV)", value: (r: Compra) => Number(r.subtotal), z: "#,##0.00" },
      title: "Total (sin IGV)",
      dataIndex: "subtotal",
      width: 130,
      align: "right",
      render: (v: number, r: Compra) => (
        <span style={{ fontWeight: 600, color: brand.navy }}>
          {r.moneda} {Number(v).toFixed(2)}
        </span>
      ),
      sorter: (a, b) => Number(a.subtotal) - Number(b.subtotal),
    },
    {
      key: "nro_guia",
      excel: { label: "Nro Guía", value: (r: Compra) => r.nro_guia ?? "" },
      title: "Nro Guía",
      dataIndex: "nro_guia",
      width: 150,
      ...filtroPorColumna(data, "nro_guia"),
      render: (v: string | null, r) => <NroEditable compraId={r.id} campo="nro_guia" valor={v} />,
    },
    {
      key: "archivos_guia",
      excel: { label: "Archivos Guía", value: (r: Compra) => nombresArchivos(r, "guia") },
      title: "Archivos Guía",
      width: 230,
      render: (_v, r) => archivoCell(r, "guia", "compra-guia"),
    },
    {
      key: "nro_factura",
      excel: { label: "Nro Factura", value: (r: Compra) => r.nro_factura ?? "" },
      title: "Nro Factura",
      dataIndex: "nro_factura",
      width: 150,
      ...filtroPorColumna(data, "nro_factura"),
      render: (v: string | null, r) => <NroEditable compraId={r.id} campo="nro_factura" valor={v} />,
    },
    {
      key: "archivos_factura",
      excel: { label: "Archivos Factura", value: (r: Compra) => nombresArchivos(r, "factura") },
      title: "Archivos Factura",
      width: 230,
      render: (_v, r) => archivoCell(r, "factura", "compra-factura"),
    },
    {
      key: "archivos_guia_llegada",
      excel: { label: "Guía de llegada", value: (r: Compra) => nombresArchivos(r, "guia_llegada") },
      title: "Guía de llegada",
      width: 230,
      render: (_v, r) => archivoCell(r, "guia_llegada", "compra-guia-llegada"),
    },
    {
      key: "comprobante_pago",
      excel: {
        label: "Comprobante Pago",
        value: (r: Compra) => {
          if (r.tipo_pago !== "CONTADO" && r.tipo_pago !== "TRANSFERENCIA") return r.tipo_pago === "CREDITO" ? "N/A (crédito)" : "";
          return nombresArchivos(r, "pago");
        },
      },
      title: "Comprobante Pago",
      width: 230,
      render: (_v, r) => {
        // Solo aplica a OCs CONTADO o TRANSFERENCIA. Para CRÉDITO se muestra
        // marcador para que la columna no quede ambigua.
        const aplica = r.tipo_pago === "CONTADO" || r.tipo_pago === "TRANSFERENCIA";
        if (!aplica) {
          return (
            <Text type="secondary" style={{ fontSize: 11 }}>
              {r.tipo_pago === "CREDITO" ? "N/A (crédito)" : "—"}
            </Text>
          );
        }
        return archivoCell(r, "pago", "compra-pago");
      },
    },
    {
      key: "observaciones",
      excel: { label: "Comentarios", value: (r: Compra) => r.observaciones ?? "" },
      title: "Comentarios",
      dataIndex: "observaciones",
      width: 220,
      ellipsis: true,
      render: (v: string | null) =>
        v ? (
          <Tooltip title={v}>
            <Space size={4}>
              <MessageOutlined style={{ color: brand.cyan }} />
              <span style={{ fontSize: 12 }}>{v}</span>
            </Space>
          </Tooltip>
        ) : (
          <span style={{ color: "#bbb" }}>—</span>
        ),
    },
    {
      key: "usuario_solicita",
      excel: { label: "Usuario", value: (r: Compra) => r.usuario_solicita ?? "" },
      title: "Usuario",
      dataIndex: "usuario_solicita",
      width: 120,
      ...filtroPorColumna(data, "usuario_solicita"),
    },
    // ── Columnas opcionales (ocultas por default) ──
    {
      excel: { label: "Nro Req.", value: (r: Compra) => r.numero_req ?? "" },
      key: "numero_req", title: "Nro Req.", dataIndex: "numero_req", width: 120,
      ...filtroPorColumna(data, "numero_req"),
      render: (v: string | null) => v ?? "-",
    },
    {
      excel: { label: "OT", value: (r: Compra) => r.ot_numero ?? "" },
      key: "ot_numero", title: "OT", dataIndex: "ot_numero", width: 120,
      ...filtroPorColumna(data, "ot_numero"),
      render: (v: string | null) => v ?? "-",
    },
    {
      excel: { label: "F. Entrega real", value: (r: Compra) => dateOnlyLocal(r.fecha_entrega_real) },
      key: "fecha_entrega_real", title: "F. Entrega real", dataIndex: "fecha_entrega_real", width: 130,
      sorter: (a, b) => (a.fecha_entrega_real ?? "").localeCompare(b.fecha_entrega_real ?? ""),
      render: (v: string | null) => formatDateOnly(v),
    },
    {
      excel: { label: "Impuesto", value: (r: Compra) => (r.impuesto != null ? Number(r.impuesto) : ""), z: "#,##0.00" },
      key: "impuesto", title: "Impuesto", dataIndex: "impuesto", width: 100, align: "right",
      sorter: (a, b) => (a.impuesto ?? 0) - (b.impuesto ?? 0),
      render: (v: number | null) => v != null ? Number(v).toLocaleString() : "-",
    },
    {
      excel: { label: "Moneda", value: (r: Compra) => r.moneda ?? "" },
      key: "moneda", title: "Moneda", dataIndex: "moneda", width: 80, align: "center",
      filters: [...new Set(data.map((r) => r.moneda).filter(Boolean) as string[])].sort().map((v) => ({ text: v, value: v })),
      onFilter: (value, r) => r.moneda === value,
      render: (v: string | null) => v ?? "-",
    },
    {
      key: "acciones",
      excel: false,
      title: "Acciones",
      width: 130,
      align: "center",
      fixed: "right",
      render: (_: unknown, r: Compra) => (
        <Space size={0}>
          <Tooltip title="Ver detalle">
            <Button type="text" icon={<EyeOutlined />} onClick={() => setModalId(r.id)} />
          </Tooltip>
          {esLogistica && (
            <Tooltip title="Editar items (tipo Excel)">
              <Button type="text" icon={<EditOutlined style={{ color: brand.cyan }} />} onClick={() => router.push(`/compras/${r.id}/editar`)} />
            </Tooltip>
          )}
          <Tooltip title="Generar PDF (OC)">
            <Button type="text" icon={<FilePdfOutlined style={{ color: "#cf1322" }} />} onClick={() => window.open(`/api/compras/${r.id}/pdf`, "_blank")} />
          </Tooltip>
          {r.estado === "Pendiente" && (
            <Tooltip title="Aceptar OC (pasa a En Proceso)">
              <Popconfirm
                title={`¿Aceptar la OC ${r.numero_po}?`}
                description="La OC quedará en estado En Proceso y registrará tu usuario como aprobador."
                onConfirm={() => handleAceptar(r.id)}
                okText="Aceptar"
                cancelText="Cancelar"
              >
                <Button type="text" icon={<CheckOutlined style={{ color: "#52c41a" }} />} />
              </Popconfirm>
            </Tooltip>
          )}
          {puedeAnularEnProceso && r.status_oc_codigo === "PROCESO" && (
            <Tooltip title="Anular OC (aceptada, todavía sin recibir)">
              <Button type="text" danger icon={<StopOutlined />} onClick={() => handleAnular(r)} />
            </Tooltip>
          )}
          {esLogistica && r.estado === "Pendiente" && (
            <Tooltip title="Eliminar">
              <Popconfirm
                title="¿Eliminar esta OC?"
                description="Solo se pueden eliminar OCs Pendientes"
                onConfirm={() => handleDelete(r.id)}
                okText="Eliminar"
                cancelText="Cancelar"
              >
                <Button type="text" danger icon={<DeleteOutlined />} />
              </Popconfirm>
            </Tooltip>
          )}
        </Space>
      ),
    },
  ];

  const { columnas: columnsResizable, components: tableComponents, resetAnchos, TableDragWrapper } =
    useColumnasRedimensionables<Compra>(columns, "compras-list-cols-widths-v1", { data });

  const ocsContent = (
    <>
      {/* Selector de vista por estado */}
      <Card styles={{ body: { padding: 12 } }} style={{ marginBottom: 12 }}>
        <Segmented
          block
          value={estado || "__all"}
          onChange={(v) => { setEstado(v === "__all" ? "" : (v as string)); setPage(1); }}
          options={[
            { value: "__all", label: "Todos" },
            { value: "Pendiente", label: "Pendiente" },
            { value: "Aprobado", label: "Aprobado" },
            { value: "En Proceso", label: "En Proceso" },
            { value: "Recibido", label: "Recibido" },
            { value: "Cancelado", label: "Cancelado" },
          ]}
        />
      </Card>

      {/* Filtros */}
      <Card styles={{ body: { padding: 16 } }} style={{ marginBottom: 16 }}>
        <Row gutter={[12, 12]}>
          <Col xs={24} sm={16} md={10}>
            <Input
              placeholder="Buscar por OC, OT, proveedor, factura, guía, nombre…"
              prefix={<SearchOutlined />}
              allowClear
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </Col>
          <Col xs={12} sm={6} md={4}>
            <Button icon={<ReloadOutlined />} onClick={fetchData} block>
              Actualizar
            </Button>
          </Col>
          <Col xs={24} md={12}>
            <RangoFechasFiltro label="Fecha solicitud" value={rangoSolicitud} onChange={setRangoSolicitud} />
          </Col>
          <Col xs={24} md={12}>
            <RangoFechasFiltro label="Fecha entrega esperada" value={rangoEntrega} onChange={setRangoEntrega} />
          </Col>
          <Col xs={24}>
            <Space size={10} wrap align="center">
              <span style={{ fontSize: 12, color: brand.textSecondary, fontWeight: 500 }}>
                Documentación:
              </span>
              <Segmented
                value={filtroDocs}
                onChange={(v) => setFiltroDocs(v as "todos" | "completos" | "incompletos")}
                options={[
                  { value: "todos", label: "Todos" },
                  { value: "completos", label: "Con guía + factura" },
                  { value: "incompletos", label: "Falta guía o factura" },
                ]}
              />
              <span style={{
                display: "inline-flex", alignItems: "center", gap: 6,
                fontSize: 11, color: brand.textSecondary,
              }}>
                <span style={{
                  display: "inline-block", width: 12, height: 12, borderRadius: 3,
                  background: "#E8F5E9", border: "1px solid #A5D6A7",
                }} />
                Filas en verde tienen guía + factura cargadas
              </span>
            </Space>
          </Col>
        </Row>
      </Card>

      <TableDragWrapper>
              <Table
          rowKey="id"
          columns={visibleColumns(columnsResizable, ocultas)}
          components={tableComponents}
          dataSource={filasMostradas}
          loading={loading}
          rowClassName={(r) => (r.nro_guia && r.nro_factura) ? "compra-row-completa" : ""}
          pagination={paginacionEstandar({
            current: page,
            pageSize,
            total: data.length,
            onChange: (p, s) => { setPage(p); setPageSize(s); },
            label: "órdenes de compra",
          })}
          scroll={{ x: 1500 }}
          sticky={{ offsetHeader: 56, offsetScroll: 0 }}
          size="small"
          onChange={(_p, _f, _s, extra) => setVistaActual(extra.currentDataSource)}
        />
      </TableDragWrapper>
      <style jsx>{`
        :global(.compra-row-completa > td) {
          background: #E8F5E9 !important;
        }
        :global(.compra-row-completa:hover > td) {
          background: #D8EBDA !important;
        }
      `}</style>
    </>
  );

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, flexWrap: "wrap", gap: 8 }}>
        <Title level={3} style={{ margin: 0 }}>
          Compras
        </Title>
        <Space wrap>
          <ColumnasToggleButton<Compra>
            columns={columns}
            ocultas={ocultas}
            setOcultas={setOcultas}
            obligatorias={["__num", "numero_po", "acciones"]}
          />
          <Button onClick={resetAnchos}>Restablecer anchos</Button>
          <ExportarExcelButton<Compra>
            endpoint="/api/compras"
            // El endpoint no pagina (devuelve todo de una): con limit alto el
            // loop de descarga corta en la primera respuesta.
            limit={50000}
            filename="Compras"
            // Respeta TODOS los filtros activos: búsqueda + estado (ya vienen
            // aplicados server-side en `data`), rangos de fecha y filtros de
            // columna (capturados en vistaActual por el Table.onChange).
            currentRows={vistaActual ?? filasMostradas}
            tablaLayout={{ ocultas }}
            columns={columnasParaExcel(columnsResizable, [
              // No es columna de la tabla, pero el export anterior la incluía.
              { key: "total_con_igv", label: "Total (con IGV)", value: (r: Compra) => Number(r.total), defaultSelected: false, z: "#,##0.00" },
            ])}
          />
          <Button
            icon={<UnorderedListOutlined />}
            onClick={() => router.push("/requerimientos")}
          >
            Ir a Requerimientos
          </Button>
        </Space>
      </div>

      <Tabs
        defaultActiveKey="ocs"
        items={[
          {
            key: "ocs",
            label: (
              <span>
                <ShoppingCartOutlined /> Órdenes de Compra
                <Badge count={data.length} style={{ background: brand.navy, marginLeft: 8 }} showZero />
              </span>
            ),
            children: ocsContent,
          },
          // Ingreso de POs y OCs Abiertas son operación de logística (recibir
          // mercadería, consumir almacén abierto): los demás roles ven solo
          // el listado de OCs.
          ...(esLogistica ? [
            {
              key: "ingreso",
              label: (
                <span>
                  <InboxOutlined /> Ingreso de POs
                </span>
              ),
              // Componente importado desde /movimientos — el tab fue movido
              // acá para que el equipo de logística reciba las OCs sin cambiar
              // de módulo. onRefresh recarga la lista de OCs después de un ingreso.
              children: <TabIngresoPO onRefresh={fetchData} />,
            },
            {
              key: "oc-abiertas",
              label: (
                <span>
                  <DatabaseOutlined /> OCs Abiertas
                </span>
              ),
              // Componente importado desde /compras/oc-abiertas/page.tsx
              // (export con nombre OCAbiertasTab). Embebido como tab acá para
              // que el almacén abierto se gestione desde el mismo módulo.
              children: <OCAbiertasTab />,
            },
          ] : []),
        ]}
      />

      <CompraDetalleModal
        compraId={modalId}
        open={!!modalId}
        onClose={() => setModalId(null)}
        onUpdated={fetchData}
      />
    </div>
  );
}
