// Edge Function: revisa las páginas oficiales cargadas en `normativa_fuentes` y, si aparece algo nuevo
// (por ejemplo una nota "Nueva Escala Salarial ..."), crea un aviso que ven todas las administraciones.
//
// Cómo detecta:
//   - Fuente con patrón: busca en la página los enlaces cuyo título o dirección contenga el patrón. Un enlace que no estaba = aviso.
//   - Fuente sin patrón: compara una huella del texto de la página. Si cambió = aviso (más propenso a falsos avisos).
// La primera vez que revisa una fuente sólo toma nota de lo que hay, sin avisar.
//
// Se llama sola una vez por día (ver supabase/cron_normativa.sql) y a mano desde Sueldos → Escala → "Revisar ahora".
// POST { forzar?: true }  → forzar saltea la espera mínima entre revisiones.
// POST { leer: "<id del aviso>" } → vuelve a leer los valores de la escala de ese aviso desde su fuente.
//
// Cuando el aviso es de una escala nueva, además intenta LEER los valores de la publicación con IA (texto, imágenes y PDF)
// y los deja cargados en el aviso, para que cada administración los aplique con un clic después de compararlos con la fuente.
// Si no los puede leer con seguridad, el aviso queda como antes (sin valores) y los carga el superadmin.
// Secrets opcionales: GEMINI_API_KEY (lectura de valores; GEMINI_MODEL para cambiar el modelo), RESEND_API_KEY y RESEND_FROM
// (para avisar por mail a los administradores), APP_URL (dirección del panel).
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const APP_URL = Deno.env.get('APP_URL') || 'https://admconsorcios.gestionintegra.com.ar';
const ESPERA_MIN_MS = 60 * 60 * 1000; // no revisar la misma fuente más de una vez por hora

type Fuente = { id: string; nombre: string; url: string; patron: string; tipo: string; vistos: string[] | null; huella: string | null; ultimo_chequeo: string | null };

const limpiar = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#8211;|&ndash;/g, '-').replace(/&#\d+;|&[a-z]+;/g, ' ').replace(/\s+/g, ' ').trim();
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

/** Enlaces de la página, en el orden en que aparecen (el primero suele ser el más nuevo). */
export function enlacesDe(html: string, base: string): { link: string; titulo: string }[] {
  const out = new Map<string, string>();
  const re = /<a\b[^>]*?href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    let link: string;
    try { const u = new URL(m[1], base); u.hash = ''; u.search = ''; link = u.toString().replace(/\/+$/, ''); } catch { continue; }
    if (!/^https?:/.test(link)) continue;
    const titulo = limpiar(m[2]);
    if (!out.has(link) || titulo.length > (out.get(link) || '').length) out.set(link, titulo);
  }
  return [...out].map(([link, titulo]) => ({ link, titulo }));
}
/** Título legible aunque el enlace sea sólo una imagen: se arma con el final de la dirección. */
const tituloDe = (e: { link: string; titulo: string }) => e.titulo || decodeURIComponent(e.link.split('/').pop() || '').replace(/[-_]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

async function huellaDe(texto: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ------------------------------------------------------------------ Lectura de los valores de una escala publicada
const NAVEGADOR = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36', 'Accept-Language': 'es-AR,es;q=0.9' };
type Tramo = { vigencia_desde: string | null; categorias: { categoria: string; basico: number }[] };
type Parte = { text: string } | { inlineData: { mimeType: string; data: string } };

function base64(buf: Uint8Array) { let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000)); return btoa(s); }
async function bajar(url: string, ms = 20000): Promise<{ tipo: string; datos: Uint8Array } | null> {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, { signal: c.signal, redirect: 'follow', headers: NAVEGADOR });
    if (!r.ok) return null;
    const datos = new Uint8Array(await r.arrayBuffer());
    return datos.length > 6_000_000 ? null : { tipo: (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase(), datos };
  } catch { return null; } finally { clearTimeout(t); }
}

/** Arma lo que se le manda a la IA: el texto de la nota y, como las escalas suelen publicarse como imagen o PDF, también esos archivos. */
async function materialDe(link: string): Promise<Parte[]> {
  const doc = await bajar(link, 25000);
  if (!doc) throw new Error('no se pudo abrir la publicación');
  if (doc.tipo === 'application/pdf' || /\.pdf$/i.test(link)) return [{ inlineData: { mimeType: 'application/pdf', data: base64(doc.datos) } }];
  if (doc.tipo.startsWith('image/')) return [{ inlineData: { mimeType: doc.tipo, data: base64(doc.datos) } }];
  const html = new TextDecoder().decode(doc.datos);
  const partes: Parte[] = [{ text: `Texto de la publicación (${link}):\n\n${limpiar(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')).slice(0, 60000)}` }];
  const abs = (u: string) => { try { return new URL(u, link).toString(); } catch { return ''; } };
  const pdfs = [...new Set([...html.matchAll(/href\s*=\s*["']([^"']+\.pdf)(?:\?[^"']*)?["']/gi)].map((m) => abs(m[1])).filter(Boolean))].slice(0, 2);
  const imgs = [...new Set([...html.matchAll(/<img\b[^>]*?src\s*=\s*["']([^"']+\.(?:png|jpe?g|webp))(?:\?[^"']*)?["']/gi)].map((m) => abs(m[1])).filter(Boolean))]
    .filter((u) => !/logo|icon|avatar|banner|sprite|emoji|favicon|footer|header/i.test(u));
  // Primero las que por el nombre parecen la escala; después el resto, hasta 4 imágenes
  imgs.sort((a, b) => Number(/escala|salar|grilla|planilla|sueldo|basico/i.test(b)) - Number(/escala|salar|grilla|planilla|sueldo|basico/i.test(a)));
  for (const u of [...pdfs, ...imgs.slice(0, 4)]) {
    const f = await bajar(u);
    if (!f || f.datos.length < 8000) continue; // muy chica: no es una planilla
    const mime = /\.pdf$/i.test(u) ? 'application/pdf' : f.tipo.startsWith('image/') ? f.tipo : '';
    if (mime) partes.push({ inlineData: { mimeType: mime, data: base64(f.datos) } });
  }
  return partes;
}

/** Lee los básicos por categoría de una publicación. Devuelve [] si no es una escala o no se puede leer con seguridad. */
async function leerEscala(link: string, categoriasSistema: string[]): Promise<{ tramos: Tramo[]; motivo: string }> {
  const KEY = Deno.env.get('GEMINI_API_KEY');
  if (!KEY) return { tramos: [], motivo: 'falta el secreto GEMINI_API_KEY' };
  const partes = await materialDe(link);
  const instrucciones = `Sos un liquidador de sueldos de encargados de edificios en Argentina (CCT 589/10, SUTERH / FATERYH).
Te paso una publicación oficial. Si contiene una escala salarial, devolvé los SUELDOS BÁSICOS MENSUALES por categoría, exactos, sin inventar ni estimar.
- Un "tramo" por cada mes de vigencia que traiga la escala (ej. una columna octubre y otra noviembre = dos tramos), con vigencia_desde = primer día de ese mes "YYYY-MM-DD".
- Una fila por cada combinación de cargo y categoría de edificio (1ª, 2ª, 3ª, 4ª) que tenga básico mensual. No incluyas adicionales, pluses, valores por hora ni por día, ni sumas no remunerativas.
- Números argentinos: "1.261.495,00" = 1261495.00.
- Nombre de la categoría: si coincide con alguna de esta lista usá EXACTAMENTE ese texto; si no, el nombre tal cual lo publica. Lista: ${categoriasSistema.join(' | ') || '(vacía)'}
- es_escala = false si la publicación no trae una tabla de básicos legible (por ejemplo, sólo anuncia un acuerdo o un porcentaje). Si dudás de algún número, es_escala = false y explicá por qué en aclaracion.`;
  const schema = { type: 'object', properties: {
    es_escala: { type: 'boolean' }, aclaracion: { type: 'string', nullable: true },
    tramos: { type: 'array', items: { type: 'object', properties: {
      vigencia_desde: { type: 'string', nullable: true },
      categorias: { type: 'array', items: { type: 'object', properties: { categoria: { type: 'string' }, basico: { type: 'number' } }, required: ['categoria', 'basico'] } },
    }, required: ['categorias'] } },
  }, required: ['es_escala', 'tramos'] };
  const cuerpo = JSON.stringify({ systemInstruction: { parts: [{ text: instrucciones }] }, contents: [{ role: 'user', parts: partes }],
    generationConfig: { temperature: 0, maxOutputTokens: 8000, responseMimeType: 'application/json', responseSchema: schema } });
  const modelo = Deno.env.get('GEMINI_MODEL') || 'gemini-3.8-flash';
  let motivo = '';
  for (let intento = 1; intento <= 2; intento++) {
    const c = new AbortController(); const t = setTimeout(() => c.abort(), 50000);
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent?key=${KEY}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: cuerpo, signal: c.signal });
      const d = await r.json().catch(() => ({})) as { error?: { message?: string }; candidates?: { content?: { parts?: { text?: string }[] } }[] };
      if (!r.ok) { motivo = d.error?.message || `la IA respondió ${r.status}`; if (r.status === 503 || r.status === 429 || r.status === 500) { await new Promise((ok) => setTimeout(ok, 4000)); continue; } break; }
      const res = JSON.parse(d.candidates?.[0]?.content?.parts?.map((x) => x.text || '').join('') || '{}') as { es_escala?: boolean; aclaracion?: string; tramos?: Tramo[] };
      if (!res.es_escala) return { tramos: [], motivo: res.aclaracion || 'la publicación no trae una tabla de básicos' };
      // Sólo se aceptan tramos razonables: al menos 3 categorías, importes positivos y fecha válida
      const tramos = (res.tramos || []).map((x) => ({
        vigencia_desde: /^\d{4}-\d{2}-\d{2}$/.test(x.vigencia_desde || '') ? x.vigencia_desde : null,
        categorias: (x.categorias || []).filter((f) => f.categoria?.trim() && Number(f.basico) > 0).map((f) => ({ categoria: f.categoria.trim(), basico: Math.round(Number(f.basico) * 100) / 100 })),
      })).filter((x) => x.categorias.length >= 3).sort((a, b) => (a.vigencia_desde || '').localeCompare(b.vigencia_desde || ''));
      return { tramos, motivo: tramos.length ? '' : 'se leyeron menos de 3 categorías' };
    } catch (e) { motivo = (e as Error).name === 'AbortError' ? 'la IA tardó demasiado' : (e as Error).message; } finally { clearTimeout(t); }
  }
  return { tramos: [], motivo };
}

const LEIDO = 'Valores leídos automáticamente de la publicación: comparalos con la fuente antes de aplicar.';
/** Completa un aviso de escala con los valores leídos. Si la publicación trae varios meses, crea un aviso por cada mes siguiente. */
async function completarAviso(sb: ReturnType<typeof createClient>, aviso: { id: string; titulo: string; fuente_url: string | null; fuente_id?: string | null }, publicadoEn: string): Promise<string> {
  if (!aviso.fuente_url) return 'el aviso no tiene fuente';
  const { data: cats } = await sb.from('convenio_escalas').select('categoria');
  const categorias = [...new Set(((cats as { categoria: string }[] | null) || []).map((x) => x.categoria))];
  const { tramos, motivo } = await leerEscala(aviso.fuente_url, categorias);
  if (!tramos.length) return motivo || 'no se pudieron leer los valores';
  const ahora = new Date().toISOString();
  const detalle = `${publicadoEn ? `Publicado en ${publicadoEn}. ` : ''}${LEIDO}`;
  await sb.from('normativa_avisos').update({ escala: tramos[0].categorias, vigencia_desde: tramos[0].vigencia_desde, valores_at: ahora, detalle }).eq('id', aviso.id);
  for (const x of tramos.slice(1)) {
    await sb.from('normativa_avisos').insert({ tipo: 'escala', titulo: `${aviso.titulo} (tramo desde ${x.vigencia_desde ? x.vigencia_desde.slice(0, 7) : 'fecha a confirmar'})`, detalle, fuente_url: aviso.fuente_url, fuente_id: aviso.fuente_id || null,
      origen: 'automatico', escala: x.categorias, vigencia_desde: x.vigencia_desde, valores_at: ahora });
  }
  return '';
}

async function avisarPorMail(sb: ReturnType<typeof createClient>, avisos: { titulo: string; fuente_url: string | null }[]) {
  const KEY = Deno.env.get('RESEND_API_KEY'), FROM = Deno.env.get('RESEND_FROM');
  if (!KEY || !FROM || avisos.length === 0) return 0;
  const { data: us } = await sb.from('usuarios').select('email').eq('rol', 'admin').eq('activo', true);
  const mails = [...new Set(((us as { email: string }[] | null) || []).map((u) => (u.email || '').toLowerCase()).filter((m) => m.includes('@')))];
  const lista = avisos.map((a) => `<li><b>${esc(a.titulo)}</b>${a.fuente_url ? ` · <a href="${esc(a.fuente_url)}">ver la fuente</a>` : ''}</li>`).join('');
  let n = 0;
  for (const to of mails) {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to, subject: `Cambio de normativa de sueldos: ${avisos[0].titulo}`,
        html: `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1c2a44"><p>Se detectó una novedad en la normativa de sueldos de encargados:</p><ul>${lista}</ul><p>Entrá a <a href="${APP_URL}">Gestión Íntegra</a> → Contabilidad y sueldos → Sueldos para revisarla y aplicarla.</p><p style="color:#64748b;font-size:12px">Aviso automático. Verificá siempre los valores contra la fuente oficial antes de liquidar.</p></div>` }),
    }).catch(() => null);
    if (r?.ok) n++;
  }
  return n;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { /* vacío */ }
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const forzar = !!body.forzar;

  // Releer los valores de un aviso puntual (botón "Leer valores" del superadmin)
  if (typeof body.leer === 'string') {
    const { data: a } = await sb.from('normativa_avisos').select('id, titulo, fuente_url, fuente_id').eq('id', body.leer).maybeSingle();
    if (!a) return json({ error: 'No existe ese aviso.' }, 404);
    try { const motivo = await completarAviso(sb, a as { id: string; titulo: string; fuente_url: string | null; fuente_id: string | null }, ''); return json(motivo ? { ok: false, motivo } : { ok: true }); }
    catch (e) { return json({ ok: false, motivo: (e as Error).message }); }
  }

  const { data: fuentes, error } = await sb.from('normativa_fuentes').select('id, nombre, url, patron, tipo, vistos, huella, ultimo_chequeo').eq('activo', true);
  if (error) return json({ error: error.message }, 500);

  const resumen: { fuente: string; estado: string; nuevos: string[] }[] = [];
  const creados: { titulo: string; fuente_url: string | null }[] = [];
  for (const f of (fuentes as Fuente[]) || []) {
    if (!forzar && f.ultimo_chequeo && Date.now() - new Date(f.ultimo_chequeo).getTime() < ESPERA_MIN_MS) { resumen.push({ fuente: f.nombre, estado: 'revisada hace poco', nuevos: [] }); continue; }
    const ahora = new Date().toISOString();
    try {
      const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 25000);
      const r = await fetch(f.url, { signal: ctrl.signal, redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36', 'Accept': 'text/html,application/xhtml+xml', 'Accept-Language': 'es-AR,es;q=0.9' } });
      clearTimeout(t);
      if (!r.ok) throw new Error(`la página respondió ${r.status}`);
      const html = await r.text();
      const primera = !f.ultimo_chequeo;
      const patron = (f.patron || '').trim();

      if (patron) {
        let re: RegExp; try { re = new RegExp(patron, 'i'); } catch { re = new RegExp(patron.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); }
        // Se compara contra el título y contra la dirección con guiones como espacios ("escala-salarial" = "escala salarial")
        const todos = enlacesDe(html, f.url);
        const hallados = todos.filter((e) => re.test(e.titulo) || re.test(e.link) || re.test(e.link.replace(/[-_]+/g, ' ')));
        // En un listado de noticias es normal que hoy no haya ninguna con las palabras buscadas: sólo es un error si la
        // página vino sin enlaces (no se pudo leer) o, en una fuente de escalas, si no aparece ninguna.
        if (primera && hallados.length === 0 && (todos.length < 5 || f.tipo === 'escala')) throw new Error(todos.length < 5 ? 'la página no trae enlaces legibles (puede cargar el contenido con un programa)' : `no se encontró ningún enlace con "${patron}" en la página`);
        const vistos = new Set(f.vistos || []);
        const nuevos = primera ? [] : hallados.filter((e) => !vistos.has(e.link));
        for (const e of nuevos.slice().reverse()) {
          const titulo = tituloDe(e);
          const { data: nuevo, error: eIns } = await sb.from('normativa_avisos').insert({ tipo: f.tipo, titulo, detalle: f.tipo === 'escala' ? `Publicado en ${f.nombre}. Revisá la fuente y actualizá la escala antes de liquidar el mes que corresponda.` : `Publicado en ${f.nombre}. Leé la nota y consultá con el contador si cambia la liquidación de sueldos o las cargas sociales.`, fuente_url: e.link, fuente_id: f.id, origen: 'automatico' }).select('id').single();
          if (eIns) throw new Error(eIns.message);
          // Escala nueva: se intentan leer los valores. Si falla, el aviso queda igual que antes (sin valores).
          if (f.tipo === 'escala' && nuevo) await completarAviso(sb, { id: (nuevo as { id: string }).id, titulo, fuente_url: e.link, fuente_id: f.id }, f.nombre).catch(() => '');
          creados.push({ titulo, fuente_url: e.link });
        }
        const ultimo = hallados[0];
        await sb.from('normativa_fuentes').update({ vistos: [...new Set([...hallados.map((e) => e.link), ...vistos])].slice(0, 300), ultimo_chequeo: ahora, ultimo_error: null, ...(ultimo ? { ultimo_titulo: tituloDe(ultimo), ultimo_link: ultimo.link } : {}) }).eq('id', f.id);
        resumen.push({ fuente: f.nombre, estado: primera ? `primera revisión: ${hallados.length} publicaciones anotadas` : nuevos.length ? 'hay novedades' : 'sin cambios', nuevos: nuevos.map(tituloDe) });
      } else {
        const huella = await huellaDe(limpiar(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')));
        const cambio = !primera && !!f.huella && f.huella !== huella;
        if (cambio) {
          const titulo = `Cambió la página: ${f.nombre}`;
          const { error: eIns } = await sb.from('normativa_avisos').insert({ tipo: f.tipo, titulo, detalle: 'El contenido de la página oficial cambió. Puede ser una actualización de valores o un cambio menor: revisá la fuente.', fuente_url: f.url, fuente_id: f.id, origen: 'automatico' });
          if (eIns) throw new Error(eIns.message);
          creados.push({ titulo, fuente_url: f.url });
        }
        await sb.from('normativa_fuentes').update({ huella, ultimo_chequeo: ahora, ultimo_error: null }).eq('id', f.id);
        resumen.push({ fuente: f.nombre, estado: primera ? 'primera revisión: página anotada' : cambio ? 'hay novedades' : 'sin cambios', nuevos: cambio ? [f.nombre] : [] });
      }
    } catch (e) {
      const msg = (e as Error).name === 'AbortError' ? 'la página tardó demasiado en responder' : (e as Error).message;
      // No se toca ultimo_chequeo: así la próxima vuelta lo intenta de nuevo sin esperar
      await sb.from('normativa_fuentes').update({ ultimo_error: `${ahora.slice(0, 16).replace('T', ' ')} · ${msg}` }).eq('id', f.id);
      resumen.push({ fuente: f.nombre, estado: `error: ${msg}`, nuevos: [] });
    }
  }
  const mails = await avisarPorMail(sb, creados).catch(() => 0);
  return json({ ok: true, avisos_creados: creados.length, mails_enviados: mails, fuentes: resumen });
});
