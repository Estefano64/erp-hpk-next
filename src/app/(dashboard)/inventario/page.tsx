"use client";

// Inventario: Stock + Movimientos + Salida/Manual en una sola pantalla
// (antes /stock y /movimientos sueltas, pedido 2026-12-01). Clic en el
// código de un material abre su kárdex. Pestaña por URL: ?tab=stock|movimientos|manual
import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Space, Tabs, Typography } from "antd";
import { DatabaseOutlined, ExportOutlined, FileDoneOutlined, ToolOutlined } from "@ant-design/icons";
import { brand } from "@/lib/theme";
import { useEscrituraApi } from "@/lib/use-escritura";
import StockTab from "@/components/modules/inventario/StockTab";
import { TabMovimientos, TabSalida } from "@/components/modules/inventario/MovimientosTabs";
import { KardexDrawer, type KardexRef } from "@/components/modules/inventario/KardexDrawer";

const { Title } = Typography;
const TABS = ["stock", "movimientos", "manual"] as const;

function Inventario() {
  const router = useRouter();
  const params = useSearchParams();
  const esLogistica = useEscrituraApi("/api/movimientos", "POST");
  const tabUrl = params.get("tab");
  const tab = TABS.includes(tabUrl as (typeof TABS)[number]) && (tabUrl !== "manual" || esLogistica) ? tabUrl! : "stock";
  const [kardex, setKardex] = useState<KardexRef>(null);
  // Cambia al registrar un movimiento: remonta las tablas para que recarguen.
  const [refreshKey, setRefreshKey] = useState(0);
  const refrescar = () => setRefreshKey((k) => k + 1);

  const items = [
    {
      key: "stock",
      label: <Space><DatabaseOutlined />Stock</Space>,
      children: (
        <StockTab
          key={`stock-${refreshKey}`}
          onVerKardex={(r) => setKardex(r.material_id < 0 ? { id: -r.material_id, noCat: true } : { id: r.material_id, noCat: false })}
        />
      ),
    },
    {
      key: "movimientos",
      label: <Space><FileDoneOutlined />Movimientos</Space>,
      children: <TabMovimientos key={`mov-${refreshKey}`} onVerKardex={(id) => setKardex({ id, noCat: false })} />,
    },
    ...(esLogistica ? [{
      key: "manual",
      label: <Space><ExportOutlined />Salida / Manual</Space>,
      children: <TabSalida key={`manual-${refreshKey}`} onRefresh={refrescar} />,
    }] : []),
  ];

  return (
    <div>
      <Title level={3} style={{ margin: "0 0 8px" }}>
        <ToolOutlined style={{ color: brand.cyan, marginRight: 8 }} />
        Inventario
      </Title>
      <Tabs
        items={items}
        activeKey={tab}
        onChange={(k) => router.replace(`/inventario?tab=${k}`, { scroll: false })}
      />
      <KardexDrawer material={kardex} onClose={() => setKardex(null)} onCambio={refrescar} />
    </div>
  );
}

export default function InventarioPage() {
  return (
    <Suspense fallback={null}>
      <Inventario />
    </Suspense>
  );
}
