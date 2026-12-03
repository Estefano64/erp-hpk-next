// Regla de acceso para el rol "técnico" (operario de taller).
//
// Un técnico restringido = tiene el rol "tecnico" y SOLO roles de taller
// (técnico/evaluador; ver ROLES_TALLER). Para ese
// usuario el ERP se reduce a su panel, sus tareas y los tickets; el resto de
// apartados ni se muestran en el menú ni se pueden abrir por URL.
//
// Esta lógica es compartida por:
//   - el middleware (bloqueo de rutas server-side), y
//   - el layout del dashboard (oculta items del menú + redirige).
// Mantenerla acá evita que las dos copias se desincronicen.

// Rutas de página que un técnico restringido puede visitar. Cualquier subruta
// (p. ej. /tickets/123) también se permite por prefijo.
// `/perfil` se incluye para que cualquier usuario logueado pueda cambiar su
// propia contraseña, sin importar el rol.
// `/ssoma` se incluye porque el Reporte de Seguridad lo puede crear CUALQUIER
// personal, incluidos los operarios de taller. (Las Salidas No Conformes ya
// no: la matriz de acceso-rutas.ts las limita a ssoma/responsable_ssoma y ese
// chequeo corre DESPUÉS de este whitelist, así que igual quedan bloqueadas.)
// `/mantenimiento/correctivos` ídem: cualquier personal reporta fallas de
// equipos (HPK-M-F-07).
export const RUTAS_TECNICO = [
  "/dashboard", "/mis-tareas", "/tickets", "/perfil", "/ssoma",
  "/mantenimiento/correctivos",
] as const;

// Roles "de taller": un técnico que solo tiene estos queda encerrado en su
// panel. Si además tiene un rol de oficina (planner, producción, logística...)
// se le aplican los permisos normales de sus roles (la matriz de
// acceso-rutas.ts sigue decidiendo qué puede abrir). Caso que lo motivó
// (2026-12-04): Luigui, técnico/evaluador y también planner/producción.
const ROLES_TALLER = new Set(["tecnico", "evaluador"]);

export function esTecnicoRestringido(roles: string[] | null | undefined): boolean {
  const r = roles ?? [];
  return r.includes("tecnico") && r.every((x) => ROLES_TALLER.has(x));
}

export function rutaPermitidaTecnico(pathname: string): boolean {
  return RUTAS_TECNICO.some((base) => pathname === base || pathname.startsWith(base + "/"));
}
