// Cargas sociales de los sueldos: importes de control, pagos (F.931, sindicato, sueldos), detección de esos pagos
// en el extracto del banco y lectura del F.931 de ARCA para compararlo con lo calculado.
import { supabase, type SueldoLiquidacion } from './supabase';
import { conceptoRecibo, periodoLabel, round2, type Params } from './engine';

export type ClavePago = 'f931' | 'sindicato';
export const conceptoPago = (clave: ClavePago, periodo: string) => `${clave === 'f931' ? 'Pago F.931' : 'Pago SUTERH y FATERYH'} ${periodoLabel(periodo)}`;

export type Cargas = {
  empleados: number; masa: number;
  aportesSS: number; aportesOS: number; contribSS: number; contribOS: number; art: number;
  f931: number; sindicato: number; fal: number;
};
/** Importes de control de un período, con los porcentajes de Parámetros. */
export function importesCargas(liqs: { bruto: number; tipo?: string | null }[], params: Params): Cargas {
  // Un empleado con recibo de aguinaldo aparte tiene dos recibos en el mes: se cuenta una sola vez
  const mensuales = liqs.filter((l) => l.tipo !== 'sac').length || liqs.length;
  const p = (k: string) => Number(params[k]) || 0;
  const masa = round2(liqs.reduce((a, l) => a + Number(l.bruto), 0));
  const de = (pct: number) => round2(masa * pct / 100);
  const c = {
    empleados: mensuales, masa,
    aportesSS: de(p('ap_jubilacion') + p('ap_ley19032')), aportesOS: de(p('ap_obra_social')),
    contribSS: de(p('co_sipa') + p('co_ley19032')), contribOS: de(p('co_obra_social')),
    art: round2(de(p('co_art_pct')) + p('co_art_fijo') * liqs.filter((l) => l.tipo !== 'sac').length),
    sindicato: de(p('ap_sindicato') + p('ap_fateryh') + p('ap_fmvdd') + p('ap_seguro_vida') + p('co_fateryh')), fal: de(p('co_fal')),
  };
  return { ...c, f931: round2(c.aportesSS + c.aportesOS + c.contribSS + c.contribOS + c.art) };
}

/** Registra la salida de plata de un pago de cargas (no crea gasto: el costo ya entró a la expensa al pagar los sueldos). */
export async function registrarPagoCargas(o: { consorcioId: string; cuentaId: string | null; clave: ClavePago; periodo: string; fecha: string; monto: number; conciliado?: boolean }) {
  const { data, error } = await supabase.from('movimientos').insert({
    consorcio_id: o.consorcioId, cuenta_id: o.cuentaId, fecha: o.fecha, tipo: 'egreso', concepto: conceptoPago(o.clave, o.periodo), monto: round2(o.monto), origen: 'sueldo', origen_id: null,
    ...(o.conciliado ? { conciliado: true, fecha_conciliado: new Date().toISOString().slice(0, 10) } : {}),
  }).select('id').single();
  if (error) throw new Error(error.message);
  return (data as { id: string }).id;
}

/** Paga un recibo confirmado: gasto en la expensa por el costo total y salida de caja por el neto. Devuelve el movimiento. */
export async function pagarSueldo(l: SueldoLiquidacion, o: { fecha: string; cuentaId: string | null; conciliado?: boolean }) {
  const { data: rubros } = await supabase.from('rubros').select('id, nombre');
  const rubro = ((rubros as { id: string; nombre: string }[]) || []).find((r) => r.nombre.toLowerCase().includes('sueldo'));
  const { data: gasto, error } = await supabase.from('gastos').insert({
    consorcio_id: l.consorcio_id, descripcion: `${conceptoRecibo(l, l.empleados?.nombre || '', periodoLabel(l.periodo))} (c/cargas sociales)`,
    rubro_id: rubro?.id || null, categoria: 'A', monto: Number(l.costo_total), fecha: o.fecha, pagado: true, fecha_pago: o.fecha,
  }).select('id').single();
  if (error) throw new Error(error.message);
  await supabase.from('sueldo_liquidaciones').update({ estado: 'pagada', gasto_id: (gasto as { id: string }).id, fecha_pago: o.fecha }).eq('id', l.id);
  const { data: mov, error: eMov } = await supabase.from('movimientos').insert({
    consorcio_id: l.consorcio_id, cuenta_id: o.cuentaId, fecha: o.fecha, tipo: 'egreso', concepto: conceptoRecibo(l, l.empleados?.nombre || '', periodoLabel(l.periodo)), monto: Number(l.neto), origen: 'sueldo', origen_id: l.id,
    ...(o.conciliado ? { conciliado: true, fecha_conciliado: new Date().toISOString().slice(0, 10) } : {}),
  }).select('id').single();
  if (eMov) throw new Error(eMov.message);
  return (mov as { id: string }).id;
}

// ------------------------------------------------------------------ Detección en el extracto del banco
export type Deteccion =
  | { lineaId: string; tipo: 'sueldo'; titulo: string; detalle: string; liq: SueldoLiquidacion }
  | { lineaId: string; tipo: ClavePago; titulo: string; detalle: string; periodo: string; estimado: number };

const sinAcentos = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const ES_931 = /\b(afip|arca|vep|931|suss|seg(uridad)?\.? ?social)\b/;
const ES_SINDICATO = /suterh|fateryh|sindic/;

/**
 * Busca entre los débitos del extracto los pagos de sueldos y cargas que el sistema todavía no tiene registrados.
 *  - Sueldo: el importe coincide (± $1) con el neto de un recibo confirmado y sin pagar.
 *  - F.931 / sindicato: la descripción lo nombra, o el importe coincide con el calculado; y ese período no tiene el pago registrado.
 */
export function detectarPagos(
  lineas: { id: string; fecha: string; descripcion: string; monto: number }[],
  liqs: SueldoLiquidacion[], params: Params, conceptosPagados: Set<string>,
): Deteccion[] {
  const out: Deteccion[] = []; const usados = new Set<string>();
  const debitos = lineas.filter((l) => l.monto < 0);
  // Sueldos
  const porPagar = liqs.filter((l) => l.estado === 'liquidada' && !l.gasto_id);
  for (const liq of porPagar) {
    const l = debitos.find((x) => !usados.has(x.id) && Math.abs(Math.abs(x.monto) - Number(liq.neto)) <= 1 && x.fecha.slice(0, 7) >= liq.periodo);
    if (!l) continue;
    usados.add(l.id);
    out.push({ lineaId: l.id, tipo: 'sueldo', liq, titulo: `Sueldo de ${liq.empleados?.nombre || 'empleado'} · ${periodoLabel(liq.periodo)}`, detalle: 'El importe coincide con el neto del recibo confirmado.' });
  }
  // Cargas: por período con recibos confirmados o pagados, del más viejo al más nuevo
  const periodos = [...new Set(liqs.filter((l) => l.estado !== 'preliquidada').map((l) => l.periodo))].sort();
  for (const periodo of periodos) {
    const c = importesCargas(liqs.filter((l) => l.periodo === periodo && l.estado !== 'preliquidada'), params);
    for (const [clave, estimado, re] of [['f931', c.f931, ES_931], ['sindicato', c.sindicato, ES_SINDICATO]] as [ClavePago, number, RegExp][]) {
      if (estimado <= 0 || conceptosPagados.has(conceptoPago(clave, periodo))) continue;
      const candidatas = debitos.filter((x) => !usados.has(x.id) && x.fecha.slice(0, 7) > periodo);
      const cerca = (x: { monto: number }, pct: number) => Math.abs(Math.abs(x.monto) - estimado) <= Math.max(1, estimado * pct / 100);
      // 1º importe exacto; 2º la descripción lo nombra y el importe está dentro del 20% (los porcentajes pueden estar desactualizados)
      const l = candidatas.find((x) => cerca(x, 0)) || candidatas.find((x) => re.test(sinAcentos(x.descripcion)) && cerca(x, 20));
      if (!l) continue;
      usados.add(l.id);
      const exacto = cerca(l, 0);
      out.push({ lineaId: l.id, tipo: clave, periodo, estimado, titulo: `${clave === 'f931' ? 'F.931' : 'SUTERH y FATERYH'} · ${periodoLabel(periodo)}`,
        detalle: exacto ? 'El importe coincide con el calculado.' : `El banco lo nombra y el importe es parecido al calculado (${estimado.toLocaleString('es-AR', { style: 'currency', currency: 'ARS' })}). Se registra el importe del banco.` });
    }
  }
  return out;
}

// ------------------------------------------------------------------ Lectura del F.931 de ARCA
export type F931Leido = { empleados: number | null; masa: number | null; aportesSS: number | null; contribSS: number | null; aportesOS: number | null; contribOS: number | null; art: number | null; fal: number | null };

const aNumero = (s: string) => { const n = parseFloat(s.replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
/** Primer importe (formato 1.234,56) que aparece hasta 90 caracteres después de alguna de las etiquetas. */
function importeTras(texto: string, etiquetas: RegExp[]): number | null {
  for (const re of etiquetas) {
    const m = new RegExp(`${re.source}[^\\d\\n]{0,90}?(-?\\d{1,3}(?:\\.\\d{3})*,\\d{2})`, 'i').exec(texto);
    if (m) return aNumero(m[1]);
  }
  return null;
}
/**
 * Lee los importes de un F.931 (declaración jurada o acuse) a partir de su texto. Los formularios cambian de versión:
 * lo que no se reconoce queda vacío para completarlo a mano, nunca se inventa.
 */
export function leerF931(textoPdf: string): F931Leido {
  const t = textoPdf.replace(/[ \t]+/g, ' ');
  const emp = /Empleados en n[oó]mina[^\d\n]{0,20}(\d{1,4})/i.exec(t);
  return {
    empleados: emp ? Number(emp[1]) : null,
    masa: importeTras(t, [/Suma de Rem(?:uneraciones|\.)? ?1/, /Remuneraci[oó]n(?:es)? total(?:es)?/]),
    aportesSS: importeTras(t, [/\b301\b[^\d\n]{0,6}Aportes de Seguridad Social/, /Aportes de Seguridad Social a pagar/, /\b301\b/]),
    contribSS: importeTras(t, [/\b351\b[^\d\n]{0,6}Contribuciones de Seguridad Social/, /Contribuciones de Seguridad Social a pagar/, /\b351\b/]),
    aportesOS: importeTras(t, [/\b302\b[^\d\n]{0,6}Aportes de Obra Social/, /Aportes de Obra Social a pagar/, /\b302\b/]),
    contribOS: importeTras(t, [/\b352\b[^\d\n]{0,6}Contribuciones de Obra Social/, /Contribuciones de Obra Social a pagar/, /\b352\b/]),
    art: importeTras(t, [/\b312\b[^\d\n]{0,6}L\.? ?R\.? ?T\.?/, /L\.R\.T\.? a pagar/, /\b312\b/]),
    fal: importeTras(t, [/Fondo de Asistencia Laboral/, /\bF\.? ?A\.? ?L\.?\b/]),
  };
}
