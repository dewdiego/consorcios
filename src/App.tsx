import { useState } from 'react';
import { AppProvider, useApp } from '@/context/AppContext';
import { Login, SinPermiso, NuevaContrasena } from '@/pages/Login';
import { Spinner } from '@/components/ui';
import { Layout, type PageKey } from '@/components/Layout';
import { InstalarApp } from '@/components/InstalarApp';
import { Tablero } from '@/pages/Tablero';
import { Configuracion } from '@/pages/Configuracion';
import { Consorcios } from '@/pages/Consorcios';
import { MisFacturas } from '@/pages/MisFacturas';
import { Notificaciones } from '@/pages/Notificaciones';
import { PortalVecinos } from '@/pages/PortalVecinos';
import { TrabajosUnidades } from '@/pages/TrabajosUnidades';
import { EnviosMail } from '@/pages/EnviosMail';
import { Usuarios } from '@/pages/Usuarios';
import { ExportDatos } from '@/pages/ExportDatos';
import { AccionesMasivas } from '@/pages/AccionesMasivas';
import { Proveedores } from '@/pages/Proveedores';
import { Reportes } from '@/pages/Reportes';
import { Noticias } from '@/pages/Noticias';
import { Consultas } from '@/pages/Consultas';
import { Reclamos } from '@/pages/Reclamos';
import { Compras } from '@/pages/Compras';
import { Unidades } from '@/pages/Unidades';
import { Mantenimientos } from '@/pages/Mantenimientos';
import { Liquidaciones } from '@/pages/Liquidaciones';
import { GastosPendientes } from '@/pages/GastosPendientes';
import { Provisiones } from '@/pages/Provisiones';
import { OrdenesPago } from '@/pages/OrdenesPago';
import { Cheques } from '@/pages/Cheques';
import { PlanesPago } from '@/pages/PlanesPago';
import { CuentasCorrientes } from '@/pages/CuentasCorrientes';
import { Sueldos } from '@/pages/Sueldos';
import { Contabilidad } from '@/pages/Contabilidad';
import { Calendario } from '@/pages/Calendario';
import { Archivos } from '@/pages/Archivos';
import { Telefonos } from '@/pages/Telefonos';
import { Encuestas } from '@/pages/Encuestas';
import { Cobranzas } from '@/pages/Cobranzas';
import { FacturasProveedores } from '@/pages/FacturasProveedores';
import { Solicitudes } from '@/pages/Solicitudes';
import { ConciliarExtracto } from '@/pages/ConciliarExtracto';
import { Ajustes } from '@/pages/Ajustes';
import { Juicios } from '@/pages/Juicios';
import { Infracciones } from '@/pages/Infracciones';
import { Amenities } from '@/pages/Amenities';
import { Reuniones } from '@/pages/Reuniones';
import { Invitados } from '@/pages/Invitados';
import { Ayuda } from '@/pages/Ayuda';
import { permisosDe } from '@/lib/permisos';

function Pages({ page, onNavigate }: { page: PageKey; onNavigate: (p: PageKey) => void }) {
  switch (page) {
    case 'tablero': return <Tablero />;
    case 'ayuda': return <Ayuda onNavigate={onNavigate} />;
    case 'config': return <Configuracion />;
    case 'consorcios': return <Consorcios onNavigate={onNavigate} />;
    case 'mis_facturas': return <MisFacturas />;
    case 'notificaciones': return <Notificaciones />;
    case 'envios_mail': return <EnviosMail />;
    case 'portal': return <PortalVecinos />;
    case 'trabajos': return <TrabajosUnidades />;
    case 'usuarios': return <Usuarios />;
    case 'export_datos': return <ExportDatos />;
    case 'acciones_masivas': return <AccionesMasivas />;
    case 'prov_listado': return <Proveedores tab="listado" />;
    case 'prov_movimientos': return <Proveedores tab="movimientos" />;
    case 'prov_documentos': return <Proveedores tab="documentos" />;
    case 'reportes': return <Reportes />;
    case 'noticias': return <Noticias />;
    case 'consultas': return <Consultas />;
    case 'reclamos': return <Reclamos />;
    case 'compras': return <Compras />;
    case 'unidades': return <Unidades />;
    case 'mantenimientos': return <Mantenimientos />;
    case 'exp_liquidaciones': return <Liquidaciones />;
    case 'exp_gastos': return <GastosPendientes />;
    case 'exp_provisiones': return <Provisiones />;
    case 'exp_ordenes_pago': return <OrdenesPago />;
    case 'exp_cheques': return <Cheques />;
    case 'exp_planes': return <PlanesPago />;
    case 'exp_ctacte': return <CuentasCorrientes />;
    case 'sueldos': return <Sueldos />;
    case 'contabilidad': return <Contabilidad />;
    case 'calendario': return <Calendario />;
    case 'archivos': return <Archivos />;
    case 'telefonos': return <Telefonos />;
    case 'encuestas': return <Encuestas />;
    case 'exp_cobranzas': return <Cobranzas />;
    case 'prov_facturas': return <FacturasProveedores />;
    case 'solicitudes': return <Solicitudes />;
    case 'conciliar': return <ConciliarExtracto />;
    case 'exp_ajustes': return <Ajustes />;
    case 'juicios': return <Juicios />;
    case 'infracciones': return <Infracciones />;
    case 'amenities': return <Amenities />;
    case 'reuniones': return <Reuniones />;
    case 'invitados': return <Invitados />;
  }
}

function Shell() {
  const [page, setPage] = useState<PageKey>('tablero');
  const { estadoAuth, email, elegirContrasena, rol } = useApp();
  // Si el perfil no tiene esa pantalla (por ejemplo, el contador con el tablero), va a la suya
  const perm = permisosDe(rol);
  const pagina = perm.ve(page) ? page : perm.inicio;
  if (estadoAuth === 'cargando') return <div className="min-h-screen flex items-center justify-center"><Spinner /></div>;
  if (estadoAuth === 'anonimo') return <Login />;
  if (elegirContrasena) return <NuevaContrasena />;
  if (estadoAuth === 'sin_permiso') return <SinPermiso email={email} />;
  return (
    <Layout page={pagina} onNavigate={setPage}>
      <Pages page={pagina} onNavigate={setPage} />
    </Layout>
  );
}

export default function App() {
  return <AppProvider><Shell /><InstalarApp /></AppProvider>;
}
