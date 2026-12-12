import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase, setEnVerComo, type Consorcio } from '@/lib/supabase';

type EstadoAuth = 'cargando' | 'anonimo' | 'sin_permiso' | 'ok';

/** Superadmin mirando la aplicación como otro usuario o como un perfil (sólo lectura) */
export type ViendoComo = { tipo: 'usuario' | 'rol'; nombre: string; email: string; rol: string };

type AppCtx = {
  consorcios: Consorcio[];
  consorcio: Consorcio | null;             // consorcio activo (contexto de trabajo)
  setConsorcioId: (id: string | null) => void;
  reloadConsorcios: () => Promise<void>;
  usuario: string;                          // nombre del operador logueado (para auditoría)
  setUsuario: (n: string) => void;
  email: string;
  rol: string;
  superadmin: boolean;
  superadminReal: boolean;                // tiene el permiso, aunque ahora esté mirando como otro
  viendoComo: ViendoComo | null;
  verComo: (usuarioId: string | null, rol: string | null) => Promise<void>;   // los dos en null = volver a mi usuario
  administracionId: string | null;
  verTodo: boolean;                       // superadmin en modo "todas las administraciones"
  administraciones: { id: string; nombre: string }[];
  cambiarAdministracion: (id: string | null) => Promise<void>;
  elegirContrasena: boolean;              // llegó por link de invitación / recuperación: tiene que definir contraseña
  setElegirContrasena: (v: boolean) => void;
  estadoAuth: EstadoAuth;
  cerrarSesion: () => Promise<void>;
};

const Ctx = createContext<AppCtx>(null as unknown as AppCtx);

export function AppProvider({ children }: { children: ReactNode }) {
  const [consorcios, setConsorcios] = useState<Consorcio[]>([]);
  const [consorcioId, setConsorcioIdState] = useState<string | null>(() => {
    try { return localStorage.getItem('consorcio_activo'); } catch { return null; }
  });
  const [usuario, setUsuarioState] = useState('Administrador');
  const [email, setEmail] = useState('');
  const [rol, setRol] = useState('');
  const [superadmin, setSuperadmin] = useState(false);
  const [superadminReal, setSuperadminReal] = useState(false);
  const [viendoComo, setViendoComo] = useState<ViendoComo | null>(null);
  const [administracionId, setAdministracionId] = useState<string | null>(null);
  const [verTodo, setVerTodo] = useState(true);
  const [administraciones, setAdministraciones] = useState<{ id: string; nombre: string }[]>([]);
  const [elegirContrasena, setElegirContrasena] = useState(() => /type=(invite|recovery|magiclink)/.test(window.location.hash));
  const [estadoAuth, setEstadoAuth] = useState<EstadoAuth>('cargando');
  const emailRef = useRef('');
  useEffect(() => { emailRef.current = email; }, [email]);

  const reloadConsorcios = async () => {
    const { data } = await supabase.from('consorcios').select('*').order('nombre');
    setConsorcios((data as Consorcio[]) || []);
  };

  /** Corta una promesa que no responde (la librería de auth a veces se traba esperando un lock en el celular) */
  const conTimeout = <T,>(p: PromiseLike<T>, ms: number) =>
    Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

  /** Con sesión: verifica que el mail sea un operador habilitado (tabla usuarios) */
  const resolverSesion = async (session: Session | null) => {
    if (!session?.user?.email) { setEstadoAuth('anonimo'); setEmail(''); setConsorcios([]); return; }
    const mail = session.user.email.toLowerCase();
    setEmail(mail);
    try {
      // Con las políticas cerradas, un vecino logueado no puede leer "usuarios" → data vacía → sin permiso
      // mi_sesion() ya resuelve el "ver como"; si la base todavía no la tiene, se lee la tabla como antes
      const ses = await conTimeout(supabase.rpc('mi_sesion'), 15000);
      let data = ses.error ? null : ses.data;
      if (ses.error) data = (await conTimeout(supabase.from('usuarios').select('nombre, rol, activo, superadmin, administracion_id, ver_todo').ilike('email', mail).maybeSingle(), 15000)).data;
      if (!data || !data.activo) { setEstadoAuth('sin_permiso'); return; }
      const viendo = (data.viendo as ViendoComo | null) || null;
      setViendoComo(viendo); setEnVerComo(!!viendo);
      setSuperadminReal(!!(data.superadmin_real ?? data.superadmin));
      setUsuarioState(data.nombre || mail);
      setRol(data.rol || 'operador');
      setSuperadmin(!!data.superadmin);
      setAdministracionId(data.administracion_id || null);
      setVerTodo(data.ver_todo !== false);
      if (data.superadmin) {
        const { data: ads } = await supabase.from('administracion').select('id, nombre').eq('activa', true).order('nombre');
        setAdministraciones((ads as { id: string; nombre: string }[]) || []);
      }
      setEstadoAuth('ok');
      await reloadConsorcios();
    } catch {
      // Sin respuesta: se recarga una vez; si vuelve a fallar, se muestra el login en vez de quedar en blanco
      recargarUnaVez();
    }
  };

  const recargarUnaVez = () => {
    let ya = false;
    try { ya = sessionStorage.getItem('auth_reintento') === '1'; if (!ya) sessionStorage.setItem('auth_reintento', '1'); } catch { /* noop */ }
    if (ya) setEstadoAuth('anonimo'); else location.reload();
  };

  useEffect(() => {
    conTimeout(supabase.auth.getSession(), 10000)
      .then(({ data: { session } }) => resolverSesion(session))
      .catch(() => recargarUnaVez());
    const { data: sub } = supabase.auth.onAuthStateChange((evento, session) => {
      // setTimeout: nunca llamar a supabase dentro del callback de auth (se traba con su propio lock)
      if (evento === 'PASSWORD_RECOVERY') setElegirContrasena(true);
      if (evento === 'SIGNED_OUT') setTimeout(() => resolverSesion(null), 0);
      else if (evento === 'SIGNED_IN' || evento === 'USER_UPDATED') {
        const nuevoMail = session?.user?.email?.toLowerCase() || '';
        setTimeout(() => setEstadoAuth((e) => { if (e === 'ok' && nuevoMail === emailRef.current) return e; resolverSesion(session); return e; }), 0);
      }
    });
    return () => sub.subscription.unsubscribe();
  }, []);
  useEffect(() => { if (estadoAuth === 'ok') try { sessionStorage.removeItem('auth_reintento'); } catch { /* noop */ } }, [estadoAuth]);


  const setConsorcioId = (id: string | null) => {
    setConsorcioIdState(id);
    try { id ? localStorage.setItem('consorcio_activo', id) : localStorage.removeItem('consorcio_activo'); } catch { /* noop */ }
  };

  /** Superadmin: trabajar como una administración (null = todas). Recarga para que todo se filtre de nuevo. */
  const cambiarAdministracion = async (id: string | null) => {
    const { error } = await supabase.rpc('cambiar_administracion', { aid: id });
    if (error) { alert(error.message); return; }
    try { localStorage.removeItem('consorcio_activo'); } catch { /* noop */ }
    location.reload();
  };

  /** Superadmin: ver la aplicación como un usuario o un perfil. Recarga para que todo se lea de nuevo. */
  const verComo = async (usuarioId: string | null, rolElegido: string | null) => {
    const { error } = await supabase.rpc('ver_como', { p_usuario: usuarioId, p_rol: rolElegido });
    if (error) { alert(error.message); return; }
    try { localStorage.removeItem('consorcio_activo'); } catch { /* noop */ }
    location.reload();
  };

  const cerrarSesion = async () => { await supabase.auth.signOut(); setEstadoAuth('anonimo'); };

  const consorcio = consorcios.find((c) => c.id === consorcioId) || null;

  return (
    <Ctx.Provider value={{ consorcios, consorcio, setConsorcioId, reloadConsorcios, usuario, setUsuario: setUsuarioState, email, rol, superadmin, superadminReal, viendoComo, verComo, administracionId, verTodo, administraciones, cambiarAdministracion, elegirContrasena, setElegirContrasena, estadoAuth, cerrarSesion }}>
      {children}
    </Ctx.Provider>
  );
}

export const useApp = () => useContext(Ctx);
