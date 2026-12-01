"use client";

// Kárdex de un material: todos sus movimientos con el saldo después de cada
// uno, y el formulario de Salida / Entrada / Ajuste con el material ya elegido.
// Se abre desde Inventario (pestañas Stock y Movimientos).

import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, App, Button, Drawer, Space, Table, Tag, Tooltip, Typography } from "antd";
import { ArrowDownOutlined, ArrowUpOutlined, PlusOutlined, SwapOutlined, UpOutlined } from "@ant-design/icons";
import type { ColumnsType } from "antd/es/table";
import { brand } from "@/lib/theme";
import { useResponsive } from "@/lib/responsive";
import { useEscrituraApi } from "@/lib/use-escritura";
import { formatDateOnly } from "@/lib/dates";
import { TabSalida } from "./MovimientosTabs";

const { Text } = Typography;

// Material a mostrar: `id` del catálogo, o del no catalogado si `noCat`.
export type KardexRef = { id: number; noCat: boolean } | null;

type Tipo = "ENTRADA" | "SALIDA" | "AJUSTE";

interface FilaKardex {
  id: number;
  fecha: string;
  tipo: Tipo;
  cantidad: number;
  saldo: number;
  documento: string | null;
  detalle: string | null;
  usuario: string | null;
}

interface Cabecera {
  codigo: string;
  descripcion: string;
  np: string | null;
  unidad: string | null;
  ubicacion: string | null;
  stock: number;
}

const colorTipo: Record<Tipo, string> = { ENTRADA: "green", SALIDA: "red", AJUSTE: "blue" };

export function KardexDrawer({ material, onClose, onCambio }: {
  material: KardexRef;
  onClose: () => void;
  // Se registró un movimiento: refrescar las tablas de la pantalla.
  onCambio?: () => void;
}) {
  const { message } = App.useApp();
  const { isMobile } = useResponsive();
  const esLogistica = useEscrituraApi("/api/movimientos", "POST");
  const [cab, setCab] = useState<Cabecera | null>(null);
  const [movs, setMovs] = useState<Omit<FilaKardex, "saldo">[]>([]);
  const [loading, setLoading] = useState(false);
  const [formAbierto, setFormAbierto] = useState(false);
  const [formKey, setFormKey] = useState(0);

  const cargar = useCallback(async () => {
    if (!material) return;
    setLoading(true);
    try {
      if (material.noCat) {
        const [rLista, rMov] = await Promise.all([
          fetch("/api/no-catalogados"),
          fetch(`/api/no-catalogados/${material.id}/movimiento`),
        ]);
        const lista = (await rLista.json()).data ?? [];
        const m = lista.find((x: { id: number }) => x.id === material.id);
        setCab(m ? {
          codigo: m.codigo, descripcion: m.descripcion, np: null, unidad: m.unidad_medida,
          ubicacion: m.ubicacion_nombre ?? null, stock: Number(m.stock_actual ?? 0),
        } : null);
        const data = (await rMov.json()).data ?? [];
        setMovs(data.map((x: { id: number; fecha_movimiento: string; tipo_movimiento: Tipo; cantidad: string | number; documento_referencia: string | null; motivo: string | null; usuario: string | null }) => ({
          id: x.id, fecha: x.fecha_movimiento, tipo: x.tipo_movimiento, cantidad: Number(x.cantidad),
          documento: x.documento_referencia, detalle: x.motivo, usuario: x.usuario,
        })));
      } else {
        const [rMat, rMov] = await Promise.all([
          fetch(`/api/materiales/${material.id}`),
          fetch(`/api/movimientos?material_id=${material.id}`),
        ]);
        const m = (await rMat.json()).data;
        setCab(m ? {
          codigo: m.codigo, descripcion: m.descripcion, np: m.np ?? null, unidad: m.unidad_medida_codigo ?? null,
          ubicacion: m.ubicacion ?? null, stock: Number(m.stock_actual ?? 0),
        } : null);
        const data = (await rMov.json()).data ?? [];
        setMovs(data.map((x: { id: number; fecha_movimiento: string; tipo_movimiento: Tipo; cantidad: string | number; documento_referencia: string | null; observacion: string | null; persona_recibe: string | null; usuario: string | null }) => ({
          id: x.id, fecha: x.fecha_movimiento, tipo: x.tipo_movimiento, cantidad: Number(x.cantidad),
          documento: x.documento_referencia,
          detalle: [x.persona_recibe ? `Recibe: ${x.persona_recibe}` : null, x.observacion].filter(Boolean).join(" · ") || null,
          usuario: x.usuario,
        })));
      }
    } catch {
      message.error("No se pudo cargar el kárdex");
    } finally {
      setLoading(false);
    }
  }, [material, message]);

  useEffect(() => {
    setCab(null); setMovs([]); setFormAbierto(false);
    cargar();
  }, [cargar]);

  // Saldo en el orden en que se registraron (id): ENTRADA suma, SALIDA
  // resta, AJUSTE fija el valor. Se muestra del más nuevo al más viejo.
  const filas = useMemo<FilaKardex[]>(() => {
    let saldo = 0;
    const asc = [...movs].sort((a, b) => a.id - b.id).map((m) => {
      saldo = m.tipo === "AJUSTE" ? m.cantidad : m.tipo === "ENTRADA" ? saldo + m.cantidad : saldo - m.cantidad;
      return { ...m, saldo: Math.round(saldo * 100) / 100 };
    });
    return asc.reverse();
  }, [movs]);

  const saldoMovs = filas[0]?.saldo ?? 0;
  const descuadre = cab != null && Math.abs(saldoMovs - cab.stock) > 0.001;

  const columns: ColumnsType<FilaKardex> = [
    { key: "fecha", title: "Fecha", dataIndex: "fecha", width: 95, render: (v: string) => formatDateOnly(v) },
    {
      key: "tipo", title: "Tipo", dataIndex: "tipo", width: 100,
      render: (v: Tipo) => (
        <Tag color={colorTipo[v]} icon={v === "ENTRADA" ? <ArrowDownOutlined /> : v === "SALIDA" ? <ArrowUpOutlined /> : <SwapOutlined />}>{v}</Tag>
      ),
    },
    {
      key: "cantidad", title: "Cantidad", dataIndex: "cantidad", width: 90, align: "right",
      render: (v: number, r) => (
        <Text strong style={{ color: r.tipo === "SALIDA" ? brand.error : r.tipo === "AJUSTE" ? brand.cyan : brand.success }}>
          {r.tipo === "SALIDA" ? "-" : r.tipo === "AJUSTE" ? "= " : "+"}{v}
        </Text>
      ),
    },
    {
      key: "saldo", title: <Tooltip title="Stock después de este movimiento">Saldo</Tooltip>, dataIndex: "saldo", width: 80, align: "right",
      render: (v: number) => <Text strong>{v}</Text>,
    },
    { key: "documento", title: "Documento", dataIndex: "documento", width: 140, ellipsis: true, render: (v: string | null) => v ?? "—" },
    { key: "usuario", title: "Usuario", dataIndex: "usuario", width: 130, ellipsis: true },
    { key: "detalle", title: "Detalle", dataIndex: "detalle", ellipsis: true, render: (v: string | null) => v ?? "" },
  ];

  return (
    <Drawer
      open={material != null}
      onClose={onClose}
      placement={isMobile ? "bottom" : "right"}
      size={isMobile ? "large" : 900}
      destroyOnHidden
      title={cab ? (
        <Space orientation="vertical" size={0}>
          <span>Kárdex · <b>{cab.codigo}</b>{cab.np ? <Text type="secondary" style={{ fontSize: 12 }}> · NP {cab.np}</Text> : null}</span>
          <Text type="secondary" style={{ fontSize: 12, fontWeight: 400, whiteSpace: "normal" }}>{cab.descripcion}</Text>
        </Space>
      ) : "Kárdex"}
      extra={esLogistica && material && (
        <Button
          type={formAbierto ? "default" : "primary"}
          icon={formAbierto ? <UpOutlined /> : <PlusOutlined />}
          onClick={() => setFormAbierto((v) => !v)}
        >
          {formAbierto ? "Ocultar" : "Registrar movimiento"}
        </Button>
      )}
    >
      {cab && (
        <Space wrap size={16} style={{ marginBottom: 12 }}>
          <span>Stock actual: <b style={{ fontSize: 16, color: brand.navy }}>{cab.stock}</b> {cab.unidad ?? ""}</span>
          {cab.ubicacion && <span>Ubicación: <b>{cab.ubicacion}</b></span>}
          <span>Movimientos: <b>{filas.length}</b></span>
          {material?.noCat && <Tag>No catalogado</Tag>}
        </Space>
      )}
      {descuadre && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          title={`Los movimientos suman ${saldoMovs} pero el stock actual es ${cab?.stock}.`}
          description="Hay una diferencia que no está explicada por ningún movimiento. Si el físico es el stock actual, registra un AJUSTE con ese valor para que el kárdex cuadre."
        />
      )}
      {formAbierto && material && (
        <div style={{ marginBottom: 16 }}>
          <TabSalida
            key={formKey}
            compacto
            materialInicial={material.noCat ? undefined : material.id}
            noCatInicial={material.noCat ? material.id : undefined}
            onRefresh={() => {
              setFormKey((k) => k + 1);
              cargar();
              onCambio?.();
            }}
          />
        </div>
      )}
      <Table<FilaKardex>
        rowKey="id"
        size="small"
        loading={loading}
        columns={columns}
        dataSource={filas}
        pagination={filas.length > 50 ? { pageSize: 50, showSizeChanger: false } : false}
        scroll={{ x: 800 }}
        locale={{ emptyText: "Este material no tiene movimientos" }}
      />
    </Drawer>
  );
}
