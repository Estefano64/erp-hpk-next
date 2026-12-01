// /movimientos se unió con /stock en /inventario (2026-12-01). Se mantiene
// la URL vieja redirigiendo para no romper marcadores ni links.
import { redirect } from "next/navigation";

export default function MovimientosRedirect() {
  redirect("/inventario?tab=movimientos");
}
