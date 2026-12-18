/*
  Motor de negocio: liquidación de expensas, cuenta corriente, cobranza y sueldos.

  Reglas implementadas:
  - Prorrateo: cada gasto tiene categoría A/B/C/D; el total de cada categoría se distribuye
    entre las UF según su coeficiente (%) de esa categoría.
  - Saldo anterior: deuda (o saldo a favor) de la UF al momento de liquidar
    = Σ cupones anteriores − Σ pagos registrados.
  - Intereses de mora: % mensual (config. del consorcio) sobre el saldo vencido positivo.
  - 2º vencimiento: total × (1 + recargo%) sólo sobre los gastos del período (el saldo
    anterior ya trae su interés).
  - Estado del cupón: pagado si lo cobrado cubre el total (con tolerancia $1), parcial si hay
    cobros menores, pendiente si no hay cobros.
*/

import { supabase, type AjusteUnidad, type Consorcio, type Cupon, type Gasto, type Unidad, type Empleado, type Parametro, type Proveedor, type ReciboLinea, type ConceptoExtra } from './supabase';

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export const fmtMoney = (n: number | null | undefined) =>
  new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 2 }).format(n || 0);

export const fmtMoney0 = (n: number | null | undefined) =>
  new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 0 }).format(n || 0);

export const fmtPct = (n: number) => `${new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 }).format(n)} %`;

export const fmtDate = (d: string | null | undefined) => {
  if (!d) return '—';
  const [y, m, day] = d.slice(0, 10).split('-');
  return `${day}/${m}/${y}`;
};

export const hoyISO = () => new Date().toISOString().slice(0, 10);

export const periodoActual = () => new Date().toISOString().slice(0, 7); // YYYY-MM

export const periodoLabel = (p: string) => {
  const meses = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
  const [y, m] = p.split('-').map(Number);
  return `${meses[(m || 1) - 1]} ${y}`;
};

export const periodoSiguiente = (p: string) => {
  const [y, m] = p.split('-').map(Number);
  const d = new Date(y, m, 1); // mes siguiente (m es 1-based → index m = mes+1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

export const CATEGORIAS: { key: 'A' | 'B' | 'C' | 'D'; label: string; coef: 'coef_a' | 'coef_b' | 'coef_c' | 'coef_d' }[] = [
  { key: 'A', label: 'A · Expensas ordinarias', coef: 'coef_a' },
  { key: 'B', label: 'B · Cocheras', coef: 'coef_b' },
  { key: 'C', label: 'C · Cuota extraordinaria', coef: 'coef_c' },
  { key: 'D', label: 'D · Gastos particulares', coef: 'coef_d' },
];

// ==================== Cuenta corriente ====================

export type SaldoUnidad = {
  unidad_id: string;
  totalCupones: number;   // deuda generada (cupones de liquidaciones cerradas/enviadas)
  totalPagado: number;
  saldo: number;          // >0 deuda, <0 a favor
};

/** Saldos de todas las UF de un consorcio, opcionalmente excluyendo una liquidación (la que se está generando). */
export async function saldosPorUnidad(consorcioId: string, excluirLiquidacionId?: string): Promise<Map<string, SaldoUnidad>> {
  const [cuponesRes, pagosRes] = await Promise.all([
    supabase.from('cupones').select('unidad_id, total, saldo_anterior, liquidacion_id, liquidaciones!inner(estado, periodo)').eq('consorcio_id', consorcioId),
    supabase.from('pagos').select('unidad_id, monto').eq('consorcio_id', consorcioId),
  ]);
  const map = new Map<string, SaldoUnidad>();
  const get = (id: string) => {
    let s = map.get(id);
    if (!s) { s = { unidad_id: id, totalCupones: 0, totalPagado: 0, saldo: 0 }; map.set(id, s); }
    return s;
  };
  // Cada cupón ya trae adentro el saldo anterior: para no contar dos veces la deuda arrastrada, del primer cupón de cada
  // unidad se toma el total completo (trae el saldo de arranque) y de los siguientes sólo lo nuevo del período.
  type FilaCupon = { unidad_id: string; total: number; saldo_anterior: number; liquidacion_id: string; liquidaciones: { estado: string; periodo: string } };
  const cerrados = ((cuponesRes.data || []) as unknown as FilaCupon[])
    .filter((c) => c.liquidaciones.estado !== 'abierta' && !(excluirLiquidacionId && c.liquidacion_id === excluirLiquidacionId))
    .sort((x, y) => x.liquidaciones.periodo.localeCompare(y.liquidaciones.periodo));
  const conPrimero = new Set<string>();
  for (const c of cerrados) {
    const primero = !conPrimero.has(c.unidad_id); conPrimero.add(c.unidad_id);
    get(c.unidad_id).totalCupones += primero ? Number(c.total) : Number(c.total) - Number(c.saldo_anterior);
  }
  for (const p of (pagosRes.data || []) as { unidad_id: string; monto: number }[]) {
    get(p.unidad_id).totalPagado += Number(p.monto);
  }
  for (const s of map.values()) s.saldo = round2(s.totalCupones - s.totalPagado);
  return map;
}

// ==================== Liquidación ====================

export type ResultadoLiquidacion = {
  cupones: number;
  totalGastos: number;
  totalDistribuido: number;
  advertencias: string[];
};

/** Valida que los coeficientes de una categoría sumen ~100 (si hay gastos en esa categoría). */
export function validarCoeficientes(unidades: Unidad[], gastos: Gasto[]): string[] {
  const adv: string[] = [];
  for (const cat of CATEGORIAS) {
    const totalCat = gastos.reduce((a, g) => a + Number(g[`monto_${cat.key.toLowerCase()}` as 'monto_a']), 0);
    if (totalCat <= 0) continue;
    const sumCoef = unidades.filter((u) => u.activo).reduce((a, u) => a + Number(u[cat.coef]), 0);
    if (Math.abs(sumCoef - 100) > 0.05) {
      adv.push(`Los coeficientes de la categoría ${cat.key} suman ${sumCoef.toFixed(2)}% (deberían sumar 100%). La distribución quedará desbalanceada.`);
    }
  }
  return adv;
}

/**
 * Genera (o regenera) los cupones de una liquidación ABIERTA:
 * prorratea los gastos vinculados por categoría, arrastra saldo anterior y calcula intereses.
 */
/** Redondeo del cupón según configuración del consorcio (hacia arriba, como hace Octavo). */
export function redondear(monto: number, modo: string | null | undefined) {
  const m = modo === 'unidad' ? 1 : modo === 'decena' ? 10 : modo === 'centena' ? 100 : 0;
  return m ? Math.ceil(monto / m) * m : monto;
}

/** Corre un vencimiento que cae sábado o domingo según la configuración. */
export function ajustarVencimiento(fecha: string, modo: string | null | undefined) {
  if (!modo || modo === 'no_modificar') return fecha;
  const d = new Date(`${fecha}T12:00:00`);
  const paso = modo === 'anterior_habil' ? -1 : 1;
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + paso);
  return d.toISOString().slice(0, 10);
}

/** Importe con signo que un ajuste suma al cupón. Las quitas se calculan sobre la deuda e intereses del momento. */
export function importeAjuste(a: AjusteUnidad, saldoAnterior: number, intereses: number): number {
  const m = Math.abs(Number(a.monto) || 0);
  if (a.tipo === 'descuento') return -m;
  if (a.tipo === 'quita_intereses') return -round2(m > 0 ? Math.min(m, intereses) : intereses);
  if (a.tipo === 'quita_deuda') { const tope = round2(Math.max(0, saldoAnterior) + intereses); return -round2(m > 0 ? Math.min(m, tope) : tope); }
  return m; // cargo, multa, reserva, plan
}

export async function generarCupones(liquidacionId: string): Promise<ResultadoLiquidacion> {
  const { data: liq, error: liqErr } = await supabase
    .from('liquidaciones').select('*, consorcios(*)').eq('id', liquidacionId).single();
  if (liqErr || !liq) throw new Error('No se encontró la liquidación.');
  if (liq.estado !== 'abierta') throw new Error('Sólo se pueden generar cupones de una liquidación abierta. Reabrila primero.');

  const consorcio = liq.consorcios as Consorcio;
  const [{ data: unidades }, { data: gastos }] = await Promise.all([
    supabase.from('unidades').select('*').eq('consorcio_id', liq.consorcio_id).eq('activo', true).order('uf'),
    supabase.from('gastos').select('*').eq('liquidacion_id', liquidacionId),
  ]);
  if (!unidades || unidades.length === 0) throw new Error('El consorcio no tiene unidades activas cargadas.');

  const gs = (gastos || []) as Gasto[];
  const us = unidades as Unidad[];
  const advertencias = validarCoeficientes(us, gs);

  const totalPorCat: Record<string, number> = { A: 0, B: 0, C: 0, D: 0 };
  for (const g of gs) { totalPorCat.A += Number(g.monto_a); totalPorCat.B += Number(g.monto_b); totalPorCat.C += Number(g.monto_c); totalPorCat.D += Number(g.monto_d); }
  const totalGastos = round2(totalPorCat.A + totalPorCat.B + totalPorCat.C + totalPorCat.D);

  const recargoPct = Number(consorcio.recargo_2do_venc_pct) || 0;
  const interesPct = Number(consorcio.interes_mora_mensual_pct) || 0;
  const saldos = await saldosPorUnidad(liq.consorcio_id, liquidacionId);
  // Ajustes por unidad: los de esta expensa y los pendientes (sin expensa asignada todavía)
  const { data: ajData } = await supabase.from('ajustes_unidad').select('*').eq('consorcio_id', liq.consorcio_id).or(`liquidacion_id.eq.${liquidacionId},liquidacion_id.is.null`);
  const ajustes = (ajData || []) as AjusteUnidad[];
  const aplicados: { id: string; monto_aplicado: number }[] = [];

  const filas = us.map((u) => {
    const monto_a = round2(totalPorCat.A * Number(u.coef_a) / 100);
    const monto_b = round2(totalPorCat.B * Number(u.coef_b) / 100);
    const monto_c = round2(totalPorCat.C * Number(u.coef_c) / 100);
    const monto_d = round2(totalPorCat.D * Number(u.coef_d) / 100);
    const saldo_anterior = round2(saldos.get(u.id)?.saldo || 0);
    // Interés por mora + monto fijo a deudores (gastos administrativos del reclamo), sólo si debe
    const intereses = saldo_anterior > 0 ? round2(saldo_anterior * interesPct / 100 + Number(consorcio.monto_fijo_deudores || 0)) : 0;
    const gastosPeriodo = round2(monto_a + monto_b + monto_c + monto_d);
    let otros = 0;
    for (const a of ajustes.filter((x) => x.unidad_id === u.id)) {
      const m = importeAjuste(a, saldo_anterior, intereses);
      aplicados.push({ id: a.id, monto_aplicado: m }); otros = round2(otros + m);
    }
    const total = redondear(round2(gastosPeriodo + saldo_anterior + intereses + otros), consorcio.redondeo);
    const total_2do_venc = redondear(round2(gastosPeriodo * (1 + recargoPct / 100) + saldo_anterior + intereses + otros), consorcio.redondeo);
    return {
      liquidacion_id: liquidacionId, consorcio_id: liq.consorcio_id, unidad_id: u.id,
      monto_a, monto_b, monto_c, monto_d, saldo_anterior, intereses, otros, total, total_2do_venc,
      estado: 'pendiente' as const,
    };
  });

  // Regenerar: borrar cupones previos de esta liquidación e insertar los nuevos
  const { error: delErr } = await supabase.from('cupones').delete().eq('liquidacion_id', liquidacionId);
  if (delErr) throw new Error(`No se pudieron limpiar los cupones anteriores: ${delErr.message}`);
  const { error: insErr } = await supabase.from('cupones').insert(filas);
  if (insErr) throw new Error(`No se pudieron generar los cupones: ${insErr.message}`);

  for (const a of aplicados) await supabase.from('ajustes_unidad').update({ monto_aplicado: a.monto_aplicado }).eq('id', a.id);
  const totalDistribuido = round2(filas.reduce((a, f) => a + f.total, 0));
  const { error: updErr } = await supabase.from('liquidaciones').update({
    total_gastos: totalGastos,
    total_distribuido: totalDistribuido,
    recargo_2do_venc_pct: recargoPct,
    interes_mora_pct: interesPct,
  }).eq('id', liquidacionId);
  if (updErr) throw new Error(updErr.message);

  return { cupones: filas.length, totalGastos, totalDistribuido, advertencias };
}

/** Cierra una liquidación (genera cupones si faltan y congela el período). */
export async function cerrarLiquidacion(liquidacionId: string, usuario: string): Promise<ResultadoLiquidacion> {
  const res = await generarCupones(liquidacionId);
  // Los ajustes pendientes quedan atados a esta expensa (no vuelven a entrar en la siguiente)
  const { data: l } = await supabase.from('liquidaciones').select('consorcio_id').eq('id', liquidacionId).single();
  if (l) await supabase.from('ajustes_unidad').update({ liquidacion_id: liquidacionId }).eq('consorcio_id', l.consorcio_id).is('liquidacion_id', null);
  const { error } = await supabase.from('liquidaciones').update({
    estado: 'cerrada', cerrada_por: usuario, cerrada_at: new Date().toISOString(),
  }).eq('id', liquidacionId);
  if (error) throw new Error(error.message);
  return res;
}

/** Reabre una liquidación cerrada (si no está enviada o si se confirma). Los cupones se regeneran al volver a cerrar. */
export async function reabrirLiquidacion(liquidacionId: string) {
  const { count } = await supabase.from('pagos').select('id', { count: 'exact', head: true })
    .in('cupon_id', (await supabase.from('cupones').select('id').eq('liquidacion_id', liquidacionId)).data?.map((c) => c.id) || ['00000000-0000-0000-0000-000000000000']);
  const { error } = await supabase.from('liquidaciones').update({ estado: 'abierta', enviada_at: null }).eq('id', liquidacionId);
  if (error) throw new Error(error.message);
  return { pagosImputados: count || 0 };
}

// ==================== Cobranza ====================

export type MontoEsperado = { monto: number; vencimiento: '1ro' | '2do' | 'vencido' };

/** Cuánto corresponde cobrar hoy por un cupón según la fecha (1º o 2º vencimiento). */
export function montoEsperado(cupon: Cupon, fv1: string | null, fv2: string | null, hoy = hoyISO()): MontoEsperado {
  if (fv1 && hoy <= fv1) return { monto: cupon.total, vencimiento: '1ro' };
  if (fv2 && hoy <= fv2) return { monto: cupon.total_2do_venc, vencimiento: '2do' };
  return { monto: cupon.total_2do_venc, vencimiento: 'vencido' };
}

/** Cuenta predeterminada del consorcio (si no hay, la primera activa). Ahí caen los cobros/pagos sin cuenta indicada. */
export async function cuentaPredeterminada(consorcioId: string): Promise<string | null> {
  const { data } = await supabase.from('cuentas').select('id, predeterminada').eq('consorcio_id', consorcioId).eq('activa', true)
    .order('predeterminada', { ascending: false }).order('created_at').limit(1);
  return data?.[0]?.id ?? null;
}

/** Registra un pago, actualiza el estado del cupón y genera el movimiento de caja (ingreso). */
export async function registrarPago(params: {
  consorcio_id: string; unidad_id: string; cupon_id: string | null;
  fecha: string; monto: number; metodo: string; comprobante?: string; observaciones?: string;
  cuenta_id?: string | null; registrado_por?: string;
}) {
  const { cuenta_id, ...pago } = params;
  const { data: inserted, error } = await supabase.from('pagos').insert({
    ...pago, comprobante: pago.comprobante || null, observaciones: pago.observaciones || null,
    registrado_por: pago.registrado_por || null,
  }).select().single();
  if (error) throw new Error(error.message);

  if (params.cupon_id) await actualizarEstadoCupon(params.cupon_id);

  // Movimiento de caja automático
  const { data: unidad } = await supabase.from('unidades').select('uf, depto').eq('id', params.unidad_id).single();
  await supabase.from('movimientos').insert({
    consorcio_id: params.consorcio_id, cuenta_id: cuenta_id || await cuentaPredeterminada(params.consorcio_id), fecha: params.fecha,
    tipo: 'ingreso', concepto: `Cobranza expensas UF ${unidad?.uf ?? ''} ${unidad?.depto ?? ''}`.trim(),
    monto: params.monto, origen: 'pago', origen_id: inserted.id,
  });
  return inserted;
}

export async function eliminarPago(pagoId: string) {
  const { data: pago } = await supabase.from('pagos').select('cupon_id').eq('id', pagoId).single();
  await supabase.from('movimientos').delete().eq('origen', 'pago').eq('origen_id', pagoId);
  const { error } = await supabase.from('pagos').delete().eq('id', pagoId);
  if (error) throw new Error(error.message);
  if (pago?.cupon_id) await actualizarEstadoCupon(pago.cupon_id);
}

export async function actualizarEstadoCupon(cuponId: string) {
  const [{ data: cupon }, { data: pagos }] = await Promise.all([
    supabase.from('cupones').select('total').eq('id', cuponId).single(),
    supabase.from('pagos').select('monto').eq('cupon_id', cuponId),
  ]);
  if (!cupon) return;
  const cobrado = (pagos || []).reduce((a, p) => a + Number(p.monto), 0);
  const estado = cobrado <= 0 ? 'pendiente' : cobrado + 1 >= Number(cupon.total) ? 'pagado' : 'parcial';
  await supabase.from('cupones').update({ estado }).eq('id', cuponId);
}

// ==================== Órdenes de pago ====================

/** Marca una OP como pagada: marca los gastos vinculados como pagados y genera el egreso en caja. */
export async function pagarOrdenPago(opId: string, cuentaId: string | null, retenciones: RetencionPropuesta[] = [], fecha = hoyISO()) {
  const { data: op, error } = await supabase.from('ordenes_pago').select('*, proveedores(nombre)').eq('id', opId).single();
  if (error || !op) throw new Error('No se encontró la orden de pago.');
  if (op.estado === 'pagada') throw new Error('La orden ya está pagada.');
  const totalRet = round2(retenciones.reduce((a, r) => a + r.monto, 0));
  const neto = round2(Number(op.monto) - totalRet);
  const nombreProv = (op.proveedores as { nombre?: string } | null)?.nombre || 'Proveedor';
  await supabase.from('gastos').update({ pagado: true, fecha_pago: fecha }).eq('orden_pago_id', opId);
  // Egreso de caja por el neto (lo retenido sale cuando se deposita la retención)
  await supabase.from('movimientos').insert({
    consorcio_id: op.consorcio_id, cuenta_id: cuentaId || await cuentaPredeterminada(op.consorcio_id), fecha, tipo: 'egreso',
    concepto: `OP #${op.numero} — ${nombreProv}${totalRet ? ` (neto de retenciones ${fmtMoney(totalRet)})` : ''}`,
    monto: neto, origen: 'orden_pago', origen_id: op.id,
  });
  if (retenciones.length) {
    const { error: rErr } = await supabase.from('retenciones').insert(retenciones.map((r) => ({
      consorcio_id: op.consorcio_id, proveedor_id: op.proveedor_id, orden_pago_id: op.id, tipo: r.tipo,
      base: r.base, alicuota: r.alicuota, monto: r.monto, fecha, estado: 'pendiente',
    })));
    if (rErr) throw new Error(`Retenciones: ${rErr.message}`);
  }
  const { error: updErr } = await supabase.from('ordenes_pago').update({ estado: 'pagada', retenciones_total: totalRet, neto_pagado: neto, fecha_pago: fecha }).eq('id', opId);
  if (updErr) throw new Error(updErr.message);
}

// ==================== Parámetros ====================

export type Params = Record<string, number>;
let _params: Params | null = null;
/** Parámetros (aportes, contribuciones, convenio, retenciones) de la tabla `parametros`. Se cachean por sesión. */
export async function cargarParametros(force = false): Promise<Params> {
  if (_params && !force) return _params;
  // Los parámetros son por administración (mis_parametros). Si esa función todavía no está instalada, se usan los generales.
  let { data } = await supabase.rpc('mis_parametros');
  if (!data) ({ data } = await supabase.from('parametros').select('*'));
  _params = {};
  for (const p of (data as Parametro[]) || []) _params[p.clave] = Number(p.valor);
  return _params;
}
export const invalidarParametros = () => { _params = null; };
const P = (p: Params, k: string, def = 0) => (k in p ? p[k] : def);

// ==================== Sueldos ====================

export const aniosAntiguedad = (fechaIngreso: string | null, hasta = hoyISO()) =>
  fechaIngreso ? Math.max(0, Math.floor((new Date(hasta).getTime() - new Date(fechaIngreso).getTime()) / (365.25 * 24 * 3600 * 1000))) : 0;

/** Días de vacaciones por antigüedad (LCT art. 150): 14 / 21 / 28 / 35. */
export const diasVacaciones = (anios: number) => (anios < 5 ? 14 : anios < 10 ? 21 : anios < 20 ? 28 : 35);

export type NovedadesSueldo = {
  basico?: number;          // si viene, pisa el del empleado/escala
  adicionales?: number;     // adicionales remunerativos manuales
  no_remunerativo?: number;
  horas_50?: number; horas_100?: number;
  sac?: boolean | number;   // true = calcular (50% de la mejor remuneración del semestre, proporcional si ingresó en el semestre), número = monto fijo
  mejor_semestre?: number;  // mayor remuneración mensual (sin SAC) de los meses anteriores del mismo semestre; si falta se usa la de este mes
  dias_vacaciones?: number; // plus vacacional por esos días
  descuentos?: number;      // otros descuentos (adelantos, embargos)
  periodo?: string;         // YYYY-MM (para la antigüedad al cierre)
  conceptos?: ConceptoExtra[];   // conceptos con nombre propio; si no viene, los fijos del empleado
  dias_trabajados?: number;      // mes incompleto: 1 a 29 días sobre 30 (alta, baja, licencia sin goce)
  bonif_anual?: number | boolean; // bonificación anual de encargados (Res. 1934/2015): true = % del básico, o un importe
};

/**
 * Recibo completo según parámetros:
 *  remunerativo = básico + antigüedad + adicionales de convenio + adicionales manuales + horas extras + SAC + plus vacacional
 *  aportes      = remunerativo × Σ aportes (jubilación, PAMI, obra social, sindicato, FATERYH)
 *  neto         = remunerativo − aportes + no remunerativo − otros descuentos
 *  contribuciones = remunerativo × Σ contribuciones + ART fijo + seguro de vida
 *  costo total  = remunerativo + no remunerativo + contribuciones
 */
/** Semestre del SAC al que pertenece un período "YYYY-MM": primer y último período del semestre. */
export const semestreDe = (periodo: string): [string, string] => { const [y, m] = periodo.split('-').map(Number); return m <= 6 ? [`${y}-01`, `${y}-06`] : [`${y}-07`, `${y}-12`]; };
/** Parte del semestre trabajada (1 si ya estaba al empezar el semestre). */
export function proporcionSac(fechaIngreso: string | null, periodo?: string): { factor: number; texto: string } {
  if (!fechaIngreso || !periodo) return { factor: 1, texto: '' };
  const [y, m] = periodo.split('-').map(Number);
  const ini = Date.UTC(y, m <= 6 ? 0 : 6, 1), fin = Date.UTC(y, m <= 6 ? 6 : 12, 0), ing = new Date(`${fechaIngreso.slice(0, 10)}T00:00:00Z`).getTime();
  if (!(ing > ini && ing <= fin)) return { factor: 1, texto: '' };
  const dias = Math.round((fin - ing) / 86400000) + 1, total = Math.round((fin - ini) / 86400000) + 1;
  return { factor: dias / total, texto: ` × ${dias}/${total} días trabajados` };
}

export function calcularSueldoCompleto(e: Empleado, p: Params, n: NovedadesSueldo = {}, basicoEscala?: number) {
  const hasta = n.periodo ? `${n.periodo}-28` : hoyISO();
  // Mes incompleto: básico, antigüedad y adicionales de convenio se pagan en proporción a los días trabajados (sobre 30)
  const dias = Math.round(Number(n.dias_trabajados || 0)); const parcial = dias >= 1 && dias <= 29;
  const prop = parcial ? dias / 30 : 1; const txtDias = parcial ? `${dias}/30 días` : '';
  const basicoMes = round2(n.basico ?? (e.usar_escala && basicoEscala ? basicoEscala : Number(e.sueldo_basico) || 0));
  const basico = round2(basicoMes * prop);
  const anios = aniosAntiguedad(e.antiguedad_fecha, hasta);
  const antiguedadMes = round2(basicoMes * (P(p, 'cv_antiguedad_pct', 1) / 100) * anios);
  const antiguedad = round2(antiguedadMes * prop);
  const lineas: ReciboLinea[] = [
    { concepto: 'Sueldo básico', tipo: 'rem', monto: basico, detalle: [e.categoria, txtDias].filter(Boolean).join(' · ') || undefined },
  ];
  if (antiguedad) lineas.push({ concepto: 'Antigüedad', tipo: 'rem', monto: antiguedad, detalle: `${anios} año${anios === 1 ? '' : 's'} × ${P(p, 'cv_antiguedad_pct', 1)}%${txtDias ? ` · ${txtDias}` : ''}` });
  let adicConvenio = 0;
  const adic: [boolean, string, string][] = [[e.adic_titulo, 'cv_adic_titulo', 'Adicional título'], [e.adic_vidrios, 'cv_adic_vidrios', 'Limpieza de vidrios'], [e.adic_residuos, 'cv_adic_residuos', 'Retiro de residuos'], [e.adic_jardin, 'cv_adic_jardin', 'Jardín']];
  for (const [flag, clave, nombre] of adic) if (flag && P(p, clave)) { const m = round2(P(p, clave) * prop); adicConvenio = round2(adicConvenio + m); lineas.push({ concepto: nombre, tipo: 'rem', monto: m, detalle: txtDias || undefined }); }
  // Conceptos con nombre propio: los de este recibo o, si no se indican, los fijos del empleado
  const conceptos = limpiarConceptos(n.conceptos ?? e.conceptos);
  const extra = (t: ConceptoExtra['tipo']) => round2(conceptos.filter((c) => c.tipo === t).reduce((a, c) => a + c.monto, 0));
  const adicionales = round2((n.adicionales || 0) + extra('rem'));
  if (n.adicionales) lineas.push({ concepto: 'Adicionales', tipo: 'rem', monto: round2(n.adicionales) });
  for (const c of conceptos) if (c.tipo === 'rem') lineas.push({ concepto: c.concepto, tipo: 'rem', monto: c.monto });
  const valorHora = (basicoMes + antiguedadMes) / (P(p, 'cv_horas_mes', 200) || 200);
  const h50 = Number(n.horas_50 || 0), h100 = Number(n.horas_100 || 0);
  const horasExtras = round2(valorHora * 1.5 * h50 + valorHora * 2 * h100);
  if (h50) lineas.push({ concepto: 'Horas extras 50%', tipo: 'rem', monto: round2(valorHora * 1.5 * h50), detalle: `${h50} hs × ${fmtMoney(round2(valorHora * 1.5))}` });
  if (h100) lineas.push({ concepto: 'Horas extras 100%', tipo: 'rem', monto: round2(valorHora * 2 * h100), detalle: `${h100} hs × ${fmtMoney(round2(valorHora * 2))}` });
  const baseMensual = round2(basico + antiguedad + adicConvenio + adicionales + horasExtras);
  const diasVac = Number(n.dias_vacaciones || 0);
  const vacaciones = diasVac ? round2((baseMensual / 25 - baseMensual / 30) * diasVac) : 0;
  if (vacaciones) lineas.push({ concepto: 'Plus vacacional', tipo: 'rem', monto: vacaciones, detalle: `${diasVac} días` });
  // SAC: 50% de la mejor remuneración mensual del semestre; si ingresó dentro del semestre, proporcional a los días trabajados
  const mejorRem = Math.max(round2(baseMensual + vacaciones), round2(n.mejor_semestre || 0));
  const propSac = proporcionSac(e.antiguedad_fecha, n.periodo);
  const sac = typeof n.sac === 'number' ? round2(n.sac) : n.sac ? round2(mejorRem / 2 * propSac.factor) : 0;
  if (sac) lineas.push({ concepto: 'SAC (aguinaldo)', tipo: 'rem', monto: sac, detalle: typeof n.sac === 'number' ? undefined : `50% de la mejor remuneración del semestre (${fmtMoney(mejorRem)})${propSac.texto}` });
  // Bonificación anual de encargados (Res. S.T. 1934/2015): % del básico, se paga con el aguinaldo. No forma parte de la base del SAC.
  const pctBonif = P(p, 'cv_bonif_anual_pct', 20);
  const bonif = typeof n.bonif_anual === 'number' ? round2(n.bonif_anual) : n.bonif_anual ? round2(basicoMes * pctBonif / 100) : 0;
  if (bonif > 0) lineas.push({ concepto: `${BONIF_ANUAL} (Res. 1934/2015)`, tipo: 'rem', monto: bonif, detalle: typeof n.bonif_anual === 'number' ? undefined : `${pctBonif}% del básico (${fmtMoney(basicoMes)})` });
  const bruto = round2(baseMensual + vacaciones + sac + Math.max(bonif, 0));

  const apClaves: [string, string][] = [['ap_jubilacion', 'Jubilación'], ['ap_ley19032', 'Ley 19.032'], ['ap_obra_social', 'Obra social'], ['ap_sindicato', 'Cuota sindical'], ['ap_fateryh', 'FATERYH Caja protección familia'], ['ap_fmvdd', 'FATERYH FMVDD (art. 27)'], ['ap_seguro_vida', 'Seguro de vida entera']];
  let aportes = 0;
  for (const [k, nombre] of apClaves) { const m = round2(bruto * P(p, k) / 100); if (m) { aportes = round2(aportes + m); lineas.push({ concepto: nombre, tipo: 'desc', monto: m, detalle: `${P(p, k)}%` }); } }
  const noRem = round2((n.no_remunerativo || 0) + extra('norem') + (!e.vive_en_edificio && P(p, 'cv_adic_vivienda') ? round2(P(p, 'cv_adic_vivienda')) : 0));
  if (n.no_remunerativo) lineas.push({ concepto: 'No remunerativo', tipo: 'norem', monto: round2(n.no_remunerativo) });
  if (!e.vive_en_edificio && P(p, 'cv_adic_vivienda')) lineas.push({ concepto: 'Valor vivienda', tipo: 'norem', monto: round2(P(p, 'cv_adic_vivienda')) });
  for (const c of conceptos) if (c.tipo === 'norem') lineas.push({ concepto: c.concepto, tipo: 'norem', monto: c.monto });
  const descuentos = round2((n.descuentos || 0) + extra('desc'));
  if (n.descuentos) lineas.push({ concepto: 'Otros descuentos', tipo: 'desc', monto: round2(n.descuentos) });
  for (const c of conceptos) if (c.tipo === 'desc') lineas.push({ concepto: c.concepto, tipo: 'desc', monto: c.monto });
  const neto = round2(bruto - aportes + noRem - descuentos);

  const coPct = ['co_sipa', 'co_ley19032', 'co_obra_social', 'co_fateryh', 'co_art_pct'].reduce((a, k) => a + P(p, k), 0);
  const contribuciones = round2(bruto * coPct / 100 + P(p, 'co_art_fijo') + P(p, 'co_seguro_vida'));
  const costo_total = round2(bruto + noRem + contribuciones);
  return {
    basico, antiguedad, adicionales, adic_convenio: adicConvenio, horas_50: h50, horas_100: h100, horas_extras: horasExtras,
    sac, vacaciones, dias_vacaciones: diasVac, no_remunerativo: round2(noRem), descuentos, bruto, aportes, neto, contribuciones, costo_total,
    detalle: lineas,
    // Sólo se guardan cuando se usan, así el resto sigue funcionando igual
    ...(conceptos.length ? { conceptos } : {}), ...(parcial ? { dias_trabajados: dias } : {}),
  };
}

const BONIF_ANUAL = 'Bonificación anual';
/** Importe de la bonificación anual que tiene un recibo (0 si no tiene) */
export const bonifDe = (l: { detalle?: ReciboLinea[] | null; conceptos?: ConceptoExtra[] | null }) => {
  const propios = limpiarConceptos(l.conceptos).map((c) => c.concepto);
  return Number((l.detalle || []).find((x) => x.tipo === 'rem' && x.concepto === `${BONIF_ANUAL} (Res. 1934/2015)` && !propios.includes(x.concepto))?.monto || 0);
};

/**
 * Contribuciones del empleador desagregadas, como las pide el recibo de la Ley 27.802 (art. 140 LCT, Decreto 407/2026):
 * concepto, base, alícuota e importe. Se arman con los porcentajes de Parámetros; si no suman lo guardado en el recibo
 * (porque los porcentajes cambiaron después de liquidar), la diferencia sale como un renglón aparte.
 */
export type ContribLinea = { concepto: string; base: number | null; alicuota: number | null; monto: number; rubro: 'ss' | 'pami' | 'os' | 'art' | 'sindical' | 'otros' };
export function contribucionesDe(l: { bruto: number; contribuciones: number; tipo?: string | null }, p: Params): ContribLinea[] {
  const base = Number(l.bruto);
  const pct: [string, string, ContribLinea['rubro']][] = [['co_sipa', 'Jubilación, asignaciones familiares y Fondo Nacional de Empleo', 'ss'], ['co_ley19032', 'INSSJP - Ley 19.032', 'pami'], ['co_obra_social', 'Obra social', 'os'], ['co_fateryh', 'FATERYH (convenio colectivo)', 'sindical'], ['co_art_pct', 'ART', 'art']];
  const filas: ContribLinea[] = pct.filter(([k]) => P(p, k)).map(([k, concepto, rubro]) => ({ concepto, base, alicuota: P(p, k), monto: round2(base * P(p, k) / 100), rubro }));
  if (l.tipo !== 'sac') {
    if (P(p, 'co_art_fijo')) filas.push({ concepto: 'ART - cuota fija', base: null, alicuota: null, monto: round2(P(p, 'co_art_fijo')), rubro: 'art' });
    if (P(p, 'co_seguro_vida')) filas.push({ concepto: 'Seguro de vida obligatorio', base: null, alicuota: null, monto: round2(P(p, 'co_seguro_vida')), rubro: 'art' });
  }
  const dif = round2(Number(l.contribuciones) - filas.reduce((a, f) => a + f.monto, 0));
  if (Math.abs(dif) >= 0.01) filas.push({ concepto: 'Otros conceptos a cargo del empleador', base: null, alicuota: null, monto: dif, rubro: 'otros' });
  return filas;
}

/** Deja sólo los conceptos válidos (con nombre e importe) y con el importe redondeado. */
export const limpiarConceptos = (lista?: ConceptoExtra[] | null): ConceptoExtra[] =>
  (Array.isArray(lista) ? lista : []).map((c) => ({ concepto: String(c.concepto || '').trim(), tipo: (['rem', 'norem', 'desc'].includes(c.tipo) ? c.tipo : 'rem') as ConceptoExtra['tipo'], monto: round2(Number(c.monto) || 0) }))
    .filter((c) => c.concepto && c.monto > 0);
/** Suma de los conceptos propios de un tipo */
export const sumaConceptos = (lista: ConceptoExtra[] | null | undefined, tipo: ConceptoExtra['tipo']) => round2(limpiarConceptos(lista).filter((c) => c.tipo === tipo).reduce((a, c) => a + c.monto, 0));

/** Importe en letras para el recibo: "un millón doscientos mil pesos con 50/100". */
export function enLetras(importe: number): string {
  const U = ['', 'un', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte',
    'veintiún', 'veintidós', 'veintitrés', 'veinticuatro', 'veinticinco', 'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve'];
  const D = ['', '', '', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'];
  const C = ['', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos', 'seiscientos', 'setecientos', 'ochocientos', 'novecientos'];
  const hasta999 = (n: number): string => {
    if (n === 100) return 'cien';
    const c = Math.floor(n / 100), r = n % 100;
    const dec = r < 30 ? U[r] : D[Math.floor(r / 10)] + (r % 10 ? ` y ${U[r % 10]}` : '');
    return [C[c], dec].filter(Boolean).join(' ');
  };
  const entero = Math.floor(Math.abs(round2(importe))), cent = Math.round((Math.abs(round2(importe)) - entero) * 100);
  const mill = Math.floor(entero / 1e6), miles = Math.floor((entero % 1e6) / 1000), resto = entero % 1000;
  const partes = [mill ? (mill === 1 ? 'un millón' : `${hasta999(mill)} millones`) : '', miles ? (miles === 1 ? 'mil' : `${hasta999(miles)} mil`) : '', resto ? hasta999(resto) : ''].filter(Boolean);
  const txt = partes.join(' ') || 'cero';
  return `${txt}${mill && !miles && !resto ? ' de' : ''} ${entero === 1 ? 'peso' : 'pesos'} con ${String(cent).padStart(2, '0')}/100`;
}

/** ¿Es un recibo sólo de aguinaldo (aparte del sueldo del mes)? */
export const esReciboSac = (l: { tipo?: string | null }) => l.tipo === 'sac';
/** "2° semestre 2026" */
export const semestreLabel = (periodo: string) => `${Number(periodo.slice(5, 7)) <= 6 ? '1°' : '2°'} semestre ${periodo.slice(0, 4)}`;
/** Cómo se nombra un recibo: "Sueldo … Diciembre 2026" o "Aguinaldo … 2° semestre 2026" */
export const conceptoRecibo = (l: { tipo?: string | null; periodo: string }, nombre: string, periodoTxt: string) =>
  esReciboSac(l) ? `Aguinaldo ${nombre} ${semestreLabel(l.periodo)}` : `Sueldo ${nombre} ${periodoTxt}`;

/**
 * Recibo sólo de aguinaldo, para pagarlo aparte (y antes) del sueldo del mes.
 * El SAC sale del mismo cálculo que el recibo mensual: 50% de la mejor remuneración del semestre, contando la del mes
 * en curso tal como está cargado el empleado. Lleva aportes y contribuciones porcentuales; las cuotas fijas (ART fija,
 * seguro de vida) van sólo en el recibo del mes para no duplicarlas.
 */
export function calcularSoloSac(e: Empleado, p: Params, n: { periodo: string; mejor_semestre?: number; monto?: number; bonif_anual?: number | boolean; conceptos?: ConceptoExtra[] }, basicoEscala?: number) {
  const ref = calcularSueldoCompleto(e, p, { sac: n.monto && n.monto > 0 ? n.monto : true, mejor_semestre: n.mejor_semestre, periodo: n.periodo, bonif_anual: n.bonif_anual }, basicoEscala);
  const lineas: ReciboLinea[] = [ref.detalle.find((x) => x.concepto === 'SAC (aguinaldo)') || { concepto: 'SAC (aguinaldo)', tipo: 'rem', monto: ref.sac }];
  // Bonificación anual y conceptos propios de este recibo (los fijos del empleado van en el recibo del mes)
  const lineaBonif = ref.detalle.find((x) => x.concepto === `${BONIF_ANUAL} (Res. 1934/2015)`); if (lineaBonif) lineas.push(lineaBonif);
  const conceptos = limpiarConceptos(n.conceptos);
  const extra = (t: ConceptoExtra['tipo']) => round2(conceptos.filter((c) => c.tipo === t).reduce((a, c) => a + c.monto, 0));
  for (const c of conceptos) if (c.tipo === 'rem') lineas.push({ concepto: c.concepto, tipo: 'rem', monto: c.monto });
  const adicionales = round2((lineaBonif?.monto || 0) + extra('rem'));
  const sac = round2(ref.sac + adicionales);   // todo lo remunerativo de este recibo: base de aportes y contribuciones
  const apClaves: [string, string][] = [['ap_jubilacion', 'Jubilación'], ['ap_ley19032', 'Ley 19.032'], ['ap_obra_social', 'Obra social'], ['ap_sindicato', 'Cuota sindical'], ['ap_fateryh', 'FATERYH Caja protección familia'], ['ap_fmvdd', 'FATERYH FMVDD (art. 27)'], ['ap_seguro_vida', 'Seguro de vida entera']];
  let aportes = 0;
  for (const [k, nombre] of apClaves) { const m = round2(sac * P(p, k) / 100); if (m) { aportes = round2(aportes + m); lineas.push({ concepto: nombre, tipo: 'desc', monto: m, detalle: `${P(p, k)}%` }); } }
  const coPct = ['co_sipa', 'co_ley19032', 'co_obra_social', 'co_fateryh', 'co_art_pct'].reduce((a, k) => a + P(p, k), 0);
  const contribuciones = round2(sac * coPct / 100);
  for (const c of conceptos) if (c.tipo === 'norem') lineas.push({ concepto: c.concepto, tipo: 'norem', monto: c.monto });
  for (const c of conceptos) if (c.tipo === 'desc') lineas.push({ concepto: c.concepto, tipo: 'desc', monto: c.monto });
  const noRem = extra('norem'), descuentos = extra('desc');
  return {
    tipo: 'sac' as const, basico: 0, antiguedad: 0, adicionales, adic_convenio: 0, horas_50: 0, horas_100: 0, horas_extras: 0,
    sac: ref.sac, vacaciones: 0, dias_vacaciones: 0, no_remunerativo: noRem, descuentos, bruto: sac, aportes, neto: round2(sac - aportes + noRem - descuentos), contribuciones, costo_total: round2(sac + noRem + contribuciones),
    detalle: lineas,
    ...(conceptos.length ? { conceptos } : {}),
  };
}

/** Compatibilidad: cálculo simple con porcentajes fijos (se usa si no hay parámetros cargados). */
export function calcularSueldo(e: Empleado, adicionales = 0, noRemunerativo = 0) {
  const basico = Number(e.sueldo_basico) || 0;
  const years = aniosAntiguedad(e.antiguedad_fecha);
  const antiguedad = round2(basico * 0.01 * years);
  const bruto = round2(basico + antiguedad + adicionales);
  const aportes = round2(bruto * 0.17);
  const neto = round2(bruto - aportes + noRemunerativo);
  const contribuciones = round2(bruto * 0.264);
  const costo_total = round2(bruto + contribuciones + noRemunerativo);
  return { basico, antiguedad, adicionales: round2(adicionales), no_remunerativo: round2(noRemunerativo), bruto, aportes, neto, contribuciones, costo_total };
}

// ==================== Retenciones a proveedores ====================

export type RetencionPropuesta = { tipo: 'ganancias' | 'iibb' | 'suss'; base: number; alicuota: number; monto: number };

/**
 * Retenciones que corresponden al pagar una OP a un proveedor, según su régimen y los parámetros.
 * Base: el monto sin IVA si es responsable inscripto (monto / 1,21), si no el monto.
 * Ganancias: se retiene sobre lo que excede el mínimo no sujeto. IIBB y SUSS: sobre toda la base si supera el mínimo.
 */
export function calcularRetenciones(prov: Proveedor | null | undefined, monto: number, p: Params): RetencionPropuesta[] {
  if (!prov) return [];
  const base = round2(prov.condicion_iva === 'ri' ? monto / 1.21 : monto);
  const out: RetencionPropuesta[] = [];
  if (prov.ret_ganancias) {
    const alic = Number(prov.ret_ganancias_alic ?? P(p, 'rt_gan_alic', 2));
    const sujeto = round2(Math.max(0, base - P(p, 'rt_gan_minimo')));
    const m = round2(sujeto * alic / 100);
    if (m > 0) out.push({ tipo: 'ganancias', base: sujeto, alicuota: alic, monto: m });
  }
  if (prov.ret_iibb && base >= P(p, 'rt_iibb_minimo')) {
    const alic = Number(prov.ret_iibb_alic ?? P(p, 'rt_iibb_alic', 3));
    const m = round2(base * alic / 100);
    if (m > 0) out.push({ tipo: 'iibb', base, alicuota: alic, monto: m });
  }
  if (prov.ret_suss && base >= P(p, 'rt_suss_minimo')) {
    const alic = Number(prov.ret_suss_alic ?? P(p, 'rt_suss_alic', 2));
    const m = round2(base * alic / 100);
    if (m > 0) out.push({ tipo: 'suss', base, alicuota: alic, monto: m });
  }
  return out;
}

// ==================== Export CSV ====================

export function exportCSV(filename: string, headers: string[], rows: (string | number | null | undefined)[][]) {
  const esc = (v: string | number | null | undefined) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = '﻿' + [headers, ...rows].map((r) => r.map(esc).join(';')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

// ==================== Notificaciones internas ====================

export async function notificar(tipo: string, titulo: string, detalle?: string) {
  await supabase.from('notificaciones').insert({ tipo, titulo, detalle: detalle || null });
}
