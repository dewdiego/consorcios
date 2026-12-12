import { useEffect, useState } from 'react';
import { Eye } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { supabase } from '@/lib/supabase';
import { ROLES, etiquetaRol } from '@/lib/permisos';
import { Button, Modal } from '@/components/ui';

type U = { id: string; nombre: string | null; email: string; rol: string; administracion_id: string | null };

/** Botón de la barra superior (sólo superadmin): ver la aplicación como un perfil o como un usuario puntual. */
export function BotonVerComo({ className = '' }: { className?: string }) {
  const { superadminReal, viendoComo, verComo, administraciones, email } = useApp();
  const [abierto, setAbierto] = useState(false);
  const [usuarios, setUsuarios] = useState<U[]>([]);
  const [rol, setRol] = useState('contador');
  const [uid, setUid] = useState('');
  const [yendo, setYendo] = useState(false);

  useEffect(() => {
    if (!abierto) return;
    supabase.from('usuarios').select('id, nombre, email, rol, administracion_id').eq('activo', true).order('nombre')
      .then(({ data }) => setUsuarios(((data as U[]) || []).filter((u) => u.email.toLowerCase() !== email)));
  }, [abierto, email]);

  if (!superadminReal || viendoComo) return null;
  const adm = (id: string | null) => administraciones.find((a) => a.id === id)?.nombre || '';
  const ir = async (u: string | null, r: string | null) => { setYendo(true); await verComo(u, r); setYendo(false); };
  const sel = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-teal-500';

  return (
    <>
      <button onClick={() => setAbierto(true)} className={className} title="Ver como otro perfil o usuario"><Eye size={18} /></button>
      <Modal open={abierto} onClose={() => setAbierto(false)} title="Ver como…">
        <div className="space-y-5 text-slate-700">
          <p className="text-sm text-slate-500">Vas a ver la aplicación tal como la ve esa persona. Mientras tanto es <b>sólo lectura</b>: no se guarda nada ni se envían mails.</p>
          <div>
            <label className="block text-sm font-medium text-slate-600 mb-1.5">Como perfil</label>
            <div className="flex gap-2">
              <select value={rol} onChange={(e) => setRol(e.target.value)} className={sel}>
                {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
              <Button onClick={() => ir(null, rol)} disabled={yendo}>Ver</Button>
            </div>
            <p className="text-xs text-slate-400 mt-1">Con la administración que tengas elegida.</p>
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-600 mb-1.5">Como usuario</label>
            <div className="flex gap-2">
              <select value={uid} onChange={(e) => setUid(e.target.value)} className={sel}>
                <option value="">— Elegir usuario —</option>
                {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nombre || u.email} · {etiquetaRol(u.rol)}{adm(u.administracion_id) ? ` · ${adm(u.administracion_id)}` : ''}</option>)}
              </select>
              <Button onClick={() => ir(uid, null)} disabled={yendo || !uid}>Ver</Button>
            </div>
            <p className="text-xs text-slate-400 mt-1">Con su perfil y su administración.</p>
          </div>
        </div>
      </Modal>
    </>
  );
}

/** Franja fija mientras se está viendo como otro */
export function FranjaVerComo() {
  const { viendoComo, verComo } = useApp();
  if (!viendoComo) return null;
  return (
    <div className="sticky top-0 z-30 bg-amber-400 text-amber-950 text-sm px-3 py-1.5 flex items-center justify-center gap-3 flex-wrap">
      <span className="text-center"><Eye size={15} className="inline -mt-0.5 mr-1.5" />
        {viendoComo.tipo === 'usuario'
          ? <>Estás viendo como <b>{viendoComo.nombre || viendoComo.email}</b> ({etiquetaRol(viendoComo.rol)})</>
          : <>Estás viendo como perfil <b>{etiquetaRol(viendoComo.rol)}</b></>} · sólo lectura
      </span>
      <button onClick={() => verComo(null, null)} className="rounded-full bg-amber-950 text-white text-xs font-semibold px-3 py-1 hover:bg-black">Volver a mi usuario</button>
    </div>
  );
}
