// Qué ve y qué puede modificar cada perfil en el panel. Es la mitad "pantalla" de los permisos: la otra mitad está en la base
// (migración perfiles_y_parametros), que es la que de verdad impide guardar. Acá sólo se decide qué mostrar para no confundir.
import type { PageKey } from '@/components/Layout';

export type Rol = 'admin' | 'operador' | 'contador' | 'consulta';

export const ROLES: { value: Rol; label: string; detalle: string }[] = [
  { value: 'admin', label: 'Administrador', detalle: 'Ve y hace todo, y además crea y da de baja usuarios.' },
  { value: 'operador', label: 'Operador', detalle: 'Ve y hace todo el trabajo diario. No gestiona usuarios.' },
  { value: 'contador', label: 'Contador', detalle: 'Carga y liquida los sueldos. Ve gastos, expensas, bancos y proveedores sin poder modificarlos. No ve la comunicación con los vecinos ni sus datos de contacto.' },
  { value: 'consulta', label: 'Solo consulta', detalle: 'Ve todo y puede descargar, pero no puede cargar, modificar ni borrar nada.' },
];
export const etiquetaRol = (rol: string) => ROLES.find((r) => r.value === rol)?.label || rol;

/** Pantallas del contador: en la primera lista trabaja, en la segunda sólo mira y descarga. */
const CONTADOR_ESCRIBE: PageKey[] = ['sueldos'];
const CONTADOR_VE: PageKey[] = ['ayuda', 'exp_liquidaciones', 'exp_gastos', 'exp_ctacte', 'contabilidad', 'conciliar', 'reportes', 'prov_listado', 'prov_movimientos', 'prov_documentos', 'prov_facturas'];

export function permisosDe(rol: string) {
  const contador = rol === 'contador', consulta = rol === 'consulta';
  return {
    contador, consulta,
    /** Pantalla a la que entra y a la que vuelve si pide una que no le corresponde. */
    inicio: (contador ? 'sueldos' : 'tablero') as PageKey,
    ve: (p: PageKey) => !contador || CONTADOR_ESCRIBE.includes(p) || CONTADOR_VE.includes(p),
    escribe: (p: PageKey) => p === 'ayuda' || (contador ? CONTADOR_ESCRIBE.includes(p) : !consulta),
    /** Mover plata (pagar sueldos, registrar el VEP) es de la administración, no del contador. */
    muevePlata: !contador && !consulta,
  };
}
