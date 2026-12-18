import { ArrowRight, ChevronDown } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import type { PageKey } from '@/components/Layout';
import { PageHeader } from '@/components/ui';
import { ROLES, etiquetaRol, permisosDe } from '@/lib/permisos';

type Tema = { titulo: string; pagina?: PageKey; pasos: string[]; roles: string[] };

const TODOS = ['admin', 'operador', 'contador', 'consulta'];
const TRABAJAN = ['admin', 'operador'];

/** Guía de uso. Cada tema se muestra sólo a los perfiles que lo pueden hacer. Para agregar uno, sumar un renglón acá. */
const TEMAS: Tema[] = [
  { titulo: 'Para empezar: elegir el consorcio', roles: TODOS, pasos: [
    'Arriba, en la barra azul, elegí el consorcio con el que vas a trabajar. Casi todas las pantallas muestran los datos de ese consorcio.',
    'El menú de la izquierda está agrupado por tema. En el celular se abre con el botón de las tres rayitas.',
    'Al lado de muchos casilleros hay un signo de pregunta: pasá el mouse (o tocalo en el celular) y explica qué va ahí.',
  ] },
  { titulo: 'Qué puedo hacer con mi perfil', roles: ['contador'], pasos: [
    'Tu trabajo está en Sueldos: empleados, liquidación del mes, escala y parámetros.',
    'Podés mirar y descargar liquidaciones de expensas, gastos, cuentas corrientes, contabilidad, conciliación, reportes y proveedores. Ahí los cambios no se guardan.',
    'Pagar los sueldos y registrar el pago del F.931 y del sindicato lo hace la administración.',
  ] },
  { titulo: 'Qué puedo hacer con mi perfil', roles: ['consulta'], pasos: [
    'Podés entrar a todas las pantallas, mirar, imprimir y descargar.',
    'No podés cargar, modificar ni borrar. Si algo está mal, avisale a la administración.',
  ] },
  { titulo: 'Liquidar los sueldos del mes', pagina: 'sueldos', roles: ['admin', 'operador', 'contador'], pasos: [
    'Entrá a Sueldos con el consorcio elegido. La guía "paso a paso" de arriba te lleva en orden y marca lo que falta.',
    'Revisá los empleados (categoría, fecha de ingreso, antigüedad) y que la escala del convenio sea la vigente.',
    'Generá la liquidación del mes, revisá cada recibo y confirmala. En junio y diciembre calcula el aguinaldo.',
    'Con el lápiz de cada recibo cargás las novedades: horas extras, vacaciones, días trabajados si el mes fue incompleto, y conceptos con el nombre que necesites (plus, bono, embargo).',
    'Los conceptos que se repiten todos los meses se cargan una sola vez en la ficha del empleado.',
    'Si el aguinaldo se paga antes de cerrar el mes, usá "Recibo de aguinaldo": lo genera en un recibo aparte y el del mes sale sin SAC.',
    'Presentá el F.931 en ARCA con los importes que muestra la guía. Podés subir el PDF del F.931 para comparar los números.',
    'La administración registra el pago de los sueldos, del VEP y del sindicato, y quedan cargados como gastos del mes.',
    'Si un recibo pagado tenía un error, la administración puede anular el pago (flecha de deshacer), corregirlo y volver a pagarlo.',
    'Cuando alguien deja de trabajar, cargale la fecha de egreso, liquidá ese mes y en el lápiz usá "Armar liquidación final".',
  ] },
  { titulo: 'Cambiar porcentajes de aportes o la escala', pagina: 'sueldos', roles: ['admin', 'operador', 'contador'], pasos: [
    'En Sueldos están los parámetros (aportes, contribuciones, convenio) y la escala salarial.',
    'Los cambios valen sólo para tu administración y se usan desde la próxima liquidación que generes.',
    'Cuando sale una escala nueva aparece un aviso de normativa con los valores para comparar antes de aplicarlos.',
  ] },
  { titulo: 'Hacer la liquidación de expensas', pagina: 'exp_liquidaciones', roles: TRABAJAN, pasos: [
    'Cargá los gastos del mes en Expensas → Gastos pendientes (o usá "Copiar la última expensa" para traer los que se repiten).',
    'En Liquidaciones creá la del período, revisá el prorrateo y los vencimientos.',
    'Mirá la vista previa de impresión antes de cerrarla.',
    'Enviala a los vecinos desde la pestaña de envío por mail. También la ven en el portal.',
  ] },
  { titulo: 'Traer una liquidación hecha en otro sistema', pagina: 'exp_liquidaciones', roles: TRABAJAN, pasos: [
    'En Liquidaciones usá "Importar" y subí el PDF de la expensa original.',
    'Revisá lo que leyó (gastos, rubros, importes por unidad) antes de confirmar.',
    'Si quedó mal, borrá esa liquidación importada (se borra con sus gastos) y volvé a importarla.',
  ] },
  { titulo: 'Registrar cobranzas y ver quién debe', pagina: 'exp_cobranzas', roles: TRABAJAN, pasos: [
    'En Expensas → Cobranzas cargá los pagos de cada unidad.',
    'En Cuentas corrientes ves el saldo y los movimientos de cada unidad.',
    'Con Contabilidad → Conciliar con extracto subís el extracto del banco y el sistema propone qué movimiento es cada pago.',
  ] },
  { titulo: 'Informar un trabajo con fotos', pagina: 'trabajos', roles: TRABAJAN, pasos: [
    'En Mantenimiento → Trabajos creá el trabajo y elegí si es de una unidad o del edificio.',
    'Agregá las fotos en el mismo formulario. En el celular, "Sacar foto" abre la cámara.',
    'Al guardar podés avisar por mail: al propietario de la unidad, o a todos los vecinos si es del edificio.',
    'Lo que responda el vecino desde el portal te llega a Notificaciones (la campanita) y por mail.',
  ] },
  { titulo: 'Controles y vencimientos del edificio', pagina: 'mantenimientos', roles: TRABAJAN, pasos: [
    'En Mantenimiento → Controles y vencimientos cargá cada control (matafuegos, ascensores, seguros, etc.) con su vencimiento.',
    'El tipo se puede escribir libremente si no está en la lista.',
    'Los vecinos los ven en el portal como controles obligatorios del edificio.',
  ] },
  { titulo: 'Mandar un comunicado', pagina: 'noticias', roles: TRABAJAN, pasos: [
    'En Comunicación → Comunicados escribí el aviso y elegí a quién va.',
    'Sale por mail y queda publicado en el portal de vecinos.',
    'En Envíos de mail ves qué salió y qué falló.',
  ] },
  { titulo: 'Ver lo que ve un vecino', pagina: 'portal', roles: TRABAJAN, pasos: [
    'En Comunicación → Portal de vecinos, pestaña "Ver como vecino", elegí el mail del vecino.',
    'Muestra exactamente lo que él ve en su celular.',
  ] },
  { titulo: 'Crear un usuario y darle un perfil', pagina: 'usuarios', roles: ['admin'], pasos: [
    'En Administración → Usuarios tocá "Nuevo", poné nombre y mail y elegí el perfil. Debajo del perfil dice qué permite.',
    'A la persona le llega un mail para elegir su contraseña.',
    'Para sacarle el acceso, editá el usuario y desactivalo.',
  ] },
  { titulo: 'Mirar y descargar información', pagina: 'reportes', roles: ['contador', 'consulta'], pasos: [
    'En Reportes y en Contabilidad están los listados para imprimir o descargar.',
    'En Liquidaciones podés abrir cada expensa y su detalle de gastos.',
  ] },
  { titulo: 'Si algo no te deja guardar', roles: TODOS, pasos: [
    'Si aparece "Tu perfil no permite modificar esto", ese cambio le corresponde a otro perfil: pedíselo a la administración.',
    'Si una pantalla queda cargando, actualizá la página. Si sigue, avisá qué estabas haciendo y en qué consorcio.',
  ] },
];

export function Ayuda({ onNavigate }: { onNavigate: (p: PageKey) => void }) {
  const { rol } = useApp();
  const perm = permisosDe(rol);
  const temas = TEMAS.filter((t) => t.roles.includes(rol) && (!t.pagina || perm.ve(t.pagina)));
  return (
    <div className="max-w-3xl">
      <PageHeader title="Ayuda" subtitle="Cómo hacer lo más habitual con tu perfil" />
      <div className="mb-4 rounded-lg border border-teal-200 bg-teal-50 text-teal-900 text-sm px-4 py-3">
        <b>Tu perfil: {etiquetaRol(rol)}.</b> {ROLES.find((r) => r.value === rol)?.detalle}
      </div>
      <div className="space-y-2">
        {temas.map((t, i) => (
          <details key={t.titulo} open={i === 0} className="group rounded-lg border border-slate-200 bg-white">
            <summary className="flex items-center gap-2 cursor-pointer list-none px-4 py-3 text-sm font-medium text-slate-800 [&::-webkit-details-marker]:hidden">
              <span className="flex-1">{t.titulo}</span>
              <ChevronDown size={16} className="text-slate-400 transition-transform group-open:rotate-180" />
            </summary>
            <div className="px-4 pb-4">
              <ol className="list-decimal pl-5 space-y-1.5 text-sm text-slate-600">
                {t.pasos.map((p) => <li key={p}>{p}</li>)}
              </ol>
              {t.pagina && (
                <button onClick={() => onNavigate(t.pagina!)} className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-teal-700 hover:text-teal-900">
                  Ir a esa pantalla <ArrowRight size={14} />
                </button>
              )}
            </div>
          </details>
        ))}
      </div>
    </div>
  );
}
