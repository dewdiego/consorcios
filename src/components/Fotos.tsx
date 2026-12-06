import { useState } from 'react';
import { Camera, ImagePlus, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';

/*
  Fotos de un trabajo o mantenimiento. El administrador las sube desde la PC o el celular y los vecinos las ven en el portal.
  Antes de subirlas se achican (lado mayor 1600 px, JPG): una foto de celular de 5 MB queda en unos 300 KB.
*/
const MAX_LADO = 1600;
const MAX_FOTOS = 12;

async function achicar(file: File): Promise<Blob> {
  const img = await createImageBitmap(file).catch(() => null);
  if (!img) return file; // formato que el navegador no sabe leer: se sube tal cual
  const escala = Math.min(1, MAX_LADO / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * escala); c.height = Math.round(img.height * escala);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((ok) => c.toBlob((b) => ok(b || file), 'image/jpeg', 0.82));
}
export const urlFoto = (p: string) => supabase.storage.from('archivos').getPublicUrl(p).data.publicUrl;

/**
 * @param carpeta  dónde se guardan dentro del almacenamiento (ej. `trabajos/<consorcio>/<id>`)
 * @param fotos    rutas ya guardadas
 * @param onChange recibe la lista nueva de rutas: quien usa el componente la guarda en la base
 * @param enFormulario dentro de un formulario con botón Guardar: al quitar una foto no se borra el archivo, por si después se cancela
 */
export function Fotos({ carpeta, fotos, onChange, soloLectura, enFormulario }: { carpeta: string; fotos: string[]; onChange: (rutas: string[]) => void | Promise<void>; soloLectura?: boolean; enFormulario?: boolean }) {
  const [subiendo, setSubiendo] = useState(0);
  const [error, setError] = useState('');
  // En celular o tablet se ofrece además un botón que abre la cámara directo (el selector del teléfono a veces sólo muestra la galería)
  const [tactil] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches);
  const cuadro = `w-24 h-24 rounded-lg border-2 border-dashed border-slate-300 text-slate-500 flex flex-col items-center justify-center text-xs text-center cursor-pointer hover:border-teal-500 hover:text-teal-600 ${subiendo ? 'opacity-60 pointer-events-none' : ''}`;
  const alElegir = (e: React.ChangeEvent<HTMLInputElement>) => { const f = e.target.files; const el = e.target; agregar(f).finally(() => { el.value = ''; }); };

  const agregar = async (files: FileList | null) => {
    const lista = [...(files || [])].filter((f) => f.type.startsWith('image/')).slice(0, MAX_FOTOS - fotos.length);
    if (!lista.length) { if (files?.length) setError(fotos.length >= MAX_FOTOS ? `Hasta ${MAX_FOTOS} fotos.` : 'Sólo se pueden subir imágenes.'); return; }
    setError(''); setSubiendo(lista.length);
    const nuevas: string[] = [];
    for (const [i, f] of lista.entries()) {
      const ruta = `${carpeta}/${Date.now()}_${i}.jpg`;
      const { error: e } = await supabase.storage.from('archivos').upload(ruta, await achicar(f), { contentType: 'image/jpeg' });
      if (e) { setError(`No se pudo subir "${f.name}": ${e.message}`); break; }
      nuevas.push(ruta);
    }
    if (nuevas.length) await onChange([...fotos, ...nuevas]);
    setSubiendo(0);
  };
  const quitar = async (ruta: string) => {
    await onChange(fotos.filter((x) => x !== ruta));
    if (!enFormulario) await supabase.storage.from('archivos').remove([ruta]); // si no se puede borrar el archivo, igual deja de mostrarse
  };

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {fotos.map((p) => (
          <div key={p} className="relative">
            <a href={urlFoto(p)} target="_blank" rel="noopener"><img src={urlFoto(p)} alt="Foto" loading="lazy" className="w-24 h-24 object-cover rounded-lg border border-slate-200" /></a>
            {!soloLectura && <button type="button" onClick={() => quitar(p)} title="Quitar foto" className="absolute -top-1.5 -right-1.5 bg-white border border-slate-200 rounded-full p-0.5 text-slate-500 hover:text-red-600 shadow-sm"><X size={13} /></button>}
          </div>
        ))}
        {!soloLectura && fotos.length < MAX_FOTOS && <>
          {tactil && <label className={cuadro}>
            <Camera size={20} className="mb-1" />{subiendo ? `Subiendo ${subiendo}…` : 'Sacar foto'}
            <input type="file" accept="image/*" capture="environment" className="hidden" onChange={alElegir} />
          </label>}
          <label className={cuadro}>
            <ImagePlus size={20} className="mb-1" />{subiendo && !tactil ? `Subiendo ${subiendo}…` : tactil ? 'Elegir de la galería' : 'Agregar fotos'}
            <input type="file" accept="image/*" multiple className="hidden" onChange={alElegir} />
          </label>
        </>}
      </div>
      {!fotos.length && soloLectura && <p className="text-sm text-slate-400">Sin fotos.</p>}
      {error && <p className="text-xs text-red-600 mt-1">{error}</p>}
    </div>
  );
}
