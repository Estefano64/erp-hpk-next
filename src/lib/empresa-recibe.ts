// Empresa que recibe el componente en el despacho (OrdenTrabajo.empresa_recibe),
// según el cliente. Regla del equipo (2026-12-22):
//   Antapaccay, Southern y Quellaveco → HAGEMSA AQP (operador logístico)
//   Las Bambas                        → RAMSA
//   resto                             → el mismo cliente
// Es solo el valor por defecto: el campo sigue siendo texto libre editable.

export const EMPRESA_HAGEMSA = "HAGEMSA AQP";
export const EMPRESA_RAMSA = "RAMSA";

export interface ClienteParaDespacho {
  codigo?: string | null;
  razon_social?: string | null;
  nombre_comercial?: string | null;
}

/** Empresa que recibe por defecto para el cliente de la OT; null si no hay cliente. */
export function empresaRecibePorDefecto(cliente: ClienteParaDespacho | null | undefined): string | null {
  if (!cliente) return null;
  const nombre = `${cliente.razon_social ?? ""} ${cliente.nombre_comercial ?? ""}`;
  const t = nombre.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const codigo = (cliente.codigo ?? "").toUpperCase();
  if (/antapaccay/.test(t) || codigo === "ANTAP") return EMPRESA_HAGEMSA;
  if (/southern|souther\b/.test(t) || codigo === "SOUTH" || codigo.startsWith("SPCC")) return EMPRESA_HAGEMSA;
  if (/quellaveco/.test(t)) return EMPRESA_HAGEMSA;
  if (/bambas/.test(t) || codigo === "BAMBAS") return EMPRESA_RAMSA;
  const propio = (cliente.nombre_comercial || cliente.razon_social || "").trim();
  return propio || null;
}
