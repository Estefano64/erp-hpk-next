// /stock se unió con /movimientos en /inventario (2026-12-01). Se mantiene
// la URL vieja redirigiendo para no romper marcadores ni links.
import { redirect } from "next/navigation";

export default function StockRedirect() {
  redirect("/inventario?tab=stock");
}
