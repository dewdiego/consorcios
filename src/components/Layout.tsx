import { type ReactNode, useEffect, useState } from 'react';
import {
  Archive, BarChart3, Bell, Building2, CalendarDays, ChevronDown, ChevronRight, ClipboardList,
  FileBarChart, LayoutDashboard, LogOut, Megaphone, Menu, Home, Phone, Receipt, Settings, ShoppingCart,
  Truck, Users, Vote, CircleHelp, WalletCards, Wrench, Zap, Hammer, CalendarCheck, Gavel, ShieldAlert, UserCheck, Video
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { supabase } from '@/lib/supabase';
import { permisosDe, etiquetaRol } from '@/lib/permisos';
import { BotonVerComo, FranjaVerComo } from '@/components/VerComo';
import { LogoMarca, LogoNombre } from '@/components/Logo';
import { alCambiarVista, puedeElegirVista, vistaGuardada, VERSION } from '@/lib/config';

export type PageKey =
  | 'config' | 'consorcios' | 'mis_facturas' | 'notificaciones' | 'envios_mail' | 'portal' | 'usuarios' | 'export_datos'
  | 'tablero' | 'ayuda'
  | 'acciones_masivas'
  | 'prov_listado' | 'prov_movimientos' | 'prov_documentos' | 'prov_facturas'
  | 'reportes'
  | 'noticias'
  | 'consultas'
  | 'reclamos'
  | 'compras'
  | 'unidades'
  | 'mantenimientos' | 'trabajos'
  | 'solicitudes' | 'conciliar' | 'exp_cobranzas' | 'exp_ajustes' | 'juicios' | 'infracciones' | 'amenities' | 'reuniones' | 'invitados'
  | 'exp_liquidaciones' | 'exp_gastos' | 'exp_provisiones' | 'exp_ordenes_pago' | 'exp_cheques' | 'exp_planes' | 'exp_ctacte'
  | 'sueldos'
  | 'contabilidad'
  | 'calendario'
  | 'archivos'
  | 'telefonos'
  | 'encuestas';

type NavChild = { key: PageKey; label: string };
type NavEntry = { label: string; icon: ReactNode; key?: PageKey; children?: NavChild[]; porConsorcio?: boolean };

const NAV: NavEntry[] = [
  { label: 'Mi Administración', icon: <Settings size={17} />, children: [
    { key: 'config', label: 'Configuración' },
    { key: 'consorcios', label: 'Consorcios' },
    { key: 'mis_facturas', label: 'Mis facturas' },
    { key: 'notificaciones', label: 'Notificaciones' },
    { key: 'envios_mail', label: 'Envíos de mail' },
    { key: 'portal', label: 'Portal de vecinos' },
    { key: 'solicitudes', label: 'Pedidos de acceso' },
    { key: 'usuarios', label: 'Usuarios' },
    { key: 'export_datos', label: 'Export datos' },
  ] },
  { label: 'Tablero de control', icon: <LayoutDashboard size={17} />, key: 'tablero' },
  { label: 'Acciones Masivas', icon: <Zap size={17} />, key: 'acciones_masivas' },
  { label: 'Proveedores', icon: <Truck size={17} />, children: [
    { key: 'prov_listado', label: 'Listado' },
    { key: 'prov_movimientos', label: 'Movimientos Históricos' },
    { key: 'prov_documentos', label: 'Documentos' },
    { key: 'prov_facturas', label: 'Facturas recibidas' },
  ] },
  { label: 'Reportes', icon: <FileBarChart size={17} />, key: 'reportes' },
  { label: 'Noticias', icon: <Megaphone size={17} />, key: 'noticias' },
  { label: 'Consultas', icon: <ClipboardList size={17} />, key: 'consultas', porConsorcio: true },
  { label: 'Reclamos', icon: <Wrench size={17} />, key: 'reclamos', porConsorcio: true },
  { label: 'Compras', icon: <ShoppingCart size={17} />, key: 'compras', porConsorcio: true },
  { label: 'Unidades', icon: <Home size={17} />, key: 'unidades', porConsorcio: true },
  { label: 'Controles y vencimientos', icon: <Wrench size={17} />, key: 'mantenimientos', porConsorcio: true },
  { label: 'Trabajos', icon: <Hammer size={17} />, key: 'trabajos', porConsorcio: true },
  { label: 'Expensas', icon: <Receipt size={17} />, porConsorcio: true, children: [
    { key: 'exp_liquidaciones', label: 'Liquidaciones' },
    { key: 'exp_cobranzas', label: 'Cobranzas' },
    { key: 'exp_ajustes', label: 'Ajustes' },
    { key: 'exp_gastos', label: 'Gastos pendientes' },
    { key: 'exp_provisiones', label: 'Provisiones' },
    { key: 'exp_ordenes_pago', label: 'Pago a proveedores' },
    { key: 'exp_cheques', label: 'Gestión de cheques' },
    { key: 'exp_planes', label: 'Planes de pago' },
    { key: 'exp_ctacte', label: 'Cuentas corrientes' },
  ] },
  { label: 'Infracciones', icon: <ShieldAlert size={17} />, key: 'infracciones', porConsorcio: true },
  { label: 'Reservas', icon: <CalendarCheck size={17} />, key: 'amenities', porConsorcio: true },
  { label: 'Invitados', icon: <UserCheck size={17} />, key: 'invitados', porConsorcio: true },
  { label: 'Reuniones', icon: <Video size={17} />, key: 'reuniones', porConsorcio: true },
  { label: 'Juicios', icon: <Gavel size={17} />, key: 'juicios', porConsorcio: true },
  { label: 'Sueldos', icon: <WalletCards size={17} />, key: 'sueldos', porConsorcio: true },
  { label: 'Contabilidad', icon: <BarChart3 size={17} />, key: 'contabilidad', porConsorcio: true },
  { label: 'Conciliar extracto', icon: <BarChart3 size={17} />, key: 'conciliar', porConsorcio: true },
  { label: 'Calendario', icon: <CalendarDays size={17} />, key: 'calendario' },
  { label: 'Archivos', icon: <Archive size={17} />, key: 'archivos' },
  { label: 'Teléfonos', icon: <Phone size={17} />, key: 'telefonos' },
  { label: 'Encuestas', icon: <Vote size={17} />, key: 'encuestas', porConsorcio: true },
];

/*
  Vista agrupada (la de por defecto): misma app, menú agrupado por tarea y estética propia (barra lateral clara, cabecera blanca).
  La vista "Clásica" (NAV, arriba) replica el orden de Octavo y sólo la eligen los habilitados desde Configuración → Apariencia.
*/
const NAV_AMEL: NavEntry[] = [
  { label: 'Inicio', icon: <LayoutDashboard size={17} />, children: [
    { key: 'tablero', label: 'Tablero' },
    { key: 'calendario', label: 'Agenda' },
  ] },
  { label: 'Edificios', icon: <Building2 size={17} />, children: [
    { key: 'consorcios', label: 'Consorcios' },
    { key: 'unidades', label: 'Unidades y propietarios' },
    { key: 'archivos', label: 'Archivos' },
    { key: 'telefonos', label: 'Teléfonos útiles' },
  ] },
  { label: 'Expensas', icon: <Receipt size={17} />, porConsorcio: true, children: [
    { key: 'exp_liquidaciones', label: 'Liquidaciones' },
    { key: 'exp_gastos', label: 'Gastos pendientes' },
    { key: 'exp_provisiones', label: 'Provisiones' },
    { key: 'exp_cobranzas', label: 'Cobranzas' },
    { key: 'exp_ctacte', label: 'Cuentas corrientes' },
    { key: 'exp_ajustes', label: 'Ajustes por unidad' },
    { key: 'exp_planes', label: 'Planes de pago' },
    { key: 'acciones_masivas', label: 'Acciones masivas' },
  ] },
  { label: 'Proveedores y pagos', icon: <Truck size={17} />, children: [
    { key: 'prov_listado', label: 'Proveedores' },
    { key: 'exp_ordenes_pago', label: 'Órdenes de pago' },
    { key: 'exp_cheques', label: 'Cheques' },
    { key: 'compras', label: 'Compras y cotizaciones' },
    { key: 'prov_movimientos', label: 'Movimientos históricos' },
    { key: 'prov_documentos', label: 'Documentación' },
    { key: 'prov_facturas', label: 'Facturas recibidas' },
  ] },
  { label: 'Mantenimiento', icon: <Wrench size={17} />, porConsorcio: true, children: [
    { key: 'reclamos', label: 'Reclamos' },
    { key: 'mantenimientos', label: 'Controles y vencimientos' },
    { key: 'trabajos', label: 'Trabajos' },
  ] },
  { label: 'Convivencia', icon: <CalendarCheck size={17} />, porConsorcio: true, children: [
    { key: 'amenities', label: 'Amenities y reservas' },
    { key: 'infracciones', label: 'Infracciones y multas' },
    { key: 'invitados', label: 'Invitados y accesos' },
    { key: 'reuniones', label: 'Reuniones' },
    { key: 'juicios', label: 'Juicios' },
  ] },
  { label: 'Comunicación', icon: <Megaphone size={17} />, children: [
    { key: 'noticias', label: 'Comunicados' },
    { key: 'consultas', label: 'Consultas' },
    { key: 'encuestas', label: 'Encuestas' },
    { key: 'portal', label: 'Portal de vecinos' },
    { key: 'solicitudes', label: 'Pedidos de acceso' },
    { key: 'envios_mail', label: 'Envíos de mail' },
  ] },
  { label: 'Contabilidad y sueldos', icon: <BarChart3 size={17} />, children: [
    { key: 'contabilidad', label: 'Contabilidad' },
    { key: 'conciliar', label: 'Conciliar con extracto' },
    { key: 'sueldos', label: 'Sueldos' },
    { key: 'reportes', label: 'Reportes' },
  ] },
  { label: 'Administración', icon: <Settings size={17} />, children: [
    { key: 'config', label: 'Mi administración' },
    { key: 'usuarios', label: 'Usuarios' },
    { key: 'notificaciones', label: 'Notificaciones' },
    { key: 'mis_facturas', label: 'Mis facturas' },
    { key: 'export_datos', label: 'Exportar datos' },
  ] },
];

export const PAGE_TITLES: Record<PageKey, string> = {
  config: 'Configuración', consorcios: 'Consorcios', mis_facturas: 'Mis Facturas',
  notificaciones: 'Notificaciones', envios_mail: 'Envíos de mail', portal: 'Portal de vecinos', usuarios: 'Usuarios', export_datos: 'Export de datos',
  tablero: 'Tablero de control', ayuda: 'Ayuda', acciones_masivas: 'Acciones masivas',
  prov_listado: 'Proveedores', prov_movimientos: 'Movimientos históricos', prov_documentos: 'Certificación de proveedores', prov_facturas: 'Facturas recibidas',
  reportes: 'Reportes', noticias: 'Noticias', consultas: 'Consultas', reclamos: 'Reclamos', compras: 'Compras',
  unidades: 'Unidades', mantenimientos: 'Controles y vencimientos', trabajos: 'Trabajos',
  solicitudes: 'Pedidos de acceso', conciliar: 'Conciliación con extracto', exp_cobranzas: 'Cobranzas', exp_ajustes: 'Ajustes por unidad', juicios: 'Juicios', infracciones: 'Infracciones', amenities: 'Amenities y reservas', reuniones: 'Reuniones', invitados: 'Invitados y accesos',
  exp_liquidaciones: 'Expensas · Liquidaciones', exp_gastos: 'Gastos pendientes', exp_provisiones: 'Provisiones',
  exp_ordenes_pago: 'Pago a proveedores', exp_cheques: 'Gestión de cheques', exp_planes: 'Planes de pago',
  exp_ctacte: 'Cuentas corrientes', sueldos: 'Sueldos', contabilidad: 'Contabilidad',
  calendario: 'Calendario', archivos: 'Archivos', telefonos: 'Teléfonos', encuestas: 'Encuestas',
};

/** Páginas que trabajan sobre el consorcio seleccionado. */
export const PAGES_POR_CONSORCIO = new Set<PageKey>(
  NAV.flatMap((e) => (e.porConsorcio ? (e.children ? e.children.map((c) => c.key) : e.key ? [e.key] : []) : [])),
);

export function Layout({ page, onNavigate, children }: { page: PageKey; onNavigate: (p: PageKey) => void; children: ReactNode }) {
  const { consorcios, consorcio, setConsorcioId, usuario, email: emailReal, rol, cerrarSesion, superadmin, viendoComo, administraciones, administracionId, verTodo, cambiarAdministracion } = useApp();
  const email = viendoComo?.email || emailReal;   // en "ver como", las preferencias de vista son las de esa persona
  const perm = permisosDe(rol);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [expanded, setExpanded] = useState<string[]>(() => NAV.filter((e) => e.children?.some((c) => c.key === page)).map((e) => e.label));

  const toggle = (label: string) =>
    setExpanded((prev) => (prev.includes(label) ? prev.filter((l) => l !== label) : [...prev, label]));

  const go = (p: PageKey) => { onNavigate(p); setSidebarOpen(false); };
  // Notificaciones sin leer (lo que hacen los vecinos desde el portal): se revisa al cambiar de pantalla y cada minuto
  const [sinLeer, setSinLeer] = useState(0);
  useEffect(() => {
    let vivo = true;
    if (perm.contador) return; // el contador no recibe los avisos de los vecinos
    const contar = async () => { const { count } = await supabase.from('notificaciones').select('id', { count: 'exact', head: true }).eq('leida', false); if (vivo) setSinLeer(count || 0); };
    contar(); const t = setInterval(contar, 60000);
    return () => { vivo = false; clearInterval(t); };
  }, [page, administracionId, perm.contador]);
  // Por defecto la vista agrupada; la clásica sólo si el usuario está habilitado y la eligió en Configuración
  const [, redibujar] = useState(0);
  useEffect(() => alCambiarVista(() => redibujar((n) => n + 1)), []);
  const amel = !(puedeElegirVista(email, superadmin) && vistaGuardada() === 'clasica');
  const hb = 'hover:bg-white/15';
  const pill = 'bg-white/15 hover:bg-white/25 text-white';
  // Cada perfil ve sólo las pantallas que le corresponden (los grupos que quedan vacíos no se muestran)
  const nav = (amel ? NAV_AMEL : NAV).map((e) => (e.children ? { ...e, children: e.children.filter((c) => perm.ve(c.key)) } : e)).filter((e) => (e.children ? e.children.length > 0 : !e.key || perm.ve(e.key)));
  // Grupo abierto automáticamente según la página activa
  const grupoActivo = nav.find((e) => e.children?.some((c) => c.key === page))?.label;

  const esPorConsorcio = PAGES_POR_CONSORCIO.has(page);

  return (
    <div className="min-h-screen bg-slate-50 flex max-w-[100vw] overflow-x-hidden">
      {/* Sidebar */}
      {sidebarOpen && <div className="fixed inset-0 bg-slate-900/50 z-30 lg:hidden" onClick={() => setSidebarOpen(false)} />}
      <aside className={`fixed lg:sticky top-0 h-screen w-64 flex flex-col z-40 transition-transform overflow-y-auto ${amel ? 'bg-[#eef3fb] text-slate-700 border-r border-[#d6e2f5]' : 'bg-[#12284f] text-slate-200'} ${sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}>
        <div className={`px-5 py-4 flex items-center gap-2 ${amel ? 'bg-gradient-to-br from-[#12284f] to-[#1b4a9e]' : 'border-b border-white/10'}`}>
          <LogoMarca size={34} claro />
          <LogoNombre claro />
        </div>
        <nav className={`flex-1 py-3 ${amel ? 'px-3 space-y-0.5' : ''}`}>
          {nav.map((entry) => {
            const isGroup = !!entry.children;
            const active = entry.key === page || entry.children?.some((c) => c.key === page);
            if (!isGroup) {
              return (
                <button key={entry.label} onClick={() => go(entry.key!)}
                  className={amel
                    ? `w-full flex items-center gap-3 px-3 py-2 text-[13px] rounded-lg transition-colors ${active ? 'bg-teal-600 text-white font-semibold shadow-sm' : 'text-slate-700 hover:bg-white'}`
                    : `w-full flex items-center gap-3 px-5 py-2 text-[13px] transition-colors ${active ? 'bg-teal-500/15 text-white border-l-2 border-teal-400' : 'text-slate-300 hover:bg-white/5 border-l-2 border-transparent'}`}>
                  {entry.icon}<span>{entry.label}</span>
                </button>
              );
            }
            const open = expanded.includes(entry.label) || (amel && grupoActivo === entry.label);
            return (
              <div key={entry.label}>
                <button onClick={() => toggle(entry.label)}
                  className={amel
                    ? `w-full flex items-center gap-3 px-3 py-2 text-[13px] rounded-lg transition-colors ${active ? 'text-teal-800 font-semibold [&>svg:first-child]:text-teal-600' : 'text-slate-700 hover:bg-white [&>svg:first-child]:text-teal-500'}`
                    : `w-full flex items-center gap-3 px-5 py-2 text-[13px] transition-colors ${active ? 'text-white' : 'text-slate-300 hover:bg-white/5'}`}>
                  {entry.icon}<span className="flex-1 text-left">{entry.label}</span>
                  {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </button>
                {open && entry.children!.map((c) => (
                  <button key={c.key} onClick={() => go(c.key)}
                    className={amel
                      ? `w-full flex items-center gap-2 pl-10 pr-3 py-1.5 text-[13px] rounded-lg transition-colors ${c.key === page ? 'bg-teal-600 text-white font-semibold shadow-sm' : 'text-slate-600 hover:bg-white hover:text-slate-900'}`
                      : `w-full flex items-center gap-2 pl-12 pr-4 py-1.5 text-[13px] transition-colors ${c.key === page ? 'text-teal-300 font-medium' : 'text-slate-400 hover:text-slate-200'}`}>
                    {c.label}
                  </button>
                ))}
              </div>
            );
          })}
        </nav>
        <div className={amel ? 'px-3' : ''}>
          <button onClick={() => go('ayuda')}
            className={amel
              ? `w-full flex items-center gap-3 px-3 py-2 text-[13px] rounded-lg transition-colors ${page === 'ayuda' ? 'bg-teal-600 text-white font-semibold shadow-sm' : 'text-slate-700 hover:bg-white [&>svg]:text-teal-500'}`
              : `w-full flex items-center gap-3 px-5 py-2 text-[13px] transition-colors ${page === 'ayuda' ? 'bg-teal-500/15 text-white border-l-2 border-teal-400' : 'text-slate-300 hover:bg-white/5 border-l-2 border-transparent'}`}>
            <CircleHelp size={17} /><span>Ayuda</span>
          </button>
        </div>
        <p className={`px-5 py-2 text-[10px] ${amel ? 'text-slate-400' : 'text-slate-500'}`}>Versión {VERSION}</p>
      </aside>

      {/* Main */}
      <div className="flex-1 min-w-0 flex flex-col">
        <FranjaVerComo />
        {/* Topbar */}
        <header className={`${viendoComo ? '' : 'sticky top-0 z-20'} shadow text-white ${amel ? 'bg-gradient-to-r from-[#173a7a] to-[#1f6fd0] border-b-2 border-[#2bb8b4]' : 'bg-gradient-to-r from-[#1b4a9e] via-[#1f6fd0] to-[#2bb8b4]'}`}>
          <div className="flex items-center gap-1.5 sm:gap-3 px-3 sm:px-4 py-2.5 overflow-hidden">
            <button className={`lg:hidden p-1.5 rounded shrink-0 ${hb}`} onClick={() => setSidebarOpen(true)}><Menu size={20} /></button>
            {/* Selector de consorcio activo (se achica en el celular) */}
            <div className="flex items-center gap-2 min-w-0 flex-1 sm:flex-none">
              <Building2 size={16} className="opacity-80 shrink-0 hidden sm:block" />
              <select
                value={consorcio?.id || ''}
                onChange={(e) => setConsorcioId(e.target.value || null)}
                className={`text-sm rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 w-full sm:w-auto sm:max-w-[260px] min-w-0 truncate bg-white/15 text-white border border-white/25 focus:ring-white/40 [&>option]:text-slate-800 ${amel ? 'font-medium' : ''}`}>
                <option value="">— Elegir consorcio —</option>
                {consorcios.map((c) => <option key={c.id} value={c.id}>{c.nombre}{c.activo ? '' : ' (inactivo)'}</option>)}
              </select>
            </div>
            <div className="hidden sm:block flex-1" />
            {!perm.contador && <button onClick={() => go('notificaciones')} className={`relative p-2 rounded-full shrink-0 ${hb}`} title={sinLeer ? `${sinLeer} notificación(es) sin leer` : 'Notificaciones'}>
              <Bell size={18} />
              {sinLeer > 0 && <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold leading-[18px] text-center">{sinLeer > 99 ? '99+' : sinLeer}</span>}
            </button>}
            {superadmin && (
              <select value={verTodo ? '' : administracionId || ''} onChange={(e) => cambiarAdministracion(e.target.value || null)} title="Trabajar como administración"
                className={`text-xs rounded-full border-0 px-2.5 py-1.5 max-w-[90px] sm:max-w-[180px] shrink min-w-0 truncate focus:outline-none [&>option]:text-slate-800 ${pill}`}>
                <option value="">★ Todas las administraciones</option>
                {administraciones.map((a) => <option key={a.id} value={a.id}>{a.nombre}</option>)}
              </select>
            )}
            <BotonVerComo className={`p-2 rounded-full shrink-0 ${hb}`} />
            <button onClick={() => go('config')} className={`p-2 rounded-full shrink-0 hidden sm:block ${hb}`} title="Configuración">
              <Settings size={18} />
            </button>
            <button onClick={() => go('usuarios')} className={`hidden sm:flex items-center gap-2 pl-1 pr-2.5 py-1 rounded-full text-sm shrink-0 ${pill}`} title="Usuarios">
              <span className={`w-6 h-6 rounded-full flex items-center justify-center bg-white/25`}><Users size={13} /></span>
              <span className="hidden sm:inline max-w-[140px] truncate">{usuario}</span>
            </button>
            <button onClick={cerrarSesion} className={`p-2 rounded-full shrink-0 ${hb}`} title="Cerrar sesión"><LogOut size={18} /></button>
          </div>
        </header>

        {/* Breadcrumb */}
        <div className="px-6 pt-4 text-[12px] uppercase tracking-wide text-slate-400 flex items-center gap-1.5 flex-wrap">
          <span className={`font-medium ${amel ? 'text-teal-600' : 'text-teal-600'}`}>Inicio</span>
          {esPorConsorcio && consorcio && (<><span>/</span><span className="text-teal-600 font-medium">{consorcio.nombre}</span></>)}
          <span>/</span>
          <span className="text-slate-500 font-medium">{PAGE_TITLES[page]}</span>
        </div>

        <main className="flex-1 px-3 sm:px-6 py-4 min-w-0">
          {esPorConsorcio && !consorcio ? (
            <div className="flex flex-col items-center justify-center py-24 text-center">
              <Building2 size={40} className="text-slate-300 mb-3" />
              <p className="text-slate-600 font-medium">Elegí un consorcio para trabajar en este módulo</p>
              <p className="text-slate-400 text-sm mt-1">Usá el selector de la barra superior, o creá uno en Mi Administración → Consorcios.</p>
            </div>
          ) : <>
            {!perm.escribe(page) && <div className="mb-4 rounded-lg border border-sky-200 bg-sky-50 text-sky-900 text-sm px-4 py-2.5">
              <b>Perfil {etiquetaRol(rol)}:</b> en esta pantalla podés ver y descargar. Los cambios no se guardan; si hace falta modificar algo, pedíselo a la administración.
            </div>}
            {children}
          </>}
        </main>
      </div>
    </div>
  );
}
