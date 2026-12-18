// Edge Function: recordatorios de sueldos. Una vez por día revisa, consorcio por consorcio, qué pasos del mes siguen
// pendientes y están por vencer, y manda UN mail por administración con la lista. Si no hay nada por vencer, no manda nada.
//
// Qué recuerda y cuándo:
//   - Liquidar los sueldos del mes ............ 3 días antes de fin de mes y el último día, si falta algún recibo.
//   - Pagar los sueldos del mes anterior ...... 2 días antes y el día del 4º día hábil, si queda algún recibo sin pagar.
//   - F.931 del mes anterior .................. 3 días antes, 1 día antes y el día del vencimiento (9, 10 u 11 según el CUIT), si no está registrado el pago.
//   - Boleta de SUTERH y FATERYH .............. 3 días antes y 1 día antes del mismo vencimiento, si no está registrado el pago.
// Los feriados no se tienen en cuenta (sólo sábados y domingos): las fechas son orientativas.
//
// Se llama sola todos los días (ver supabase/cron_recordar_sueldos.sql).
// POST { probar: true }                → devuelve lo que mandaría hoy, sin mandar nada.
// POST { probar: true, fecha: "2026-12-07" } → lo mismo, simulando ese día.
// POST { forzar: true }                → manda aunque ya se haya mandado hoy.
// Secrets: RESEND_API_KEY y RESEND_FROM (los mismos de los demás mails), APP_URL opcional.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const APP_URL = Deno.env.get('APP_URL') || 'https://admconsorcios.gestionintegra.com.ar';

// ------------------------------------------------------------------ Fechas (todo en días "YYYY-MM-DD", sin horas)
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const aDia = (iso: string) => new Date(`${iso}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const sumar = (d: string, n: number) => iso(new Date(aDia(d).getTime() + n * 86400000));
const diasHasta = (hoy: string, fecha: string) => Math.round((aDia(fecha).getTime() - aDia(hoy).getTime()) / 86400000);
const finDeSemana = (d: string) => [0, 6].includes(aDia(d).getUTCDay());
const periodoLabel = (p: string) => `${MESES[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}`;
const fechaTxt = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const mesAnterior = (p: string) => { const [y, m] = p.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; };
const ultimoDia = (p: string) => { const [y, m] = p.split('-').map(Number); return iso(new Date(Date.UTC(y, m, 0))); };
/** N-ésimo día hábil (lunes a viernes) del mes. */
export function diaHabil(periodo: string, n: number) { let d = `${periodo}-01`; let c = 0; for (;;) { if (!finDeSemana(d) && ++c === n) return d; d = sumar(d, 1); } }
/** Vencimiento del F.931 de un período: 9, 10 u 11 del mes siguiente según la terminación del CUIT; si cae sábado o domingo, el lunes. */
export function vencimiento931(periodo: string, cuit: string | null) {
  const [y, m] = periodo.split('-').map(Number); const sig = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  const dig = Number((cuit || '').replace(/\D/g, '').slice(-1)); const dia = cuit ? (dig <= 3 ? 9 : dig <= 6 ? 10 : 11) : 9;
  let d = `${sig}-${String(dia).padStart(2, '0')}`; while (finDeSemana(d)) d = sumar(d, 1); return d;
}

// ------------------------------------------------------------------ Cálculo de pendientes
type Consorcio = { id: string; nombre: string; cuit: string | null; administracion_id: string | null };
type Liq = { consorcio_id: string; empleado_id: string; periodo: string; estado: string; bruto: number; tipo?: string };
export type Datos = { consorcios: Consorcio[]; activos: { id: string; consorcio_id: string }[]; liqs: Liq[]; pagos: { consorcio_id: string; concepto: string }[]; params: Record<string, number>; paramsAdm?: Record<string, Record<string, number>> };
export type Pendiente = { consorcio: string; consorcio_id?: string; administracion_id: string | null; texto: string; urgente: boolean };

const plata = (n: number) => `$ ${Math.round(n).toLocaleString('es-AR')}`;
export function calcularPendientes(d: Datos, hoy: string): Pendiente[] {
  const mes = hoy.slice(0, 7), ant = mesAnterior(mes);
  const out: Pendiente[] = [];
  for (const c of d.consorcios) {
    const activos = d.activos.filter((e) => e.consorcio_id === c.id);
    if (!activos.length) continue;
    // Cada administración tiene sus propios porcentajes; si no cargó alguno, vale el del sistema
    const propios = (c.administracion_id && d.paramsAdm?.[c.administracion_id]) || {};
    const p = (k: string) => Number(k in propios ? propios[k] : d.params[k]) || 0;
    const liqs = d.liqs.filter((l) => l.consorcio_id === c.id);
    const pagado = (clave: string, per: string) => d.pagos.some((x) => x.consorcio_id === c.id && x.concepto === `${clave} ${periodoLabel(per)}`);
    const agregar = (texto: string, dias: number) => out.push({ consorcio: c.nombre, consorcio_id: c.id, administracion_id: c.administracion_id, texto, urgente: dias <= 1 });
    const cuando = (dias: number) => (dias === 0 ? 'hoy' : dias === 1 ? 'mañana' : `en ${dias} días`);

    // Liquidar el mes en curso
    const dFin = diasHasta(hoy, ultimoDia(mes));
    const sinRecibo = activos.filter((e) => !liqs.some((l) => l.empleado_id === e.id && l.periodo === mes && l.tipo !== 'sac')).length;   // el recibo de aguinaldo solo no cuenta como sueldo del mes
    if ([3, 0].includes(dFin) && sinRecibo) agregar(`Liquidar los sueldos de ${periodoLabel(mes)}: ${sinRecibo === activos.length ? 'todavía no hay recibos' : `falta el recibo de ${sinRecibo} empleado(s)`}. El mes termina ${cuando(dFin)}.`, dFin);

    // Pagar los sueldos del mes anterior (4º día hábil)
    const delAnt = liqs.filter((l) => l.periodo === ant);
    const limite = diaHabil(mes, 4); const dPago = diasHasta(hoy, limite);
    const sinPagar = delAnt.filter((l) => l.estado !== 'pagada').length;
    if ([2, 0].includes(dPago) && (sinPagar || !delAnt.length)) agregar(`Pagar los sueldos de ${periodoLabel(ant)}: ${delAnt.length ? `${sinPagar} recibo(s) sin pagar` : 'no hay recibos liquidados'}. El plazo (4º día hábil) vence ${cuando(dPago)}, el ${fechaTxt(limite)}.`, dPago);

    // F.931 y sindicato del mes anterior
    const vto = vencimiento931(ant, c.cuit); const dVto = diasHasta(hoy, vto);
    const masa = delAnt.reduce((a, l) => a + Number(l.bruto), 0);
    const f931 = masa * (p('ap_jubilacion') + p('ap_ley19032') + p('ap_obra_social') + p('co_sipa') + p('co_ley19032') + p('co_obra_social') + p('co_art_pct')) / 100 + p('co_art_fijo') * delAnt.length;
    const sindicato = masa * (p('ap_sindicato') + p('ap_fateryh') + p('ap_fmvdd') + p('ap_seguro_vida') + p('co_fateryh')) / 100;
    if ([3, 1, 0].includes(dVto) && !pagado('Pago F.931', ant)) agregar(delAnt.length
      ? `Presentar y pagar el F.931 de ${periodoLabel(ant)}: vence ${cuando(dVto)}, el ${fechaTxt(vto)}. Importe estimado ${plata(f931)}.`
      : `F.931 de ${periodoLabel(ant)}: vence ${cuando(dVto)}, el ${fechaTxt(vto)}, y no hay sueldos liquidados de ese mes en el sistema.`, dVto);
    if ([3, 1].includes(dVto) && delAnt.length && sindicato > 0 && !pagado('Pago SUTERH y FATERYH', ant)) agregar(`Pagar la boleta de SUTERH y FATERYH de ${periodoLabel(ant)}: importe estimado ${plata(sindicato)}.`, dVto);
  }
  return out;
}

// ------------------------------------------------------------------ Envío
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
function htmlMail(pend: Pendiente[]) {
  const porConsorcio = new Map<string, Pendiente[]>();
  for (const x of pend) porConsorcio.set(x.consorcio, [...(porConsorcio.get(x.consorcio) || []), x]);
  const bloques = [...porConsorcio].map(([nombre, items]) => `<p style="margin:14px 0 4px"><b>${esc(nombre)}</b></p><ul style="margin:0;padding-left:20px">${items.map((i) => `<li style="margin:3px 0${i.urgente ? ';color:#b91c1c' : ''}">${esc(i.texto)}</li>`).join('')}</ul>`).join('');
  return `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1c2a44"><p>Pendientes de sueldos que están por vencer:</p>${bloques}
    <p style="margin-top:16px">Entrá a <a href="${APP_URL}">Gestión Íntegra</a> → Sueldos: en "Pasos del mes" está cada paso con su botón.</p>
    <p style="color:#64748b;font-size:12px">Aviso automático. Deja de llegar cuando el paso queda hecho en el sistema. Las fechas no contemplan feriados: confirmá los vencimientos en el calendario de ARCA.</p></div>`;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { /* vacío */ }
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const probar = !!body.probar;
  // "Hoy" en la Argentina (UTC-3). La fecha simulada sólo vale en modo prueba.
  const hoy = probar && typeof body.fecha === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.fecha) ? body.fecha : iso(new Date(Date.now() - 3 * 3600000));
  const mes = hoy.slice(0, 7), ant = mesAnterior(mes);

  const [c, e, l, m, pa, us, pad, ucs] = await Promise.all([
    sb.from('consorcios').select('id, nombre, cuit, administracion_id'),
    sb.from('empleados').select('id, consorcio_id').eq('activo', true),
    // '*' para traer también "tipo" (recibo mensual o de aguinaldo) si la base ya tiene esa columna
    sb.from('sueldo_liquidaciones').select('*').in('periodo', [mes, ant]),
    sb.from('movimientos').select('consorcio_id, concepto').eq('origen', 'sueldo').is('origen_id', null).like('concepto', `%${periodoLabel(ant)}`),
    sb.from('parametros').select('clave, valor'),
    sb.from('usuarios').select('id, email, administracion_id').in('rol', ['admin', 'contador']).eq('activo', true),
    sb.from('parametros_adm').select('administracion_id, clave, valor'),
    sb.from('usuario_consorcios').select('usuario_id, consorcio_id'),
  ]);
  // Usuarios limitados a algunos consorcios: sólo reciben lo de esos (si la tabla todavía no existe, nadie está limitado)
  const permitidos: Record<string, Set<string>> = {};
  for (const x of ((ucs.data || []) as { usuario_id: string; consorcio_id: string }[])) (permitidos[x.usuario_id] ||= new Set()).add(x.consorcio_id);
  // Si la tabla de parámetros por administración todavía no existe, se sigue con los generales
  const paramsAdm: Record<string, Record<string, number>> = {};
  for (const x of ((pad.data || []) as { administracion_id: string; clave: string; valor: number }[])) (paramsAdm[x.administracion_id] ||= {})[x.clave] = Number(x.valor);
  const error = c.error || e.error || l.error || m.error || pa.error || us.error;
  if (error) return json({ error: error.message }, 500);
  const pend = calcularPendientes({
    consorcios: (c.data || []) as Consorcio[], activos: (e.data || []) as { id: string; consorcio_id: string }[], liqs: (l.data || []) as Liq[],
    pagos: (m.data || []) as { consorcio_id: string; concepto: string }[],
    params: Object.fromEntries(((pa.data || []) as { clave: string; valor: number }[]).map((x) => [x.clave, Number(x.valor)])), paramsAdm,
  }, hoy);
  if (probar) return json({ ok: true, fecha: hoy, pendientes: pend });

  const KEY = Deno.env.get('RESEND_API_KEY'), FROM = Deno.env.get('RESEND_FROM');
  if (!KEY || !FROM) return json({ error: 'Faltan los secretos RESEND_API_KEY y RESEND_FROM.' }, 500);
  const usuarios = (us.data || []) as { id: string; email: string; administracion_id: string | null }[];
  const resumen: { administracion: string | null; pendientes: number; mails: number; estado: string }[] = [];
  for (const adm of [...new Set(pend.map((x) => x.administracion_id))]) {
    const items = pend.filter((x) => x.administracion_id === adm);
    // Un solo mail por administración y por día, aunque la función se llame más de una vez
    if (!body.forzar) {
      const { error: ya } = await sb.from('recordatorios_enviados').insert({ clave: `sueldos:${adm || 'sin'}:${hoy}` });
      if (ya) { resumen.push({ administracion: adm, pendientes: items.length, mails: 0, estado: 'ya se había mandado hoy' }); continue; }
    }
    const dest = usuarios.filter((u) => u.administracion_id === adm && (u.email || '').includes('@'));
    const mails = [...new Set(dest.map((u) => u.email.toLowerCase()))];
    let n = 0;
    for (const to of mails) {
      const u = dest.find((x) => x.email.toLowerCase() === to)!;
      const mios = permitidos[u.id] ? items.filter((i) => i.consorcio_id && permitidos[u.id].has(i.consorcio_id)) : items;
      if (!mios.length) continue;
      const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: FROM, to, subject: `Sueldos: ${mios.length} pendiente(s) por vencer${mios.some((i) => i.urgente) ? ' (hay para hoy o mañana)' : ''}`, html: htmlMail(mios) }) }).catch(() => null);
      if (r?.ok) n++;
    }
    resumen.push({ administracion: adm, pendientes: items.length, mails: n, estado: mails.length ? 'enviado' : 'sin usuarios administradores con mail' });
  }
  return json({ ok: true, fecha: hoy, resumen });
});
