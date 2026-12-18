import { useEffect, useState } from 'react';
import { Calculator, CheckCheck, Download, FileText, Layers, ListChecks, Plus, Pencil, Printer, Receipt, Save, Send, Trash2, Undo2, Users, WalletCards, X } from 'lucide-react';
import { mailHtml } from '@/lib/avisos';
import { LibroSueldos } from '@/components/LibroSueldos';
import { PasosSueldos } from '@/components/PasosSueldos';
import { permisosDe } from '@/lib/permisos';
import { PORTAL_URL } from '@/lib/config';
import { supabase, type Administracion, type ConceptoExtra, type ConvenioEscala, type Empleado, type Parametro, type ReciboLinea, type Rubro, type SueldoLiquidacion } from '@/lib/supabase';
import { useApp } from '@/context/AppContext';
import { Ayudita, Badge, Button, Card, EmptyState, Input, Modal, PageHeader, Select, Spinner, Table, Td, Tabs, Textarea } from '@/components/ui';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { aniosAntiguedad, bonifDe, contribucionesDe, enLetras, limpiarConceptos, sumaConceptos, calcularSoloSac, calcularSueldoCompleto, conceptoRecibo, esReciboSac, semestreLabel, cargarParametros, cuentaPredeterminada, diasVacaciones, exportCSV, fmtDate, fmtMoney, hoyISO, invalidarParametros, periodoActual, periodoLabel, round2, semestreDe, type NovedadesSueldo, type Params } from '@/lib/engine';
import { escHtml, imprimirHtml } from '@/lib/imprimir';
import { Ayuda } from '@/components/Ayuda';
import { AvisosNormativa, EscalaRapida, FuentesNormativa, useNormativa } from '@/components/NormativaSueldos';

/*
  Sueldos del personal del consorcio (CCT 589/10 SUTERH, parametrizable):
  - Empleados: datos del legajo, categoría del convenio, adicionales fijos (título, vidrios, residuos, jardín).
  - Escala: básicos por categoría con vigencia (se actualiza en cada paritaria).
  - Parámetros: % de aportes, contribuciones, antigüedad, valores de adicionales.
  - Liquidación mensual: preliquidar → cargar novedades (horas extras, SAC, vacaciones, descuentos) → confirmar → recibo → pagar.
  - Para el contador: resumen de aportes/contribuciones (F.931) y exportación del período.
  - En lote: liquidar el mes (este consorcio o todos), planilla de novedades de todos los empleados, confirmar y pagar todos juntos.
  - Normativa: aviso cuando sale una escala nueva y carga rápida de la escala (ver components/NormativaSueldos).
*/

const cargos = ['encargado', 'ayudante', 'suplente', 'personal_limpieza', 'vigilancia', 'otro'];
const empVacio = { conceptos: [] as CForm[], nombre: '', cuil: '', cargo: 'encargado', categoria: '', usar_escala: false, sueldo_basico: '', antiguedad_fecha: '', fecha_egreso: '', vive_en_edificio: false, jornada: 'completa', obra_social: '', cbu: '', email: '', adic_titulo: false, adic_vidrios: false, adic_residuos: false, adic_jardin: false, activo: true };
type FilaPlanilla = { horas_50: string; horas_100: string; dias_vacaciones: string; adicionales: string; no_remunerativo: string; descuentos: string };
/** Concepto con nombre propio mientras se edita (el importe como texto) */
type CForm = { concepto: string; tipo: ConceptoExtra['tipo']; monto: string };
const aForm = (l?: ConceptoExtra[] | null): CForm[] => limpiarConceptos(l).map((c) => ({ concepto: c.concepto, tipo: c.tipo, monto: String(c.monto) }));
const deForm = (l: CForm[]): ConceptoExtra[] => limpiarConceptos(l.map((c) => ({ concepto: c.concepto, tipo: c.tipo, monto: parseFloat(c.monto.replace(',', '.')) || 0 })));
const periodoAnterior = (per: string) => { const [y, m] = per.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; };

/** Lista editable de conceptos con nombre: qué es, si paga aportes, y el importe. */
function EditorConceptos({ value, onChange, vacio }: { value: CForm[]; onChange: (v: CForm[]) => void; vacio: string }) {
  const set = (i: number, c: Partial<CForm>) => onChange(value.map((x, j) => (j === i ? { ...x, ...c } : x)));
  const inp = 'text-sm border border-slate-200 rounded px-2 py-1.5';
  return (
    <div className="space-y-2">
      {value.length === 0 && <p className="text-xs text-slate-400">{vacio}</p>}
      {value.map((c, i) => (
        <div key={i} className="flex flex-wrap gap-2 items-center">
          <input className={`${inp} flex-1 min-w-[160px]`} placeholder="Concepto (ej. Plus cocheras)" value={c.concepto} onChange={(e) => set(i, { concepto: e.target.value })} />
          <select className={inp} value={c.tipo} onChange={(e) => set(i, { tipo: e.target.value as CForm['tipo'] })}>
            <option value="rem">Remunerativo (paga aportes)</option><option value="norem">No remunerativo</option><option value="desc">Descuento</option>
          </select>
          <input className={`${inp} w-32`} type="number" step="0.01" placeholder="Importe $" value={c.monto} onChange={(e) => set(i, { monto: e.target.value })} />
          <button type="button" title="Quitar" onClick={() => onChange(value.filter((_, j) => j !== i))} className="p-1.5 rounded text-red-400 hover:bg-red-50"><X size={14} /></button>
        </div>
      ))}
      <button type="button" onClick={() => onChange([...value, { concepto: '', tipo: 'rem', monto: '' }])} className="text-sm text-teal-700 hover:text-teal-900 inline-flex items-center gap-1"><Plus size={14} /> Agregar concepto</button>
    </div>
  );
}

type NovForm = { bonif: string; dias_trabajados: string; conceptos: CForm[]; basico: string; adicionales: string; no_remunerativo: string; horas_50: string; horas_100: string; sac: boolean; sac_monto: string; dias_vacaciones: string; descuentos: string; observaciones: string };

export function Sueldos() {
  const { consorcio, consorcios, usuario, superadmin, rol } = useApp();
  const muevePlata = permisosDe(rol).muevePlata; // pagar es de la administración: el contador liquida y confirma
  const admId = consorcio?.administracion_id || null; // la escala y los avisos son de la administración dueña del consorcio
  const norm = useNormativa(admId);
  const [tab, setTab] = useState('liquidaciones');
  const [empleados, setEmpleados] = useState<Empleado[]>([]);
  const [liqs, setLiqs] = useState<SueldoLiquidacion[]>([]);
  const [rubros, setRubros] = useState<Rubro[]>([]);
  const [escalas, setEscalas] = useState<ConvenioEscala[]>([]);
  const [parametros, setParametros] = useState<Parametro[]>([]);
  const [params, setParams] = useState<Params>({});
  const [admin, setAdmin] = useState<Administracion | null>(null);
  const [loading, setLoading] = useState(true);
  const [periodo, setPeriodo] = useState(periodoActual());
  const [msg, setMsg] = useState('');
  const [lsd, setLsd] = useState(false);
  const [busy, setBusy] = useState(false);

  const [empModal, setEmpModal] = useState(false);
  const [editingEmp, setEditingEmp] = useState<Empleado | null>(null);
  const [empForm, setEmpForm] = useState({ ...empVacio });
  const [deleteEmp, setDeleteEmp] = useState<Empleado | null>(null);
  const [novModal, setNovModal] = useState<SueldoLiquidacion | null>(null);
  const [nov, setNov] = useState<NovForm | null>(null);
  const [escForm, setEscForm] = useState({ categoria: '', basico: '', vigencia_desde: hoyISO(), notas: '' });
  const [paramEdit, setParamEdit] = useState<Record<string, string>>({});
  const [pagarTarget, setPagarTarget] = useState<SueldoLiquidacion | null>(null);
  const [fechaPago, setFechaPago] = useState(hoyISO());
  const [borrarLiq, setBorrarLiq] = useState<SueldoLiquidacion | null>(null);
  const [anularTarget, setAnularTarget] = useState<SueldoLiquidacion | null>(null);
  const [depositos, setDepositos] = useState<{ concepto: string; fecha: string; banco: string }[]>([]);   // pagos de F.931 registrados: salen en el recibo
  const [planilla, setPlanilla] = useState<Record<string, FilaPlanilla> | null>(null);
  const [pagarLote, setPagarLote] = useState(false);

  const load = async () => {
    if (!consorcio) return;
    setLoading(true);
    const [e, l, r, es, pa, ad, pp, dep, ctas] = await Promise.all([
      supabase.from('empleados').select('*').eq('consorcio_id', consorcio.id).order('nombre'),
      supabase.from('sueldo_liquidaciones').select('*, empleados(*)').eq('consorcio_id', consorcio.id).order('periodo', { ascending: false }),
      supabase.from('rubros').select('*').order('orden'),
      (admId ? supabase.from('convenio_escalas').select('*').eq('administracion_id', admId) : supabase.from('convenio_escalas').select('*')).order('categoria').order('vigencia_desde', { ascending: false }),
      supabase.rpc('mis_parametros').then((r) => (r.data ? r : supabase.from('parametros').select('*'))),
      supabase.from('administracion').select('*').limit(1).maybeSingle(),
      cargarParametros(true),
      supabase.from('movimientos').select('concepto, fecha, cuenta_id').eq('consorcio_id', consorcio.id).eq('origen', 'sueldo').is('origen_id', null).like('concepto', 'Pago F.931%'),
      supabase.from('cuentas').select('id, nombre, banco').eq('consorcio_id', consorcio.id),
    ]);
    const cuentas = (ctas.data as { id: string; nombre: string; banco: string | null }[]) || [];
    setDepositos(((dep.data as { concepto: string; fecha: string; cuenta_id: string | null }[]) || []).map((d) => { const c = cuentas.find((x) => x.id === d.cuenta_id); return { concepto: d.concepto, fecha: d.fecha, banco: c?.banco || c?.nombre || '' }; }));
    setEmpleados((e.data as Empleado[]) || []);
    setLiqs((l.data as SueldoLiquidacion[]) || []);
    setRubros((r.data as Rubro[]) || []);
    setEscalas((es.data as ConvenioEscala[]) || []);
    const pars = ((pa.data as Parametro[]) || []).filter((p) => ['aportes', 'contribuciones', 'convenio'].includes(p.grupo)).sort((x, y) => x.grupo.localeCompare(y.grupo) || x.orden - y.orden);
    setParametros(pars);
    setParamEdit(Object.fromEntries(pars.map((p) => [p.clave, String(p.valor)])));
    setAdmin(ad.data as Administracion | null);
    setParams(pp);
    setLoading(false);
  };
  useEffect(() => { load(); }, [consorcio?.id]);

  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true); setMsg('');
    try { const t = await fn(); if (t) setMsg(t); } catch (e) { setMsg(`Error: ${(e as Error).message}`); }
    setBusy(false); load();
  };

  /** Básico de escala vigente para la categoría del empleado al período. */
  const basicoEscala = (e: Empleado, per = periodo) =>
    escalas.filter((x) => x.categoria === e.categoria && x.vigencia_desde <= `${per}-28`).sort((a, b) => b.vigencia_desde.localeCompare(a.vigencia_desde))[0]?.basico;

  const esMesSac = (per: string) => ['06', '12'].includes(per.slice(5, 7));
  /** Mayor remuneración mensual (sin SAC) de los meses anteriores del semestre: base del aguinaldo. */
  const mejorDe = (lista: { empleado_id: string; periodo: string; bruto: number; sac: number }[], empleadoId: string, per: string) =>
    lista.filter((l) => l.empleado_id === empleadoId && l.periodo >= semestreDe(per)[0] && l.periodo < per).reduce((m, l) => Math.max(m, round2(Number(l.bruto) - Number(l.sac))), 0);

  /** La bonificación anual de encargados (Res. 1934/2015) se paga con el aguinaldo de diciembre */
  const conBonif = (per: string) => per.slice(5, 7) === '12';
  /** 20% (o lo que diga Parámetros) del básico del empleado, para cargarla a mano */
  const bonifSugerida = (e: Empleado, per: string) => round2(Number(basicoEscala(e, per) ?? e.sueldo_basico) * Number(params.cv_bonif_anual_pct ?? 20) / 100);

  /** Recibo de aguinaldo aparte (ya liquidado) de ese empleado en el período elegido */
  const sacAparte = (empleadoId: string) => liqs.find((l) => l.empleado_id === empleadoId && l.periodo === periodo && esReciboSac(l));

  /** Genera el aguinaldo en un recibo propio, para pagarlo antes de cerrar el mes. */
  const liquidarSac = () => run(async () => {
    if (!consorcio) return;
    const activos = empleados.filter((e) => e.activo);
    if (activos.length === 0) throw new Error('No hay empleados activos cargados.');
    let n = 0; const dentro: string[] = [];
    for (const e of activos) {
      if (sacAparte(e.id)) continue;
      const mensual = liqs.find((l) => l.empleado_id === e.id && l.periodo === periodo && !esReciboSac(l));
      if (mensual && Number(mensual.sac) > 0) { dentro.push(e.nombre); continue; }
      if (e.usar_escala && !basicoEscala(e)) throw new Error(`${e.nombre}: no hay básico de escala para la categoría "${e.categoria}". Cargalo en la pestaña Escala.`);
      const mejor = Math.max(mejorDe(liqs, e.id, periodo), mensual ? round2(Number(mensual.bruto)) : 0);
      const calc = calcularSoloSac(e, params, { periodo, mejor_semestre: mejor, bonif_anual: conBonif(periodo) }, basicoEscala(e) ? Number(basicoEscala(e)) : undefined);
      const { error } = await supabase.from('sueldo_liquidaciones').insert({ consorcio_id: consorcio.id, empleado_id: e.id, periodo, ...calc });
      if (error) throw new Error(/tipo|duplicate|unique/i.test(error.message) ? 'Falta ejecutar en Supabase el SQL "20261218120000_recibo_aguinaldo.sql" para poder tener el aguinaldo en un recibo aparte.' : error.message);
      n++;
    }
    const aviso = dentro.length ? ` ${dentro.join(', ')}: ya tiene el SAC dentro del recibo del mes. Para separarlo, abrí el lápiz de ese recibo, destildá "Liquidar SAC" y volvé a tocar este botón.` : '';
    return n > 0 ? `Se generaron ${n} recibo(s) de aguinaldo del ${semestreLabel(periodo)}. Revisalos, confirmalos y ya se pueden imprimir y pagar. El recibo del mes va a salir sin SAC.${aviso}` : `No había aguinaldos para generar.${aviso}`;
  });

  const preliquidar = () => run(async () => {
    if (!consorcio) return;
    // Los activos y quien dejó de trabajar dentro de este mes (le corresponde el recibo final)
    const activos = empleados.filter((e) => e.activo || (e.fecha_egreso || '').slice(0, 7) === periodo);
    if (activos.length === 0) throw new Error('No hay empleados activos cargados.');
    let n = 0;
    for (const e of activos) {
      if (liqs.some((l) => l.empleado_id === e.id && l.periodo === periodo && !esReciboSac(l))) continue;
      if (e.usar_escala && !basicoEscala(e)) throw new Error(`${e.nombre}: no hay básico de escala para la categoría "${e.categoria}". Cargalo en la pestaña Escala.`);
      // Si el aguinaldo ya se liquidó en un recibo aparte, el del mes va sin SAC
      const calc = calcularSueldoCompleto(e, params, { sac: esMesSac(periodo) && !sacAparte(e.id), bonif_anual: conBonif(periodo) && !sacAparte(e.id), mejor_semestre: mejorDe(liqs, e.id, periodo), periodo }, basicoEscala(e) ? Number(basicoEscala(e)) : undefined);
      const { error } = await supabase.from('sueldo_liquidaciones').insert({ consorcio_id: consorcio.id, empleado_id: e.id, periodo, ...calc });
      if (error) throw new Error(error.message);
      n++;
    }
    return n > 0 ? `Se liquidaron ${n} recibos de ${periodoLabel(periodo)}${esMesSac(periodo) ? ' (con SAC)' : ''}. Si hubo horas extras, vacaciones o descuentos, cargalos en la planilla de novedades; después confirmá todos.` : `Todos los empleados activos ya tienen liquidación en ${periodoLabel(periodo)}.`;
  });

  /** Liquida el período en TODOS los consorcios visibles de una sola vez. Lo que no se puede liquidar se informa, sin frenar el resto. */
  const liquidarTodos = () => run(async () => {
    const ids = consorcios.map((c) => c.id);
    if (ids.length === 0) return;
    const [{ data: emps }, { data: hechas }, { data: escs }, { data: semestre }] = await Promise.all([
      supabase.from('empleados').select('*').in('consorcio_id', ids).eq('activo', true),
      supabase.from('sueldo_liquidaciones').select('*').eq('periodo', periodo).in('consorcio_id', ids),
      supabase.from('convenio_escalas').select('*'),
      supabase.from('sueldo_liquidaciones').select('empleado_id, periodo, bruto, sac').in('consorcio_id', ids).gte('periodo', semestreDe(periodo)[0]).lt('periodo', periodo),
    ]);
    const delSemestre = (semestre as { empleado_id: string; periodo: string; bruto: number; sac: number }[]) || [];
    const delPeriodo = (hechas as { empleado_id: string; tipo?: string }[]) || [];
    const ya = new Set(delPeriodo.filter((x) => !esReciboSac(x)).map((x) => x.empleado_id));
    const conSacAparte = new Set(delPeriodo.filter(esReciboSac).map((x) => x.empleado_id));
    const todas = (escs as ConvenioEscala[]) || [];
    const admDe = new Map(consorcios.map((c) => [c.id, c.administracion_id]));
    const nombreDe = new Map(consorcios.map((c) => [c.id, c.nombre]));
    const filas: Record<string, unknown>[] = []; const sinEscala: string[] = []; const edificios = new Set<string>();
    for (const e of (emps as Empleado[]) || []) {
      if (ya.has(e.id)) continue;
      const basico = todas.filter((x) => x.categoria === e.categoria && x.vigencia_desde <= `${periodo}-28` && (!x.administracion_id || x.administracion_id === admDe.get(e.consorcio_id)))
        .sort((a, b) => b.vigencia_desde.localeCompare(a.vigencia_desde))[0]?.basico;
      if (e.usar_escala && !basico) { sinEscala.push(`${e.nombre} (${nombreDe.get(e.consorcio_id)})`); continue; }
      filas.push({ consorcio_id: e.consorcio_id, empleado_id: e.id, periodo, ...calcularSueldoCompleto(e, params, { sac: esMesSac(periodo) && !conSacAparte.has(e.id), bonif_anual: conBonif(periodo) && !conSacAparte.has(e.id), mejor_semestre: mejorDe(delSemestre, e.id, periodo), periodo }, basico ? Number(basico) : undefined) });
      edificios.add(e.consorcio_id);
    }
    if (filas.length) { const { error } = await supabase.from('sueldo_liquidaciones').insert(filas); if (error) throw new Error(error.message); }
    const aviso = sinEscala.length ? ` Sin liquidar por falta de básico de escala para su categoría: ${sinEscala.join(', ')}.` : '';
    return filas.length ? `Se liquidaron ${filas.length} recibos de ${periodoLabel(periodo)} en ${edificios.size} consorcios${esMesSac(periodo) ? ' (con SAC)' : ''}.${aviso}` : `No había nada para liquidar en ${periodoLabel(periodo)}: todos los empleados activos ya tienen recibo.${aviso}`;
  });

  // ---------- Planilla de novedades: todos los recibos sin confirmar del período, en una sola grilla ----------
  const vivienda = (l: SueldoLiquidacion) => l.detalle?.find((x) => x.concepto === 'Valor vivienda')?.monto || 0;
  const filaDe = (l: SueldoLiquidacion): FilaPlanilla => ({
    horas_50: String(Number(l.horas_50) || ''), horas_100: String(Number(l.horas_100) || ''), dias_vacaciones: String(Number(l.dias_vacaciones) || ''),
    // Lo cargado a mano, sin los conceptos con nombre (ésos se editan con el lápiz)
    adicionales: String(round2(Number(l.adicionales) - sumaConceptos(l.conceptos, 'rem')) || ''), no_remunerativo: String(round2(Number(l.no_remunerativo) - vivienda(l) - sumaConceptos(l.conceptos, 'norem')) || ''), descuentos: String(round2(Number(l.descuentos) - sumaConceptos(l.conceptos, 'desc')) || ''),
  });
  /** Básico del mes completo (si el recibo fue por un mes incompleto, lo guardado es la parte proporcional) */
  const basicoCompleto = (l: SueldoLiquidacion) => {
    const d = Number(l.dias_trabajados || 0); if (!(d >= 1 && d <= 29)) return Number(l.basico);
    const x = Number(l.basico) * 30 / d; return Math.abs(x - Math.round(x)) < 0.05 ? Math.round(x) : round2(x);
  };
  const abrirPlanilla = () => setPlanilla(Object.fromEntries(liqsPeriodo.filter((l) => l.estado === 'preliquidada' && !esReciboSac(l)).map((l) => [l.id, filaDe(l)])));
  const guardarPlanilla = () => run(async () => {
    if (!planilla) return;
    let n = 0;
    for (const l of liqsPeriodo) {
      const f = planilla[l.id]; if (!f || !l.empleados) continue;
      if (JSON.stringify(f) === JSON.stringify(filaDe(l))) continue; // sin cambios
      const num = (v: string) => parseFloat(v.replace(',', '.')) || 0;
      const calc = calcularSueldoCompleto(l.empleados, params, {
        basico: basicoCompleto(l) || undefined, conceptos: limpiarConceptos(l.conceptos), dias_trabajados: Number(l.dias_trabajados) || undefined, adicionales: num(f.adicionales), no_remunerativo: num(f.no_remunerativo), horas_50: num(f.horas_50), horas_100: num(f.horas_100),
        // El SAC se conserva: recalculado si es junio/diciembre, o el monto que se había cargado a mano en otro mes
        sac: Number(l.sac) > 0 ? (esMesSac(l.periodo) ? true : Number(l.sac)) : false, bonif_anual: bonifDe(l) || undefined, mejor_semestre: mejorDe(liqs, l.empleado_id, l.periodo),
        dias_vacaciones: parseInt(f.dias_vacaciones) || 0, descuentos: num(f.descuentos), periodo: l.periodo,
      });
      const { error } = await supabase.from('sueldo_liquidaciones').update(calc).eq('id', l.id);
      if (error) throw new Error(`${l.empleados.nombre}: ${error.message}`);
      n++;
    }
    setPlanilla(null);
    return n ? `Se recalcularon ${n} recibos con las novedades.` : 'No había cambios para guardar.';
  });

  const confirmarTodas = () => run(async () => {
    const ids = liqsPeriodo.filter((l) => l.estado === 'preliquidada').map((l) => l.id);
    if (!ids.length) return 'No hay recibos sin confirmar.';
    const { error } = await supabase.from('sueldo_liquidaciones').update({ estado: 'liquidada' }).in('id', ids);
    if (error) throw new Error(error.message);
    return `Se confirmaron ${ids.length} recibos. Ya se pueden imprimir y pagar.`;
  });

  const abrirNovedades = (l: SueldoLiquidacion) => {
    setNov({
      bonif: bonifDe(l) ? String(bonifDe(l)) : '', dias_trabajados: l.dias_trabajados ? String(l.dias_trabajados) : '', conceptos: aForm(l.conceptos),
      basico: String(basicoCompleto(l)), adicionales: String(round2(Number(l.adicionales) - sumaConceptos(l.conceptos, 'rem'))), no_remunerativo: String(round2(Number(l.no_remunerativo) - vivienda(l) - sumaConceptos(l.conceptos, 'norem'))),
      horas_50: String(l.horas_50), horas_100: String(l.horas_100), sac: Number(l.sac) > 0, sac_monto: esReciboSac(l) ? String(l.sac) : '', dias_vacaciones: String(l.dias_vacaciones),
      descuentos: String(round2(Number(l.descuentos) - sumaConceptos(l.conceptos, 'desc'))), observaciones: l.observaciones || '',
    });
    setNovModal(l);
  };
  const aplicarNovedades = () => run(async () => {
    if (!novModal?.empleados || !nov) return;
    if (esReciboSac(novModal)) {   // recibo sólo de aguinaldo: se corrige el monto (vacío = volver a calcularlo)
      const e = novModal.empleados, per = novModal.periodo;
      const mensual = liqs.find((l) => l.empleado_id === e.id && l.periodo === per && !esReciboSac(l));
      const esc = basicoEscala(e, per);
      const calc = calcularSoloSac(e, params, { periodo: per, mejor_semestre: Math.max(mejorDe(liqs, e.id, per), mensual ? round2(Number(mensual.bruto) - Number(mensual.sac)) : 0), monto: parseFloat(nov.sac_monto) || undefined, bonif_anual: parseFloat(nov.bonif) || undefined, conceptos: deForm(nov.conceptos) }, esc ? Number(esc) : undefined);
      const usaC = !!(calc.conceptos?.length || novModal.conceptos?.length);
      const { error } = await supabase.from('sueldo_liquidaciones').update({ ...calc, observaciones: nov.observaciones || null, ...(usaC ? { conceptos: calc.conceptos || [] } : {}) }).eq('id', novModal.id);
      if (error) throw new Error(/conceptos/.test(error.message) ? 'Falta ejecutar en Supabase el SQL "sueldos_18_dic_TODO_JUNTO.sql" para usar conceptos con nombre.' : error.message);
      setNovModal(null);
      return 'Recibo de aguinaldo recalculado.';
    }
    const n: NovedadesSueldo = {
      basico: parseFloat(nov.basico) || undefined, adicionales: parseFloat(nov.adicionales) || 0, no_remunerativo: parseFloat(nov.no_remunerativo) || 0,
      horas_50: parseFloat(nov.horas_50) || 0, horas_100: parseFloat(nov.horas_100) || 0,
      sac: nov.sac ? (parseFloat(nov.sac_monto) || true) : false, bonif_anual: parseFloat(nov.bonif) || undefined, mejor_semestre: mejorDe(liqs, novModal.empleado_id, novModal.periodo), dias_vacaciones: parseInt(nov.dias_vacaciones) || 0,
      descuentos: parseFloat(nov.descuentos) || 0, periodo: novModal.periodo,
      conceptos: deForm(nov.conceptos), dias_trabajados: parseInt(nov.dias_trabajados) || undefined,
    };
    const calc = calcularSueldoCompleto(novModal.empleados, params, n);
    // Conceptos y días trabajados: se guardan (también vacíos, para poder quitarlos) sólo si este recibo los usa o los usaba
    const usa = !!(calc.conceptos?.length || calc.dias_trabajados || novModal.conceptos?.length || novModal.dias_trabajados);
    const { error } = await supabase.from('sueldo_liquidaciones').update({ ...calc, observaciones: nov.observaciones || null, ...(usa ? { conceptos: calc.conceptos || [], dias_trabajados: calc.dias_trabajados || null } : {}) }).eq('id', novModal.id);
    if (error) throw new Error(/conceptos|dias_trabajados/.test(error.message) ? 'Falta ejecutar en Supabase el SQL "20261218140000_sueldos_conceptos_y_dias.sql" para usar conceptos con nombre o días trabajados.' : error.message);
    setNovModal(null);
    return 'Recibo recalculado.';
  });

  /** Completa el formulario del recibo como liquidación final: días trabajados, SAC proporcional y vacaciones no gozadas. Queda para revisar antes de recalcular. */
  const armarFinal = () => {
    if (!novModal?.empleados?.fecha_egreso || !nov) return;
    const e = novModal.empleados, per = novModal.periodo, eg = e.fecha_egreso!.slice(0, 10);
    const otros = nov.conceptos.filter((c) => !/vacaciones no gozadas/i.test(c.concepto));
    const rem = calcularSueldoCompleto(e, params, { basico: parseFloat(nov.basico) || undefined, adicionales: parseFloat(nov.adicionales) || 0, periodo: per, conceptos: deForm(otros) }).bruto;
    const mejor = Math.max(rem, mejorDe(liqs, e.id, per));
    const [y, m] = per.split('-').map(Number), dia = 86400000;
    const iniSem = Date.UTC(y, m <= 6 ? 0 : 6, 1), finSem = Date.UTC(y, m <= 6 ? 6 : 12, 0), egT = Date.parse(`${eg}T00:00:00Z`);
    const ing = e.antiguedad_fecha ? Date.parse(`${e.antiguedad_fecha.slice(0, 10)}T00:00:00Z`) : 0;
    const diasSem = Math.round((egT - Math.max(iniSem, ing)) / dia) + 1, totalSem = Math.round((finSem - iniSem) / dia) + 1;
    const sac = round2(mejor / 2 * diasSem / totalSem);
    const diasAnio = Math.round((egT - Math.max(Date.UTC(y, 0, 1), ing)) / dia) + 1;
    const diasVac = Math.round(diasVacaciones(aniosAntiguedad(e.antiguedad_fecha, eg)) * diasAnio / 365);
    const vac = round2(rem / 25 * diasVac);
    const diaEgreso = Number(eg.slice(8, 10));
    setNov({ ...nov, dias_trabajados: diaEgreso >= 30 ? '' : String(diaEgreso), sac: true, sac_monto: String(sac), dias_vacaciones: '',
      conceptos: [...otros, ...(vac > 0 ? [{ concepto: `Vacaciones no gozadas (${diasVac} días)`, tipo: 'norem' as const, monto: String(vac) }, { concepto: 'SAC s/ vacaciones no gozadas', tipo: 'norem' as const, monto: String(round2(vac / 12)) }] : [])] });
  };

  /** Deshace el pago de un recibo: borra el gasto y la salida de caja, y el recibo vuelve a "liquidada" para corregirlo. */
  const anularPago = (l: SueldoLiquidacion) => run(async () => {
    if (l.gasto_id) {
      const { data: g } = await supabase.from('gastos').select('liquidacion_id').eq('id', l.gasto_id).maybeSingle();
      if ((g as { liquidacion_id: string | null } | null)?.liquidacion_id) throw new Error('El gasto de este recibo ya está dentro de una liquidación de expensas. Para anular el pago, primero hay que sacarlo de esa liquidación.');
    }
    const { data: movs } = await supabase.from('movimientos').select('id, conciliado').eq('origen', 'sueldo').eq('origen_id', l.id);
    const lista = (movs as { id: string; conciliado: boolean }[]) || [];
    if (lista.some((x) => x.conciliado)) throw new Error('La salida de caja de este pago ya está conciliada con el extracto del banco. Desconciliala antes de anular el pago.');
    const { error } = await supabase.from('sueldo_liquidaciones').update({ estado: 'liquidada', gasto_id: null, fecha_pago: null }).eq('id', l.id);
    if (error) throw new Error(error.message);
    if (lista.length) await supabase.from('movimientos').delete().in('id', lista.map((x) => x.id));
    if (l.gasto_id) await supabase.from('gastos').delete().eq('id', l.gasto_id);
    return `Pago anulado: se quitaron la salida de caja y el gasto de la expensa. El recibo de ${l.empleados?.nombre} quedó sin pagar; con "editar" lo podés corregir y volver a pagar.`;
  });

  const confirmarLiq = (l: SueldoLiquidacion) => run(async () => { await supabase.from('sueldo_liquidaciones').update({ estado: 'liquidada' }).eq('id', l.id); });
  const volverAPreliquidada = (l: SueldoLiquidacion) => run(async () => { await supabase.from('sueldo_liquidaciones').update({ estado: 'preliquidada' }).eq('id', l.id); });

  /** Pagar: egreso de caja por el neto y gasto en expensas por el costo total (bruto + cargas + no rem). */
  const pagarUna = async (l: SueldoLiquidacion, fechaPago: string) => {
    if (!consorcio || l.gasto_id) return;
    const rubroSueldos = rubros.find((r) => r.nombre.toLowerCase().includes('sueldo'));
    const { data: gasto, error } = await supabase.from('gastos').insert({
      consorcio_id: consorcio.id, descripcion: `${conceptoRecibo(l, l.empleados?.nombre || '', periodoLabel(l.periodo))} (c/cargas sociales)`,
      rubro_id: rubroSueldos?.id || null, categoria: 'A', monto: Number(l.costo_total), fecha: fechaPago, pagado: true, fecha_pago: fechaPago,
    }).select().single();
    if (error) throw new Error(error.message);
    await supabase.from('sueldo_liquidaciones').update({ estado: 'pagada', gasto_id: gasto.id, fecha_pago: fechaPago }).eq('id', l.id);
    await supabase.from('movimientos').insert({
      consorcio_id: consorcio.id, cuenta_id: await cuentaPredeterminada(consorcio.id), fecha: fechaPago, tipo: 'egreso',
      concepto: conceptoRecibo(l, l.empleados?.nombre || '', periodoLabel(l.periodo)), monto: Number(l.neto), origen: 'sueldo', origen_id: l.id,
    });
  };
  const pagar = () => run(async () => {
    const l = pagarTarget; if (!l) return;
    await pagarUna(l, fechaPago);
    setPagarTarget(null);
    return `Pagado: egreso de caja ${fmtMoney(Number(l.neto))} y gasto en expensas por ${fmtMoney(Number(l.costo_total))} (costo total con cargas).`;
  });
  const pagarTodas = () => run(async () => {
    const lista = liqsPeriodo.filter((l) => l.estado === 'liquidada' && !l.gasto_id);
    for (const l of lista) await pagarUna(l, fechaPago);
    setPagarLote(false);
    return `Se registró el pago de ${lista.length} sueldos: salieron de caja ${fmtMoney(round2(lista.reduce((a, l) => a + Number(l.neto), 0)))} y entraron a las expensas ${fmtMoney(round2(lista.reduce((a, l) => a + Number(l.costo_total), 0)))}.`;
  });

  const saveEmp = () => run(async () => {
    if (!consorcio || !empForm.nombre.trim()) throw new Error('Poné el nombre del empleado.');
    const payload = {
      consorcio_id: consorcio.id, nombre: empForm.nombre.trim(), cuil: empForm.cuil || null, cargo: empForm.cargo, categoria: empForm.categoria || null,
      usar_escala: empForm.usar_escala, sueldo_basico: parseFloat(empForm.sueldo_basico) || 0, antiguedad_fecha: empForm.antiguedad_fecha || null,
      fecha_egreso: empForm.fecha_egreso || null, vive_en_edificio: empForm.vive_en_edificio, jornada: empForm.jornada, obra_social: empForm.obra_social || null,
      cbu: empForm.cbu || null, email: empForm.email.trim().toLowerCase() || null, adic_titulo: empForm.adic_titulo, adic_vidrios: empForm.adic_vidrios, adic_residuos: empForm.adic_residuos, adic_jardin: empForm.adic_jardin, activo: empForm.activo,
      // Conceptos fijos: sólo se mandan si se usan (o se usaban), para no depender de la columna nueva
      ...(deForm(empForm.conceptos).length || editingEmp?.conceptos?.length ? { conceptos: deForm(empForm.conceptos) } : {}),
    };
    const { error } = editingEmp ? await supabase.from('empleados').update(payload).eq('id', editingEmp.id) : await supabase.from('empleados').insert(payload);
    if (error) throw new Error(/conceptos/.test(error.message) ? 'Falta ejecutar en Supabase el SQL "20261218140000_sueldos_conceptos_y_dias.sql" para cargar conceptos fijos.' : error.message);
    setEmpModal(false);
  });

  const guardarEscala = () => run(async () => {
    if (!escForm.categoria.trim() || !escForm.basico) throw new Error('Categoría y básico son obligatorios.');
    const { error } = await supabase.from('convenio_escalas').upsert({ ...(admId ? { administracion_id: admId } : {}), categoria: escForm.categoria.trim(), basico: parseFloat(escForm.basico), vigencia_desde: escForm.vigencia_desde, notas: escForm.notas || null }, { onConflict: 'administracion_id,categoria,vigencia_desde' });
    if (error) throw new Error(error.message);
    setEscForm({ categoria: '', basico: '', vigencia_desde: hoyISO(), notas: '' });
    return 'Escala guardada. Las próximas preliquidaciones usan este básico para esa categoría.';
  });

  const guardarParametros = () => run(async () => {
    const cambios = parametros.filter((p) => String(p.valor) !== paramEdit[p.clave]).map((p) => ({ ...p, valor: parseFloat(paramEdit[p.clave]) || 0 }));
    if (!cambios.length) return 'No hay cambios.';
    // Cada administración guarda sus propios valores: no pisa los de las demás
    const { error } = await supabase.from('parametros_adm').upsert(cambios.map((c) => ({ clave: c.clave, valor: c.valor, updated_at: new Date().toISOString() })), { onConflict: 'administracion_id,clave' });
    if (error) throw new Error(error.message);
    invalidarParametros();
    return `${cambios.length} parámetro(s) actualizado(s). Se aplican a las liquidaciones nuevas o recalculadas.`;
  });

  // ---------- Recibo ----------
  /**
   * Recibo de haberes con la estructura de la Ley 27.802 (art. 140 LCT, Decreto 407/2026): identificación, conceptos a cargo
   * del empleador, remuneración bruta y deducciones, remuneración neta, y el gráfico circular del costo laboral total.
   */
  const htmlRecibo = (l: SueldoLiquidacion, copia = '') => {
    const e = l.empleados!; const c = consorcio!;
    // Último depósito de aportes: el pago del F.931 del mes anterior, si está registrado; si no, queda para completar a mano
    const perAnt = periodoAnterior(l.periodo); const dep = depositos.find((d) => d.concepto === `Pago F.931 ${periodoLabel(perAnt)}`);
    const deposito = dep ? `período ${escHtml(periodoLabel(perAnt))} · fecha ${fmtDate(dep.fecha)}${dep.banco ? ` · ${escHtml(dep.banco)}` : ''}` : 'período ______________ · fecha ____/____/______ · banco ______________';
    const lineas: ReciboLinea[] = l.detalle || [];
    const fila = (x: ReciboLinea) => `<tr><td>${escHtml(x.concepto)}</td><td class="mut chico">${escHtml(x.detalle || '')}</td><td class="n">${x.tipo === 'rem' ? fmtMoney(x.monto) : ''}</td><td class="n">${x.tipo === 'norem' ? fmtMoney(x.monto) : ''}</td><td class="n">${x.tipo === 'desc' ? fmtMoney(x.monto) : ''}</td></tr>`;
    const contrib = contribucionesDe(l, params);
    const bruto = Number(l.bruto), noRem = Number(l.no_remunerativo), neto = Number(l.neto), contribTot = Number(l.contribuciones);
    const costo = round2(bruto + noRem + contribTot);
    // Resumen del costo laboral total (Decreto 407/2026, Anexo I art. 5°): neto, deducciones al trabajador y los conceptos
    // a cargo del empleador agrupados en los rubros que pide la norma (sindical, seguridad social, obra social, INSSJP, ART, otros)
    const pat = (r: string) => contrib.filter((x) => x.rubro === r).reduce((a, x) => a + x.monto, 0);
    const porciones = ([
      ['Remuneración neta del trabajador', neto, '#0f766e'], ['Deducciones al trabajador (aportes y descuentos)', round2(Number(l.aportes) + Number(l.descuentos)), '#94a3b8'],
      ['Empleador · Seguridad social', pat('ss'), '#1d4ed8'], ['Empleador · I.N.S.S.J.P.', pat('pami'), '#7c3aed'], ['Empleador · Obra social', pat('os'), '#db2777'],
      ['Empleador · A.R.T.', pat('art'), '#ea580c'], ['Empleador · Sindical', pat('sindical'), '#ca8a04'], ['Empleador · Otros rubros', pat('otros'), '#475569'],
    ] as [string, number, string][]).filter((x) => x[1] > 0.005);
    const total = porciones.reduce((a, x) => a + x[1], 0) || 1;
    let ang = -Math.PI / 2;
    const arcos = porciones.map(([, v, color]) => {
      const a0 = ang; ang += (v / total) * Math.PI * 2; const pt = (a: number) => `${(50 + 48 * Math.cos(a)).toFixed(2)} ${(50 + 48 * Math.sin(a)).toFixed(2)}`;
      return v / total > 0.999 ? `<circle cx="50" cy="50" r="48" fill="${color}"/>` : `<path d="M50 50 L${pt(a0)} A48 48 0 ${ang - a0 > Math.PI ? 1 : 0} 1 ${pt(ang)} Z" fill="${color}" stroke="#fff" stroke-width="0.6"/>`;
    }).join('');
    const pc = (v: number) => `${(v / total * 100).toFixed(1).replace('.', ',')}%`;
    const sec = (n: number, t: string) => `<h3 class="rsec">${n}. ${t}</h3>`;
    return `<div class="cab"><div><h1>${escHtml(c.nombre)}</h1></div>
      <div class="doc"><b>${esReciboSac(l) ? 'RECIBO DE HABERES · AGUINALDO (SAC)' : 'RECIBO DE HABERES'}</b>N° ${String(l.recibo_nro).padStart(6, '0')} · Período: ${escHtml(esReciboSac(l) ? semestreLabel(l.periodo) : periodoLabel(l.periodo))}${copia ? ` · ${copia}` : ''}<br><span class="chico mut">Ley 20.744, art. 140 (texto Ley 27.802)</span></div></div>
      ${sec(1, 'Identificación')}
      <div class="grid2 caja"><div><span class="mut chico">EMPLEADOR</span><br><b>${escHtml(c.nombre)}</b><br>CUIT ${escHtml(c.cuit || '—')}<br>${escHtml([c.direccion, c.ciudad].filter(Boolean).join(', '))}${admin?.nombre ? `<br>Administra: ${escHtml(admin.nombre)}${admin?.rpa ? ` · RPA ${escHtml(admin.rpa)}` : ''}` : ''}</div>
      <div><span class="mut chico">TRABAJADOR</span><br><b>${escHtml(e.nombre)}</b><br>CUIL ${escHtml(e.cuil || '—')}<br>${escHtml(e.categoria || e.cargo.replace('_', ' '))} · Jornada ${escHtml(e.jornada)} · ${e.vive_en_edificio ? 'Con vivienda' : 'Sin vivienda'}<br>Ingreso: ${fmtDate(e.antiguedad_fecha)} · Antigüedad: ${aniosAntiguedad(e.antiguedad_fecha, `${l.periodo}-28`)} años<br>Convenio: CCT 589/10 (SUTERH - FATERYH)${e.obra_social ? ` · Obra social: ${escHtml(e.obra_social)}` : ''}</div>
      <div class="chico" style="grid-column:1/-1;border-top:1px solid #e2e8f0;padding-top:5px">Lugar y fecha de pago: ${escHtml(c.ciudad || '______________')}, ${l.fecha_pago ? fmtDate(l.fecha_pago) : '____/____/______'} · Último depósito de aportes y contribuciones: ${deposito}</div></div>
      ${sec(2, 'Conceptos a cargo del empleador')}
      <table><thead><tr><th>Concepto</th><th class="n">Base de cálculo</th><th class="n">Alícuota</th><th class="n">Importe</th></tr></thead><tbody>
      ${contrib.map((x) => `<tr><td>${escHtml(x.concepto)}</td><td class="n">${x.base == null ? '' : fmtMoney(x.base)}</td><td class="n">${x.alicuota == null ? 'suma fija' : `${String(x.alicuota).replace('.', ',')}%`}</td><td class="n">${fmtMoney(x.monto)}</td></tr>`).join('')}
      <tr class="total"><td colspan="3">Subtotal a cargo del empleador</td><td class="n">${fmtMoney(contribTot)}</td></tr></tbody></table>
      ${sec(3, 'Remuneración bruta y deducciones')}
      <table><thead><tr><th>Concepto</th><th>Base / unidad</th><th class="n">Remunerativo</th><th class="n">No remunerativo</th><th class="n">Deducciones</th></tr></thead><tbody>${lineas.map(fila).join('')}
      <tr class="total"><td colspan="2">Totales</td><td class="n">${fmtMoney(bruto)}</td><td class="n">${fmtMoney(noRem)}</td><td class="n">${fmtMoney(round2(Number(l.aportes) + Number(l.descuentos)))}</td></tr></tbody></table>
      ${sec(4, 'Remuneración neta')}
      <div class="caja" style="display:flex;justify-content:space-between;align-items:center;margin-top:4px"><span>NETO A COBRAR<br><span class="chico">Son: ${escHtml(enLetras(neto))}.</span></span><b style="font-size:18px;white-space:nowrap">${fmtMoney(neto)}</b></div>
      ${l.observaciones ? `<p class="chico">${escHtml(l.observaciones)}</p>` : ''}
      <div class="rres"><div>
        <h3 class="rsec" style="margin-top:0">Resumen del costo laboral</h3>
        <table class="chico"><tbody><tr><td>Costo laboral total</td><td class="n"><b>${fmtMoney(costo)}</b></td></tr><tr><td>(−) Conceptos a cargo del empleador</td><td class="n">${fmtMoney(contribTot)}</td></tr>
        <tr><td>(=) Remuneración bruta${noRem ? ' y no remunerativos' : ''}</td><td class="n">${fmtMoney(round2(bruto + noRem))}</td></tr><tr><td>(−) Deducciones al trabajador</td><td class="n">${fmtMoney(round2(Number(l.aportes) + Number(l.descuentos)))}</td></tr>
        <tr class="total"><td>(=) Remuneración neta</td><td class="n">${fmtMoney(neto)}</td></tr></tbody></table></div>
        <div class="rtorta"><svg viewBox="0 0 100 100" width="104" height="104">${arcos}</svg>
        <div class="chico"><b>Composición del costo laboral total</b>${porciones.map(([n, v, color]) => `<div><i style="background:${color}"></i>${escHtml(n)}: <b>${pc(v)}</b> <span class="mut">${fmtMoney(v)}</span></div>`).join('')}</div></div></div>
      <div class="firma"><div>Firma del empleador</div><div>Recibí conforme · ${escHtml(e.nombre)}</div></div>`;
  };
  const CSS_RECIBO = `* { -webkit-print-color-adjust: exact; print-color-adjust: exact; } h3.rsec { margin: 9px 0 2px; font-size: 10.5px; color: #1e2a4a; border-bottom: 1px solid #cbd5e1; padding-bottom: 2px; }
    table { margin: 3px 0 4px; } td { padding: 2.5px 6px; } .caja { margin: 5px 0; padding: 7px 10px; } .cab { margin-bottom: 6px; padding-bottom: 7px; } .cab .doc b { font-size: 14px; }
    .rres { display: grid; grid-template-columns: 1fr 1.25fr; gap: 14px; margin-top: 8px; align-items: start; } .rtorta { display: flex; gap: 10px; align-items: center; }
    .rtorta i { display: inline-block; width: 8px; height: 8px; border-radius: 2px; margin-right: 5px; } .rtorta div div { margin-top: 2px; } .firma { margin-top: 44px; }`;
  /** Recibo para el cuerpo del mail (estilos en línea: los clientes de correo ignoran las hojas de estilo). */
  const mailRecibo = (l: SueldoLiquidacion) => {
    const e = l.empleados!; const td = 'padding:5px 8px;border-bottom:1px solid #e2e8f0;font-size:13px'; const n = `${td};text-align:right;white-space:nowrap`;
    const filas = (l.detalle || []).map((x) => `<tr><td style="${td}">${escHtml(x.concepto)}</td><td style="${n}">${x.tipo === 'desc' ? '' : fmtMoney(x.monto)}</td><td style="${n}">${x.tipo === 'desc' ? fmtMoney(x.monto) : ''}</td></tr>`).join('');
    return mailHtml(esReciboSac(l) ? `Recibo de aguinaldo · ${semestreLabel(l.periodo)}` : `Recibo de haberes · ${periodoLabel(l.periodo)}`, `${consorcio!.nombre} · ${e.nombre}${e.cuil ? ` · CUIL ${e.cuil}` : ''}`,
      `<table style="border-collapse:collapse;width:100%"><tr><th style="${td};text-align:left">Concepto</th><th style="${n}">Haberes</th><th style="${n}">Descuentos</th></tr>${filas}
      <tr><td style="${td};font-weight:bold">Totales</td><td style="${n};font-weight:bold">${fmtMoney(round2(Number(l.bruto) + Number(l.no_remunerativo)))}</td><td style="${n};font-weight:bold">${fmtMoney(round2(Number(l.aportes) + Number(l.descuentos)))}</td></tr></table>
      <p style="font-size:16px;margin:14px 0 4px">Neto a cobrar: <b>${fmtMoney(Number(l.neto))}</b></p>${l.fecha_pago ? `<p style="color:#64748b;margin:0">Fecha de pago: ${fmtDate(l.fecha_pago)}</p>` : ''}
      <p style="color:#64748b">Recibo N° ${String(l.recibo_nro).padStart(6, '0')}. Todos tus recibos quedan disponibles en el portal, entrando con este mismo mail.</p>`, { texto: 'Ver mis recibos', url: PORTAL_URL });
  };
  const enviarRecibos = (lista: SueldoLiquidacion[]) => run(async () => {
    const listos = lista.filter((l) => l.estado !== 'preliquidada');
    const conMail = listos.filter((l) => (l.empleados?.email || '').includes('@'));
    if (!listos.length) return 'Primero confirmá las liquidaciones: sólo se envían recibos confirmados o pagados.';
    if (!conMail.length) return 'Ningún empleado tiene mail cargado. Agregalo en la ficha del empleado.';
    const { error } = await supabase.from('cola_envios').insert(conMail.map((l) => ({ consorcio_id: l.consorcio_id, email: l.empleados!.email, nombre: l.empleados!.nombre, canal: 'mail', asunto: `${esReciboSac(l) ? `Recibo de aguinaldo ${semestreLabel(l.periodo)}` : `Recibo de haberes ${periodoLabel(l.periodo)}`} - ${consorcio!.nombre}`, html: mailRecibo(l) })));
    if (error) throw new Error(error.message);
    return `${conMail.length} recibo(s) encolado(s)${listos.length - conMail.length ? `; ${listos.length - conMail.length} sin mail` : ''}. Salen con el próximo procesamiento de Envíos de mail.`;
  });
  const imprimirRecibo = (l: SueldoLiquidacion) => imprimirHtml(`Recibo ${esReciboSac(l) ? 'aguinaldo ' : ''}${l.empleados?.nombre} ${l.periodo}`, dosCopias(l), CSS_RECIBO);
  /** Original para el empleador y duplicado para el empleado, cada uno en su hoja */
  const dosCopias = (l: SueldoLiquidacion) => ['ORIGINAL', 'DUPLICADO'].map((x) => `<div class="salto">${htmlRecibo(l, x)}</div>`).join('');
  const imprimirTodos = () => imprimirHtml(`Recibos ${periodo}`, liqsPeriodo.map(dosCopias).join(''), CSS_RECIBO);

  const exportarContador = () => exportCSV(`sueldos_${consorcio?.nombre}_${periodo}.csv`,
    ['Período', 'Recibo', 'Empleado', 'CUIL', 'Cargo', 'Categoría', 'Ingreso', 'Básico', 'Antigüedad', 'Adic. convenio', 'Adicionales', 'Hs 50%', 'Hs 100%', 'Horas extras $', 'SAC', 'Vacaciones $', 'Días vac.', 'Bruto', 'Aportes', 'No remunerativo', 'Otros desc.', 'Neto', 'Contribuciones', 'Costo total', 'Estado', 'Fecha pago'],
    liqsPeriodo.map((l) => [l.periodo, esReciboSac(l) ? 'Aguinaldo' : 'Mensual', l.empleados?.nombre, l.empleados?.cuil, l.empleados?.cargo, l.empleados?.categoria, l.empleados?.antiguedad_fecha, l.basico, l.antiguedad, l.adic_convenio, l.adicionales, l.horas_50, l.horas_100, l.horas_extras, l.sac, l.vacaciones, l.dias_vacaciones, l.bruto, l.aportes, l.no_remunerativo, l.descuentos, l.neto, l.contribuciones, l.costo_total, l.estado, l.fecha_pago]));

  if (!consorcio) return null;
  const liqsPeriodo = liqs.filter((l) => l.periodo === periodo).sort((a, b) => (a.empleados?.nombre || '').localeCompare(b.empleados?.nombre || '') || Number(esReciboSac(b)) - Number(esReciboSac(a)));
  // Libro de Sueldos: una sola línea por empleado, con el aguinaldo (si se liquidó aparte y está confirmado) sumado al mes
  const paraLibro = (() => {
    const suma = (a: SueldoLiquidacion, b: SueldoLiquidacion, k: 'sac' | 'bruto' | 'aportes' | 'neto' | 'contribuciones' | 'costo_total') => round2(Number(a[k]) + Number(b[k]));
    const sacs = liqsPeriodo.filter((l) => esReciboSac(l) && l.estado !== 'preliquidada');
    const mensuales = liqsPeriodo.filter((l) => !esReciboSac(l));
    const unidos = mensuales.map((l) => {
      const s = l.estado !== 'preliquidada' ? sacs.find((x) => x.empleado_id === l.empleado_id) : undefined;
      return s ? { ...l, sac: suma(l, s, 'sac'), bruto: suma(l, s, 'bruto'), aportes: suma(l, s, 'aportes'), neto: suma(l, s, 'neto'), contribuciones: suma(l, s, 'contribuciones'), costo_total: suma(l, s, 'costo_total'), detalle: [...(l.detalle || []), ...(s.detalle || [])] } : l;
    });
    return [...unidos, ...sacs.filter((s) => !mensuales.some((l) => l.empleado_id === s.empleado_id && l.estado !== 'preliquidada'))];
  })();
  const sum = (k: keyof SueldoLiquidacion) => round2(liqsPeriodo.reduce((a, l) => a + Number(l[k] || 0), 0));
  const pct = (k: string) => params[k] || 0;
  const categorias = [...new Set(escalas.map((x) => x.categoria))];
  const sinConfirmar = liqsPeriodo.filter((l) => l.estado === 'preliquidada').length;
  const porPagar = liqsPeriodo.filter((l) => l.estado === 'liquidada' && !l.gasto_id);
  // Escala vieja: la última vigencia cargada tiene más de 3 meses (las paritarias suelen actualizarla antes)
  const ultimaVigencia = escalas.map((x) => x.vigencia_desde).sort().pop();
  const escalaVieja = !!ultimaVigencia && (Date.now() - new Date(`${ultimaVigencia}T12:00:00`).getTime()) / 86400000 > 92;
  const ultimaPublicada = norm.fuentes.find((f) => f.ultimo_titulo);

  return (
    <div>
      <PageHeader title={`Sueldos · ${consorcio.nombre}`} subtitle="Personal del edificio, liquidación mensual, recibos y resumen para el contador"
        action={tab === 'empleados'
          ? <Button onClick={() => { setEditingEmp(null); setEmpForm({ ...empVacio }); setEmpModal(true); }}><Plus size={16} /> Nuevo empleado</Button>
          : tab === 'parametros' ? <Button onClick={guardarParametros} disabled={busy}><Save size={15} /> Guardar parámetros</Button>
          : tab === 'escala' ? null
          : <div className="flex gap-2 items-end flex-wrap">
              <div className="w-40"><Input label="Período" type="month" value={periodo} onChange={setPeriodo} /></div>
              {tab === 'liquidaciones' && <Button onClick={preliquidar} disabled={busy}><Calculator size={15} /> Liquidar el mes</Button>}
              {tab === 'liquidaciones' && esMesSac(periodo) && <Button variant="secondary" onClick={liquidarSac} disabled={busy}><Receipt size={15} /> Recibo de aguinaldo</Button>}
              {tab === 'liquidaciones' && consorcios.length > 1 && <Button variant="secondary" onClick={liquidarTodos} disabled={busy}><Layers size={15} /> Todos los consorcios</Button>}
              {liqsPeriodo.length > 0 && <Button variant="secondary" onClick={imprimirTodos}><Printer size={15} /> Recibos</Button>}
              {liqsPeriodo.some((l) => l.estado !== 'preliquidada') && <Button variant="secondary" onClick={() => enviarRecibos(liqsPeriodo)} disabled={busy}><Send size={15} /> Enviar recibos</Button>}
              {liqsPeriodo.some((l) => l.estado !== 'preliquidada') && <Button variant="secondary" onClick={() => setLsd(true)}><Download size={15} /> Libro de Sueldos (TXT)</Button>}
              {liqsPeriodo.length > 0 && <Button variant="secondary" onClick={exportarContador}><Download size={15} /> Para el contador</Button>}
            </div>} />

      {msg && <div className={`text-sm rounded-lg px-4 py-2.5 mb-4 ${msg.startsWith('Error') ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700'}`}>{msg}</div>}

      <Tabs active={tab} onChange={setTab} tabs={[
        { key: 'liquidaciones', label: 'Liquidaciones', badge: liqsPeriodo.length },
        { key: 'aportes', label: 'Aportes y contribuciones' },
        { key: 'empleados', label: 'Empleados', badge: empleados.filter((e) => e.activo).length },
        { key: 'escala', label: 'Escala convenio', badge: categorias.length || undefined },
        { key: 'parametros', label: 'Parámetros' },
      ]} />

      <AvisosNormativa norm={norm} administracionId={admId} escalas={escalas} usuario={usuario} superadmin={superadmin} onIrEscala={() => setTab('escala')} onCambio={(m) => { if (m) setMsg(m); load(); }} />
      {escalaVieja && norm.pendientes.length === 0 && (tab === 'liquidaciones' || tab === 'escala') && (
        <div className="text-sm rounded-lg px-4 py-2.5 mb-4 bg-amber-50 text-amber-800">
          La última escala cargada rige desde el {fmtDate(ultimaVigencia!)}.{ultimaPublicada ? <> Última publicación oficial detectada: <a href={ultimaPublicada.ultimo_link || ultimaPublicada.url} target="_blank" rel="noreferrer" className="underline font-medium">{ultimaPublicada.ultimo_titulo}</a>.</> : ''} Verificá que esté al día antes de liquidar.
        </div>
      )}

      {tab === 'liquidaciones' && <Ayuda id="sueldos_liq" titulo="Cómo liquidar los sueldos del mes y qué hacer después">
        <ol>
          <li><b>Liquidar el mes</b>: arma un recibo por empleado activo con básico, antigüedad y adicionales. En junio y diciembre incluye el SAC. Con <b>Todos los consorcios</b> lo hace en todos los edificios a la vez.</li>
          <li><b>Planilla de novedades</b>: horas extras, vacaciones y descuentos de todos los empleados en una sola grilla (o el lápiz, de a uno). Después <b>Confirmar todos</b>.</li>
          <li><b>Recibo</b>: imprimilo por duplicado, el empleado firma uno ("recibí conforme") y se lo guarda; el otro queda en el legajo. Se paga hasta el 4º día hábil del mes siguiente.</li>
          <li><b>Pagar todos</b> (o Pagar, de a uno): registra la salida de caja y mete el costo total (sueldo + cargas) como gasto de las expensas del mes.</li>
          <li><b>Después, antes del día 9 del mes siguiente</b>: presentar el F.931 en ARCA (o mandarle el CSV "Para el contador" al liquidador) y pagar aportes y contribuciones con el VEP; pagar la cuota sindical (SUTERH) y FATERYH con sus boletas. Ver pestaña "Aportes y contribuciones".</li>
        </ol>
      </Ayuda>}
      {tab === 'aportes' && <Ayuda id="sueldos_aportes" titulo="Qué se presenta y dónde con estos números">
        <ul>
          <li><b>F.931 (ARCA → Declaración en línea / Libro de Sueldos Digital)</b>: vence el día 9 del mes siguiente (o hábil siguiente). Se genera el VEP y se paga por home banking del consorcio. Incluye jubilación, PAMI, obra social, asignaciones y ART.</li>
          <li><b>SUTERH (cuota sindical) y FATERYH</b>: boletas desde los sitios del sindicato y de FATERYH, mismo vencimiento aproximado.</li>
          <li><b>Seguro de vida obligatorio</b>: lo cobra la aseguradora con la ART o aparte; cargá la póliza en el Legajo del consorcio.</li>
          <li>Si lo hace el contador, mandale el botón "Para el contador" del período: tiene todo lo que necesita.</li>
        </ul>
      </Ayuda>}
      {tab === 'empleados' && <Ayuda id="sueldos_emp" titulo="Alta y baja de personal">
        <ul>
          <li><b>Alta</b>: antes del primer día de trabajo, darlo de alta en ARCA (Simplificación Registral → Empleadores) y avisar a la ART. Después cargalo acá con fecha de ingreso, CUIL, categoría y obra social.</li>
          <li><b>Baja</b>: cargale la fecha de egreso (queda inactivo pero conserva sus recibos) y dar la baja en ARCA dentro de los 5 días. La liquidación final (vacaciones no gozadas, SAC proporcional, indemnización) conviene que la revise el liquidador.</li>
        </ul>
      </Ayuda>}
      {tab === 'escala' && <Ayuda id="sueldos_esc" titulo="Cuándo actualizar la escala">
        <p>El sistema vigila las publicaciones oficiales y avisa arriba de esta pantalla cuando sale una escala nueva. Cada vez que sale una paritaria del convenio de encargados (CCT 589/10, SUTERH), cargá el nuevo básico de cada categoría con la fecha desde la que rige: pegando la tabla, aplicando el porcentaje de aumento, o con el botón Aplicar del aviso si ya trae los valores. Los recibos de períodos anteriores siguen usando la escala vieja. Si preferís no usar escala, dejá el básico en cada empleado.</p>
      </Ayuda>}
      {!loading && tab === 'liquidaciones' && <PasosSueldos consorcio={consorcio} periodo={periodo} empleados={empleados} liqs={liqs} params={params} escalaVieja={escalaVieja} busy={busy}
        onLiquidar={preliquidar} onPlanilla={abrirPlanilla} onConfirmar={confirmarTodas} onPagar={() => { setFechaPago(hoyISO()); setPagarLote(true); }} onLsd={() => setLsd(true)} onIr={setTab} onMsg={setMsg} muevePlata={muevePlata} />}
      {loading ? <Spinner /> : tab === 'liquidaciones' ? (
        liqsPeriodo.length === 0 ? (
          <Card><EmptyState icon={<WalletCards size={28} />} title={`No hay liquidaciones para ${periodoLabel(periodo)}`} subtitle='"Liquidar el mes" genera el recibo de cada empleado activo con básico, antigüedad y adicionales. Después cargás horas extras o vacaciones en la planilla de novedades.' /></Card>
        ) : (
          <Card>
            {(sinConfirmar > 0 || porPagar.length > 0) && (
              <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-slate-100 bg-slate-50 rounded-t-xl">
                <span className="text-sm text-slate-500 mr-1">En lote:</span>
                {sinConfirmar > 0 && <Button size="sm" variant="secondary" onClick={abrirPlanilla} disabled={busy}><ListChecks size={14} /> Planilla de novedades</Button>}
                {sinConfirmar > 0 && <Button size="sm" variant="secondary" onClick={confirmarTodas} disabled={busy}><CheckCheck size={14} /> Confirmar todos ({sinConfirmar})</Button>}
                {muevePlata && porPagar.length > 0 && <Button size="sm" onClick={() => { setFechaPago(hoyISO()); setPagarLote(true); }} disabled={busy}><Receipt size={14} /> Pagar todos ({porPagar.length})</Button>}
              </div>
            )}
            <Table headers={['Empleado', 'Básico', 'Antig.', 'Adic.', 'Hs extras', 'SAC', 'Vac.', 'Bruto', 'Aportes', 'No rem.', 'Neto', 'Costo total', 'Estado', '']}
              footer={<tr className="bg-slate-50 font-bold"><Td>Totales</Td><Td>{fmtMoney(sum('basico'))}</Td><Td>{fmtMoney(sum('antiguedad'))}</Td><Td>{fmtMoney(round2(sum('adicionales') + sum('adic_convenio')))}</Td><Td>{fmtMoney(sum('horas_extras'))}</Td><Td>{fmtMoney(sum('sac'))}</Td><Td>{fmtMoney(sum('vacaciones'))}</Td><Td>{fmtMoney(sum('bruto'))}</Td><Td className="text-red-500">-{fmtMoney(sum('aportes'))}</Td><Td>{fmtMoney(sum('no_remunerativo'))}</Td><Td>{fmtMoney(sum('neto'))}</Td><Td>{fmtMoney(sum('costo_total'))}</Td><Td colSpan={2} /></tr>}>
              {liqsPeriodo.map((l) => (
                <tr key={l.id} className="hover:bg-slate-50">
                  <Td className="font-medium">{l.empleados?.nombre}{esReciboSac(l) && <> <Badge color="purple">aguinaldo</Badge></>}<div className="text-xs text-slate-400">{esReciboSac(l) ? `SAC ${semestreLabel(l.periodo)}` : l.empleados?.categoria || l.empleados?.cargo}{l.dias_trabajados ? ` · ${l.dias_trabajados}/30 días` : ''}</div></Td>
                  <Td>{fmtMoney(Number(l.basico))}</Td>
                  <Td>{fmtMoney(Number(l.antiguedad))}</Td>
                  <Td>{fmtMoney(round2(Number(l.adicionales) + Number(l.adic_convenio)))}</Td>
                  <Td>{Number(l.horas_extras) ? <>{fmtMoney(Number(l.horas_extras))}<div className="text-xs text-slate-400">{l.horas_50}h50 · {l.horas_100}h100</div></> : '—'}</Td>
                  <Td>{Number(l.sac) ? fmtMoney(Number(l.sac)) : '—'}</Td>
                  <Td>{Number(l.vacaciones) ? fmtMoney(Number(l.vacaciones)) : '—'}</Td>
                  <Td className="font-medium">{fmtMoney(Number(l.bruto))}</Td>
                  <Td className="text-red-500">-{fmtMoney(Number(l.aportes))}</Td>
                  <Td>{fmtMoney(Number(l.no_remunerativo))}</Td>
                  <Td className="font-semibold">{fmtMoney(Number(l.neto))}</Td>
                  <Td className="text-slate-500">{fmtMoney(Number(l.costo_total))}</Td>
                  <Td><Badge color={l.estado === 'pagada' ? 'green' : l.estado === 'liquidada' ? 'blue' : 'amber'}>{l.estado}</Badge>{l.fecha_pago && <div className="text-xs text-slate-400">{fmtDate(l.fecha_pago)}</div>}</Td>
                  <Td>
                    <div className="flex gap-1 items-center">
                      <button title="Recibo" onClick={() => imprimirRecibo(l)} className="p-1.5 rounded text-slate-500 hover:bg-slate-100"><FileText size={14} /></button>
                      {l.estado !== 'preliquidada' && <button title={l.empleados?.email ? `Enviar recibo a ${l.empleados.email}` : 'El empleado no tiene mail cargado'} onClick={() => enviarRecibos([l])} className="p-1.5 rounded text-slate-500 hover:bg-slate-100"><Send size={14} /></button>}
                      {l.estado === 'preliquidada' && <>
                        <button title="Novedades" onClick={() => abrirNovedades(l)} className="p-1.5 rounded text-teal-600 hover:bg-teal-50"><Pencil size={14} /></button>
                        <Button size="sm" variant="secondary" onClick={() => confirmarLiq(l)}>Confirmar</Button>
                      </>}
                      {l.estado === 'liquidada' && <>
                        {muevePlata && <Button size="sm" onClick={() => { setFechaPago(hoyISO()); setPagarTarget(l); }}><Receipt size={13} /> Pagar</Button>}
                        <button title="Volver a editar" onClick={() => volverAPreliquidada(l)} className="text-xs text-slate-400 underline">editar</button>
                      </>}
                      {l.estado === 'pagada' && muevePlata && <button title="Anular el pago para corregir el recibo" onClick={() => setAnularTarget(l)} className="p-1.5 rounded text-amber-600 hover:bg-amber-50"><Undo2 size={14} /></button>}
                      {l.estado !== 'pagada' && <button onClick={() => setBorrarLiq(l)} className="p-1.5 rounded text-red-400 hover:bg-red-50"><Trash2 size={14} /></button>}
                    </div>
                  </Td>
                </tr>
              ))}
            </Table>
          </Card>
        )
      ) : tab === 'aportes' ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-4">
            <Card className="p-5"><p className="text-xs text-slate-400">Aportes retenidos al personal · {periodoLabel(periodo)}</p><p className="text-xl font-bold text-slate-800">{fmtMoney(sum('aportes'))}</p><p className="text-xs text-slate-400 mt-1">Jubilación {pct('ap_jubilacion')}% · PAMI {pct('ap_ley19032')}% · O. social {pct('ap_obra_social')}% · Sindicato {pct('ap_sindicato')}% · FATERYH {pct('ap_fateryh')}%{pct('ap_fmvdd') ? ` · FMVDD ${pct('ap_fmvdd')}%` : ''}{pct('ap_seguro_vida') ? ` · Seg. vida ${pct('ap_seguro_vida')}%` : ''}</p></Card>
            <Card className="p-5"><p className="text-xs text-slate-400">Contribuciones patronales</p><p className="text-xl font-bold text-slate-800">{fmtMoney(sum('contribuciones'))}</p><p className="text-xs text-slate-400 mt-1">SIPA {pct('co_sipa')}% · PAMI {pct('co_ley19032')}% · O. social {pct('co_obra_social')}% · FATERYH {pct('co_fateryh')}% · ART {pct('co_art_pct')}%{pct('co_art_fijo') ? ` + ${fmtMoney(pct('co_art_fijo'))}` : ''}{pct('co_seguro_vida') ? ` · Seg. vida ${fmtMoney(pct('co_seguro_vida'))}` : ''}</p></Card>
            <Card className="p-5"><p className="text-xs text-slate-400">Total a depositar (F.931 + sindicato)</p><p className="text-xl font-bold text-teal-600">{fmtMoney(round2(sum('aportes') + sum('contribuciones')))}</p><p className="text-xs text-slate-400 mt-1">Sobre una masa remunerativa de {fmtMoney(sum('bruto'))}</p></Card>
          </div>
          <Card>
            <h3 className="font-semibold text-slate-700 mb-3">Detalle por concepto · {periodoLabel(periodo)}</h3>
            <Table headers={['Concepto', 'Quién lo paga', '%', 'Importe']}>
              {[['Jubilación (SIPA)', 'Empleado', 'ap_jubilacion'], ['Ley 19.032 (PAMI)', 'Empleado', 'ap_ley19032'], ['Obra social', 'Empleado', 'ap_obra_social'], ['Cuota sindical SUTERH', 'Empleado', 'ap_sindicato'], ['FATERYH Caja protección familia', 'Empleado', 'ap_fateryh'], ['FATERYH FMVDD (art. 27)', 'Empleado', 'ap_fmvdd'], ['Seguro de vida entera', 'Empleado', 'ap_seguro_vida'],
                ['Jubilación + asignaciones + FNE', 'Consorcio', 'co_sipa'], ['Ley 19.032 (PAMI)', 'Consorcio', 'co_ley19032'], ['Obra social', 'Consorcio', 'co_obra_social'], ['FATERYH', 'Consorcio', 'co_fateryh'], ['ART', 'Consorcio', 'co_art_pct']].map(([n, q, k]) => (
                <tr key={k} className="hover:bg-slate-50"><Td>{n}</Td><Td className="text-slate-500">{q}</Td><Td>{pct(k)}%</Td><Td className="font-medium">{fmtMoney(round2(sum('bruto') * pct(k) / 100))}</Td></tr>
              ))}
              {(pct('co_art_fijo') > 0 || pct('co_seguro_vida') > 0) && <tr><Td>ART cuota fija + seguro de vida</Td><Td className="text-slate-500">Consorcio</Td><Td>—</Td><Td className="font-medium">{fmtMoney(round2((pct('co_art_fijo') + pct('co_seguro_vida')) * liqsPeriodo.length))}</Td></tr>}
            </Table>
            <p className="text-xs text-slate-400 mt-3">Los porcentajes se editan en la pestaña Parámetros. La presentación del F.931 en ARCA la hace el contador con la exportación "Para el contador".</p>
          </Card>
        </>
      ) : tab === 'empleados' ? (
        empleados.length === 0 ? <Card><EmptyState icon={<Users size={28} />} title="Sin empleados cargados" /></Card> : (
          <Card>
            <Table headers={['Nombre', 'CUIL', 'Cargo / categoría', 'Básico', 'Ingreso', 'Antig.', 'Vac./año', 'Adicionales', 'Vivienda', 'Estado', '']}>
              {empleados.map((e) => {
                const esc = basicoEscala(e);
                const anios = aniosAntiguedad(e.antiguedad_fecha);
                return (
                  <tr key={e.id} className="hover:bg-slate-50">
                    <Td className="font-medium">{e.nombre}</Td>
                    <Td className="font-mono text-xs">{e.cuil || '—'}</Td>
                    <Td className="capitalize">{e.cargo.replace('_', ' ')}<div className="text-xs text-slate-400 normal-case">{e.categoria || ''}</div></Td>
                    <Td className="font-semibold">{e.usar_escala ? (esc ? <>{fmtMoney(Number(esc))}<div className="text-xs text-slate-400">escala</div></> : <span className="text-red-500 text-xs">sin escala</span>) : fmtMoney(Number(e.sueldo_basico))}</Td>
                    <Td>{fmtDate(e.antiguedad_fecha)}</Td>
                    <Td>{anios} años</Td>
                    <Td>{diasVacaciones(anios)} días</Td>
                    <Td className="text-xs text-slate-500">{[e.adic_titulo && 'título', e.adic_vidrios && 'vidrios', e.adic_residuos && 'residuos', e.adic_jardin && 'jardín'].filter(Boolean).join(', ') || '—'}</Td>
                    <Td>{e.vive_en_edificio ? 'Sí' : 'No'}</Td>
                    <Td><Badge color={e.activo ? 'green' : 'slate'}>{e.activo ? 'activo' : 'baja'}</Badge></Td>
                    <Td><div className="flex gap-1">
                      <button onClick={() => { setEditingEmp(e); setEmpForm({ conceptos: aForm(e.conceptos), nombre: e.nombre, cuil: e.cuil || '', cargo: e.cargo, categoria: e.categoria || '', usar_escala: e.usar_escala, sueldo_basico: String(e.sueldo_basico), antiguedad_fecha: e.antiguedad_fecha || '', fecha_egreso: e.fecha_egreso || '', vive_en_edificio: e.vive_en_edificio, jornada: e.jornada || 'completa', email: e.email || '', obra_social: e.obra_social || '', cbu: e.cbu || '', adic_titulo: e.adic_titulo, adic_vidrios: e.adic_vidrios, adic_residuos: e.adic_residuos, adic_jardin: e.adic_jardin, activo: e.activo }); setEmpModal(true); }} className="p-1.5 rounded text-teal-600 hover:bg-teal-50"><Pencil size={14} /></button>
                      <button onClick={() => setDeleteEmp(e)} className="p-1.5 rounded text-red-400 hover:bg-red-50"><Trash2 size={14} /></button>
                    </div></Td>
                  </tr>
                );
              })}
            </Table>
          </Card>
        )
      ) : tab === 'escala' ? (
        <>
          <EscalaRapida norm={norm} administracionId={admId} escalas={escalas} usuario={usuario} superadmin={superadmin} onCambio={(m) => { if (m) setMsg(m); load(); }} />
          <Card className="mb-4 p-5">
            <h3 className="font-semibold text-slate-700 mb-1">Cargar una categoría a mano</h3>
            <p className="text-xs text-slate-400 mb-3">Una fila por categoría y fecha de vigencia. En cada paritaria cargás la nueva vigencia; las anteriores quedan para liquidar períodos viejos. Los empleados con "usar escala" toman el básico de acá.</p>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 items-end">
              <Input label="Categoría" value={escForm.categoria} onChange={(v) => setEscForm({ ...escForm, categoria: v })} placeholder="Encargado permanente c/viv." />
              <Input label="Básico" type="number" step="0.01" value={escForm.basico} onChange={(v) => setEscForm({ ...escForm, basico: v })} />
              <Input label="Vigencia desde" type="date" value={escForm.vigencia_desde} onChange={(v) => setEscForm({ ...escForm, vigencia_desde: v })} />
              <Input label="Notas" value={escForm.notas} onChange={(v) => setEscForm({ ...escForm, notas: v })} placeholder="Paritaria oct/26" />
              <Button onClick={guardarEscala} disabled={busy}><Plus size={15} /> Guardar</Button>
            </div>
          </Card>
          <Card>
            <Table headers={['Categoría', 'Básico', 'Vigencia desde', 'Notas', '']}>
              {escalas.map((x) => (
                <tr key={x.id} className="hover:bg-slate-50">
                  <Td className="font-medium">{x.categoria}</Td><Td className="font-semibold">{fmtMoney(Number(x.basico))}</Td><Td>{fmtDate(x.vigencia_desde)}</Td><Td className="text-slate-500">{x.notas || ''}</Td>
                  <Td><button onClick={() => run(async () => { await supabase.from('convenio_escalas').delete().eq('id', x.id); })} className="p-1.5 rounded text-red-400 hover:bg-red-50"><Trash2 size={14} /></button></Td>
                </tr>
              ))}
              {escalas.length === 0 && <tr><Td colSpan={5} className="text-center text-slate-400 py-8">Sin escala cargada. Podés seguir usando el básico de cada empleado.</Td></tr>}
            </Table>
          </Card>
          <FuentesNormativa norm={norm} superadmin={superadmin} />
        </>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {(['aportes', 'contribuciones', 'convenio'] as const).map((g) => (
            <Card key={g}>
              <h3 className="font-semibold text-slate-700 capitalize mb-3">{g === 'convenio' ? 'Convenio y adicionales' : g === 'aportes' ? 'Aportes del empleado (%)' : 'Contribuciones del consorcio'}</h3>
              <div className="space-y-3">
                {parametros.filter((p) => p.grupo === g).map((p) => (
                  <Input key={p.clave} label={p.descripcion} type="number" step="0.01" value={paramEdit[p.clave] ?? ''} onChange={(v) => setParamEdit({ ...paramEdit, [p.clave]: v })} />
                ))}
              </div>
            </Card>
          ))}
          <p className="text-xs text-slate-400 lg:col-span-3">Los valores por defecto son los habituales del convenio de encargados; confirmalos con el contador (ART y seguro de vida dependen de la póliza del consorcio). Los adicionales en $ se actualizan con cada paritaria.</p>
        </div>
      )}

      {/* ---------- Modales ---------- */}
      {lsd && <LibroSueldos consorcio={consorcio} periodo={periodo} liqs={paraLibro} onClose={() => setLsd(false)} onSaved={load} />}
      <Modal open={empModal} onClose={() => setEmpModal(false)} title={editingEmp ? 'Editar empleado' : 'Nuevo empleado'} size="lg">
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
          <div className="col-span-2"><Input label="Nombre y apellido" ayuda={"Como figura en el alta de ARCA y en el recibo."} value={empForm.nombre} onChange={(v) => setEmpForm({ ...empForm, nombre: v })} required /></div>
          <Input label="CUIL" ayuda={"Los 11 números del CUIL. Sin CUIL no se puede armar el Libro de Sueldos ni el F.931."} value={empForm.cuil} onChange={(v) => setEmpForm({ ...empForm, cuil: v })} />
          <Select label="Cargo" ayuda={"Tarea que cumple. Es informativo: el sueldo sale de la categoría del convenio."} value={empForm.cargo} onChange={(v) => setEmpForm({ ...empForm, cargo: v })} options={cargos.map((c) => ({ value: c, label: c.replace('_', ' ') }))} />
          {categorias.length ? <Select label="Categoría convenio" ayuda={"Cargo y categoría del edificio según la escala del convenio. Al elegirla, el básico se toma solo de la escala y se actualiza con cada escala nueva."} value={empForm.categoria} onChange={(v) => setEmpForm({ ...empForm, categoria: v, usar_escala: !!v })} placeholder="— Sin categoría —" options={categorias.map((c) => ({ value: c, label: c }))} />
            : <Input label="Categoría convenio" ayuda={"Cargo y categoría del edificio, igual que en la escala del convenio. Cuando cargues la escala vas a poder elegirla de una lista."} value={empForm.categoria} onChange={(v) => setEmpForm({ ...empForm, categoria: v })} placeholder="Encargado permanente c/viv." />}
          <Select label="Jornada" ayuda={"Completa, media o por hora. Sale en el recibo; el importe lo define el básico."} value={empForm.jornada} onChange={(v) => setEmpForm({ ...empForm, jornada: v })} options={[{ value: 'completa', label: 'Completa' }, { value: 'media', label: 'Media jornada' }, { value: 'por_hora', label: 'Por hora' }]} />
          <Input label={empForm.usar_escala ? 'Básico (lo toma de la escala)' : 'Sueldo básico'} ayuda={"Básico mensual sin antigüedad ni adicionales. Si está tildado \"Usar básico de escala\", este número no se usa: manda la escala."} type="number" step="0.01" value={empForm.sueldo_basico} onChange={(v) => setEmpForm({ ...empForm, sueldo_basico: v })} />
          <Input label="Fecha de ingreso" ayuda={"La del alta en ARCA. Define la antigüedad, los días de vacaciones y el aguinaldo proporcional."} type="date" value={empForm.antiguedad_fecha} onChange={(v) => setEmpForm({ ...empForm, antiguedad_fecha: v })} />
          <Input label="Fecha de egreso" ayuda={"Sólo si dejó de trabajar. Al cargarla queda inactivo y no se liquida más; conserva sus recibos."} type="date" value={empForm.fecha_egreso} onChange={(v) => setEmpForm({ ...empForm, fecha_egreso: v, activo: v ? false : empForm.activo })} />
          <Input label="Obra social" ayuda={"Nombre de la obra social. Sale en el recibo."} value={empForm.obra_social} onChange={(v) => setEmpForm({ ...empForm, obra_social: v })} placeholder="OSPERYH" />
          <div className="col-span-2"><Input label="CBU para el pago" ayuda={"Cuenta donde se le transfiere el sueldo. Es un dato de consulta: el sistema no hace la transferencia."} value={empForm.cbu} onChange={(v) => setEmpForm({ ...empForm, cbu: v })} /></div>
          <div className="col-span-2"><Input label="Mail (recibe el recibo y lo ve desde el portal)" ayuda={"Con este mail recibe el recibo y entra al portal a ver todos sus recibos. Opcional."} type="email" value={empForm.email} onChange={(v) => setEmpForm({ ...empForm, email: v })} /></div>
          <div className="col-span-full pt-2 border-t border-slate-100">
            <p className="text-sm font-medium text-slate-600 mb-1.5">Conceptos fijos de todos los meses<Ayudita texto="Importes propios de este empleado que se repiten cada mes: plus de cocheras, pileta, clasificación de residuos, un descuento fijo. Salen con su nombre en cada recibo nuevo." /></p>
            <EditorConceptos value={empForm.conceptos} onChange={(v) => setEmpForm({ ...empForm, conceptos: v })} vacio="Sin conceptos fijos. Los de un solo mes se cargan en el recibo, con el lápiz." />
          </div>
          <div className="col-span-full grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-100">
            {([['usar_escala', 'Usar básico de escala', 'Toma el básico de la escala del convenio según la categoría, y lo actualiza solo con cada escala nueva.'],
              ['adic_titulo', 'Adicional título', 'Suma cada mes el adicional por título cargado en Parámetros.'], ['adic_vidrios', 'Limpieza de vidrios', 'Suma cada mes el adicional por limpieza de vidrios cargado en Parámetros.'],
              ['adic_residuos', 'Retiro de residuos', 'Suma cada mes el adicional por retiro de residuos cargado en Parámetros.'], ['adic_jardin', 'Jardín', 'Suma cada mes el adicional por jardín cargado en Parámetros.'],
              ['vive_en_edificio', 'Vive en el edificio', 'Tildalo si tiene vivienda en el edificio. Si no la tiene, se le suma el valor vivienda cargado en Parámetros.'],
              ['activo', 'Activo', 'Sólo los activos se liquidan al tocar "Liquidar el mes".']] as [Exclude<keyof typeof empVacio, 'conceptos'>, string, string][]).map(([k, l, ay]) => (
              <label key={k} className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={!!empForm[k]} onChange={(e) => setEmpForm({ ...empForm, [k]: e.target.checked })} className="rounded" /> <span>{l}<Ayudita texto={ay} /></span></label>
            ))}
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-5"><Button variant="secondary" onClick={() => setEmpModal(false)}>Cancelar</Button><Button onClick={saveEmp} disabled={busy}>Guardar</Button></div>
      </Modal>

      <Modal open={!!novModal} onClose={() => setNovModal(null)} title={`Novedades · ${novModal?.empleados?.nombre} · ${novModal ? periodoLabel(novModal.periodo) : ''}`} size="lg">
        {nov && novModal?.empleados && (() => {
          const e = novModal.empleados;
          const anios = aniosAntiguedad(e.antiguedad_fecha, `${novModal.periodo}-28`);
          if (esReciboSac(novModal)) return <>
            <div className="grid grid-cols-1 gap-4">
              <Input label="Importe del aguinaldo (bruto)" ayuda={"Dejalo vacío para que lo calcule: 50% de la mejor remuneración del semestre, proporcional si ingresó en el semestre. Escribí un monto sólo si tenés que corregirlo."} type="number" step="0.01" value={nov.sac_monto} onChange={(v) => setNov({ ...nov, sac_monto: v })} placeholder="Vacío = calcularlo" />
              <div>
                <Input label="Bonificación anual (Res. 1934/2015)" ayuda={"Bonificación de los encargados de edificio: 20% del básico, remunerativa, que se paga con el aguinaldo. En diciembre se agrega sola; acá podés corregirla, quitarla (dejando vacío) o cargarla en otro mes."} type="number" step="0.01" value={nov.bonif} onChange={(v) => setNov({ ...nov, bonif: v })} placeholder="Sin bonificación" />
                <button type="button" className="text-xs text-teal-700 hover:text-teal-900 mt-1" onClick={() => setNov({ ...nov, bonif: String(bonifSugerida(e, novModal.periodo)) })}>Poner el {Number(params.cv_bonif_anual_pct ?? 20)}% del básico ({fmtMoney(bonifSugerida(e, novModal.periodo))})</button>
              </div>
              <div>
                <p className="text-sm font-medium text-slate-600 mb-1.5">Otros conceptos en este recibo</p>
                <EditorConceptos value={nov.conceptos} onChange={(v) => setNov({ ...nov, conceptos: v })} vacio="Sin otros conceptos." />
              </div>
              <Textarea label="Observaciones (salen en el recibo)" value={nov.observaciones} onChange={(v) => setNov({ ...nov, observaciones: v })} rows={2} />
            </div>
            <p className="text-xs text-slate-400 mt-3">Recibo sólo de aguinaldo ({semestreLabel(novModal.periodo)}). Los aportes se calculan sobre este importe. Si al cerrar el mes la remuneración resulta mayor, el sistema avisa la diferencia para sumarla en el recibo del mes.</p>
            <div className="flex justify-end gap-2 mt-5"><Button variant="secondary" onClick={() => setNovModal(null)}>Cancelar</Button><Button onClick={aplicarNovedades} disabled={busy}>Recalcular recibo</Button></div>
          </>;
          return <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <Input label="Básico del mes" ayuda={"Básico usado en este recibo. Cambialo sólo si este mes fue distinto (por ejemplo, trabajó parte del mes)."} type="number" step="0.01" value={nov.basico} onChange={(v) => setNov({ ...nov, basico: v })} />
              <Input label="Adicionales rem. ($)" ayuda={"Importes remunerativos extra de este mes, en pesos (suplencias, plus acordado). Pagan aportes y cuentan para el aguinaldo."} type="number" step="0.01" value={nov.adicionales} onChange={(v) => setNov({ ...nov, adicionales: v })} />
              <Input label="Horas extras 50%" ayuda={"Cantidad de horas, no pesos. Son las extras de días hábiles; el sistema las valoriza."} type="number" step="0.5" value={nov.horas_50} onChange={(v) => setNov({ ...nov, horas_50: v })} />
              <Input label="Horas extras 100%" ayuda={"Cantidad de horas, no pesos. Son las de sábados después de las 13, domingos y feriados."} type="number" step="0.5" value={nov.horas_100} onChange={(v) => setNov({ ...nov, horas_100: v })} />
              <Input label={`Días de vacaciones (le corresponden ${diasVacaciones(anios)})`} ayuda={"Días de vacaciones tomados en este mes. Suma el plus vacacional; dejalo vacío si no se tomó vacaciones."} type="number" value={nov.dias_vacaciones} onChange={(v) => setNov({ ...nov, dias_vacaciones: v })} />
              <Input label="No remunerativo ($)" ayuda={"Sumas que no pagan aportes, en pesos. Se suman al neto. Si no sabés si un concepto es remunerativo, consultalo antes de cargarlo acá."} type="number" step="0.01" value={nov.no_remunerativo} onChange={(v) => setNov({ ...nov, no_remunerativo: v })} />
              <Input label="Otros descuentos ($)" ayuda={"Adelantos de sueldo, embargos u otros descuentos, en pesos. Se restan del neto."} type="number" step="0.01" value={nov.descuentos} onChange={(v) => setNov({ ...nov, descuentos: v })} placeholder="Adelantos, embargos" />
              <div className="flex flex-col gap-1 pt-5">
                <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={nov.sac} onChange={(ev) => setNov({ ...nov, sac: ev.target.checked })} className="rounded" /> <span>Liquidar SAC<Ayudita texto="Aguinaldo. En junio y diciembre viene tildado. El importe se calcula solo; escribí un monto únicamente si tenés que corregirlo a mano." /></span></label>
                {nov.sac && <input type="number" step="0.01" placeholder="Monto (vacío = 50% del mejor mes del semestre)" value={nov.sac_monto} onChange={(ev) => setNov({ ...nov, sac_monto: ev.target.value })} className="text-sm border border-slate-200 rounded px-2 py-1" />}
              </div>
              <Input label="Días trabajados (de 30)" ayuda={"Sólo si el mes fue incompleto: ingresó o se fue a mitad de mes, o tuvo días sin goce de sueldo. Básico, antigüedad y adicionales de convenio se pagan en proporción. Vacío = mes completo."} type="number" value={nov.dias_trabajados} onChange={(v) => setNov({ ...nov, dias_trabajados: v })} placeholder="Mes completo" />
              <div className="col-span-2">
                <Input label="Bonificación anual (Res. 1934/2015)" ayuda={"Bonificación de los encargados: 20% del básico, remunerativa, que se paga con el aguinaldo de diciembre. Si el aguinaldo va en un recibo aparte, se carga allá y acá queda vacío."} type="number" step="0.01" value={nov.bonif} onChange={(v) => setNov({ ...nov, bonif: v })} placeholder="Sin bonificación" />
                <button type="button" className="text-xs text-teal-700 hover:text-teal-900 mt-1" onClick={() => setNov({ ...nov, bonif: String(bonifSugerida(e, novModal.periodo)) })}>Poner el {Number(params.cv_bonif_anual_pct ?? 20)}% del básico</button>
              </div>
              <div className="col-span-full">
                <p className="text-sm font-medium text-slate-600 mb-1.5">Conceptos con nombre<Ayudita texto="Renglones propios de este recibo, con el nombre que quieras: plus, bono de paritaria, feriado trabajado, embargo. Elegí si es remunerativo (paga aportes y cuenta para el aguinaldo), no remunerativo o descuento." /></p>
                <EditorConceptos value={nov.conceptos} onChange={(v) => setNov({ ...nov, conceptos: v })} vacio="Sin conceptos propios en este recibo." />
              </div>
              {(e.fecha_egreso || '').slice(0, 7) === novModal.periodo && <div className="col-span-full rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 flex flex-wrap items-center gap-3">
                <span className="flex-1 min-w-[220px]">Dejó de trabajar el {fmtDate(e.fecha_egreso)}: éste es su recibo final.</span>
                <Button size="sm" variant="secondary" onClick={armarFinal}>Armar liquidación final</Button>
                <span className="w-full text-xs">Completa los días trabajados, el SAC proporcional y las vacaciones no gozadas del año (suponiendo que no tomó ninguna). Revisá los importes; preaviso, integración del mes e indemnización se agregan a mano como conceptos según el motivo de la baja.</span>
              </div>}
              <div className="col-span-full"><Textarea label="Observaciones (salen en el recibo)" ayuda={"Texto libre que se imprime al pie del recibo, por ejemplo el motivo de un descuento."} value={nov.observaciones} onChange={(v) => setNov({ ...nov, observaciones: v })} rows={2} /></div>
            </div>
            <p className="text-xs text-slate-400 mt-3">Valor hora = (básico + antigüedad) / {params.cv_horas_mes || 200}. SAC: 50% de la mejor remuneración del semestre; si fue otro mes, cargá el monto a mano. Plus vacacional = (remuneración/25 − remuneración/30) × días.</p>
            <div className="flex justify-end gap-2 mt-5"><Button variant="secondary" onClick={() => setNovModal(null)}>Cancelar</Button><Button onClick={aplicarNovedades} disabled={busy}>Recalcular recibo</Button></div>
          </>;
        })()}
      </Modal>

      <Modal open={!!pagarTarget} onClose={() => setPagarTarget(null)} title={`Pagar sueldo · ${pagarTarget?.empleados?.nombre}`} size="sm">
        <p className="text-sm text-slate-600 mb-3">Sale de caja el neto <b>{fmtMoney(Number(pagarTarget?.neto || 0))}</b> y entra a las expensas un gasto por el costo total <b>{fmtMoney(Number(pagarTarget?.costo_total || 0))}</b> (bruto + cargas + no remunerativo).</p>
        <Input label="Fecha de pago" type="date" value={fechaPago} onChange={setFechaPago} ayuda="El día en que la plata salió de la cuenta. Con esa fecha se registran la salida de caja y el gasto." />
        <div className="flex justify-end gap-2 mt-5"><Button variant="secondary" onClick={() => setPagarTarget(null)}>Cancelar</Button><Button onClick={pagar} disabled={busy}>Confirmar pago</Button></div>
      </Modal>

      <Modal open={pagarLote} onClose={() => setPagarLote(false)} title={`Pagar ${porPagar.length} sueldos · ${periodoLabel(periodo)}`} size="sm">
        <p className="text-sm text-slate-600 mb-3">Sale de caja el neto de todos, <b>{fmtMoney(round2(porPagar.reduce((a, l) => a + Number(l.neto), 0)))}</b>, y entra a las expensas un gasto por cada empleado con su costo total, <b>{fmtMoney(round2(porPagar.reduce((a, l) => a + Number(l.costo_total), 0)))}</b> en conjunto.</p>
        <Input label="Fecha de pago" type="date" value={fechaPago} onChange={setFechaPago} ayuda="El día en que la plata salió de la cuenta. Con esa fecha se registran la salida de caja y el gasto." />
        <div className="flex justify-end gap-2 mt-5"><Button variant="secondary" onClick={() => setPagarLote(false)}>Cancelar</Button><Button onClick={pagarTodas} disabled={busy}>Confirmar pagos</Button></div>
      </Modal>

      <Modal open={!!planilla} onClose={() => setPlanilla(null)} title={`Planilla de novedades · ${periodoLabel(periodo)}`} size="lg">
        {planilla && <>
          <p className="text-sm text-slate-600 mb-3">Cargá sólo lo que cambió este mes; lo que dejes vacío queda en cero. Al guardar se recalcula cada recibo.</p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-slate-500">
                <th className="py-2 pr-2">Empleado</th><th className="px-1">Hs 50%</th><th className="px-1">Hs 100%</th><th className="px-1">Días vac.</th><th className="px-1">Adic. $</th><th className="px-1">No rem. $</th><th className="px-1">Desc. $</th>
              </tr></thead>
              <tbody>
                {liqsPeriodo.filter((l) => planilla[l.id]).map((l) => (
                  <tr key={l.id} className="border-t border-slate-100">
                    <td className="py-1.5 pr-2 font-medium text-slate-700 max-w-[140px]">{l.empleados?.nombre}<div className="text-xs font-normal text-slate-400">vac.: {diasVacaciones(aniosAntiguedad(l.empleados?.antiguedad_fecha || null, `${l.periodo}-28`))} días</div></td>
                    {(['horas_50', 'horas_100', 'dias_vacaciones', 'adicionales', 'no_remunerativo', 'descuentos'] as (keyof FilaPlanilla)[]).map((k) => (
                      <td key={k} className="px-1"><input type="number" step={k.startsWith('horas') ? '0.5' : k === 'dias_vacaciones' ? '1' : '0.01'} min="0" value={planilla[l.id][k]} aria-label={`${k} de ${l.empleados?.nombre}`}
                        onChange={(e) => setPlanilla({ ...planilla, [l.id]: { ...planilla[l.id], [k]: e.target.value } })} className="w-[70px] text-sm border border-slate-200 rounded px-1.5 py-1 text-right" /></td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-slate-400 mt-3">Para cambiar el básico del mes, el SAC a mano o las observaciones del recibo, usá el lápiz de ese empleado.</p>
          <div className="flex justify-end gap-2 mt-5"><Button variant="secondary" onClick={() => setPlanilla(null)}>Cancelar</Button><Button onClick={guardarPlanilla} disabled={busy}>Guardar y recalcular</Button></div>
        </>}
      </Modal>

      <ConfirmDialog open={!!deleteEmp} title="Eliminar empleado" message={`¿Eliminar a ${deleteEmp?.nombre}? Se borran también sus liquidaciones. Si dejó de trabajar, mejor cargale la fecha de egreso.`}
        onCancel={() => setDeleteEmp(null)} onConfirm={() => { const e = deleteEmp; setDeleteEmp(null); if (e) run(async () => { await supabase.from('empleados').delete().eq('id', e.id); }); }} />
      <ConfirmDialog open={!!anularTarget} title="Anular pago" message={`¿Anular el pago del recibo de ${anularTarget?.empleados?.nombre}? Se borran la salida de caja y el gasto que entró a la expensa, y el recibo queda sin pagar para poder corregirlo.`}
        onCancel={() => setAnularTarget(null)} onConfirm={() => { const l = anularTarget; setAnularTarget(null); if (l) anularPago(l); }} />
      <ConfirmDialog open={!!borrarLiq} title="Eliminar liquidación" message={`¿Eliminar el recibo de ${borrarLiq?.empleados?.nombre} de ${borrarLiq ? periodoLabel(borrarLiq.periodo) : ''}?`}
        onCancel={() => setBorrarLiq(null)} onConfirm={() => { const l = borrarLiq; setBorrarLiq(null); if (l) run(async () => { await supabase.from('sueldo_liquidaciones').delete().eq('id', l.id); }); }} />
    </div>
  );
}
