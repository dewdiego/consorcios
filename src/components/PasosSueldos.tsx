import { useEffect, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Circle } from 'lucide-react';
import { supabase, type Consorcio, type Empleado, type SueldoLiquidacion } from '@/lib/supabase';
import { Button, Input, Modal } from '@/components/ui';
import { cuentaPredeterminada, fmtDate, fmtMoney, hoyISO, periodoLabel, periodoSiguiente, round2, type Params } from '@/lib/engine';

/*
  Guía del mes de sueldos: qué falta hacer, en orden, con los controles que evitan los errores típicos
  (empleado sin CUIL, mes de aguinaldo sin SAC, recibo que cambia mucho contra el mes anterior, cargar dos veces el 931)
  y los importes que hay que llevar a ARCA, al sindicato y al FAL.
*/
type Props = {
  consorcio: Consorcio; periodo: string; empleados: Empleado[]; liqs: SueldoLiquidacion[]; params: Params; escalaVieja: boolean; busy: boolean;
  onLiquidar: () => void; onPlanilla: () => void; onConfirmar: () => void; onPagar: () => void; onLsd: () => void; onIr: (tab: string) => void; onMsg: (m: string) => void;
};
type Estado = 'hecho' | 'falta' | 'ojo';
type PagoCargas = { clave: 'f931' | 'sindicato'; titulo: string; monto: number };

const conceptoPago = (clave: PagoCargas['clave'], periodo: string) => `${clave === 'f931' ? 'Pago F.931' : 'Pago SUTERH y FATERYH'} ${periodoLabel(periodo)}`;

export function PasosSueldos({ consorcio, periodo, empleados, liqs, params, escalaVieja, busy, onLiquidar, onPlanilla, onConfirmar, onPagar, onLsd, onIr, onMsg }: Props) {
  const [abierto, setAbierto] = useState(() => { try { return localStorage.getItem('pasos_sueldos_cerrado') !== '1'; } catch { return true; } });
  const [pagados, setPagados] = useState<Record<string, number>>({});
  const [pago, setPago] = useState<PagoCargas | null>(null);
  const [monto, setMonto] = useState(''); const [fecha, setFecha] = useState(hoyISO()); const [guardando, setGuardando] = useState(false);

  const cargarPagos = async () => {
    const { data } = await supabase.from('movimientos').select('concepto, monto').eq('consorcio_id', consorcio.id).eq('origen', 'sueldo').is('origen_id', null)
      .in('concepto', [conceptoPago('f931', periodo), conceptoPago('sindicato', periodo)]);
    const m: Record<string, number> = {};
    for (const x of (data as { concepto: string; monto: number }[]) || []) m[x.concepto] = round2((m[x.concepto] || 0) + Number(x.monto));
    setPagados(m);
  };
  useEffect(() => { cargarPagos(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [consorcio.id, periodo]);

  const p = (k: string) => Number(params[k]) || 0;
  const mesSac = ['06', '12'].includes(periodo.slice(5, 7));
  const activos = empleados.filter((e) => e.activo);
  const delMes = liqs.filter((l) => l.periodo === periodo);
  const anterior = (l: SueldoLiquidacion) => liqs.filter((x) => x.empleado_id === l.empleado_id && x.periodo < periodo).sort((a, b) => b.periodo.localeCompare(a.periodo))[0];
  const sinSac = (l: SueldoLiquidacion) => round2(Number(l.bruto) - Number(l.sac));

  // ---- Controles ----
  const faltanDatos = activos.flatMap((e) => {
    const f = [!e.cuil && 'CUIL', !e.antiguedad_fecha && 'fecha de ingreso', !e.categoria && 'categoría', !e.usar_escala && !Number(e.sueldo_basico) && 'sueldo básico'].filter(Boolean);
    return f.length ? [`${e.nombre}: falta ${f.join(', ')}`] : [];
  });
  const sinRecibo = activos.filter((e) => !delMes.some((l) => l.empleado_id === e.id));
  const avisos: string[] = [];
  if (escalaVieja) avisos.push('La escala del convenio cargada tiene más de 3 meses: verificá que no haya salido una nueva antes de confirmar.');
  for (const l of delMes) {
    const nombre = l.empleados?.nombre || 'Empleado';
    if (Number(l.neto) <= 0) avisos.push(`${nombre}: el neto da ${fmtMoney(Number(l.neto))}. Revisá el básico y los descuentos.`);
    if (mesSac && !Number(l.sac)) avisos.push(`${nombre}: es mes de aguinaldo y el recibo no tiene SAC. Abrí el lápiz y tildá "Incluir SAC".`);
    if (!mesSac && Number(l.sac)) avisos.push(`${nombre}: el recibo tiene SAC y no es junio ni diciembre. Está bien sólo si es una liquidación final.`);
    const ant = anterior(l);
    if (ant && sinSac(ant) > 0) {
      const v = (sinSac(l) - sinSac(ant)) / sinSac(ant) * 100;
      if (Math.abs(v) >= 25) avisos.push(`${nombre}: el bruto sin SAC ${v > 0 ? 'sube' : 'baja'} ${Math.abs(v).toFixed(0)}% contra ${periodoLabel(ant.periodo)} (${fmtMoney(sinSac(ant))} → ${fmtMoney(sinSac(l))}). Confirmá que sea por horas extras, vacaciones o aumento de escala.`);
    }
  }

  // ---- Importes ----
  const masa = round2(delMes.reduce((a, l) => a + Number(l.bruto), 0));
  const de = (pct: number) => round2(masa * pct / 100);
  const f931 = round2(de(p('ap_jubilacion') + p('ap_ley19032') + p('ap_obra_social') + p('co_sipa') + p('co_ley19032') + p('co_obra_social') + p('co_art_pct')) + p('co_art_fijo') * delMes.length);
  const sindicato = de(p('ap_sindicato') + p('ap_fateryh') + p('co_fateryh'));
  const fal = de(p('co_fal'));
  const sig = periodoSiguiente(periodo);
  const dig = Number((consorcio.cuit || '').replace(/\D/g, '').slice(-1));
  const diaVto = consorcio.cuit ? (dig <= 3 ? 9 : dig <= 6 ? 10 : 11) : 9;
  const vto931 = `${sig}-${String(diaVto).padStart(2, '0')}`;

  const sinConfirmar = delMes.filter((l) => l.estado === 'preliquidada').length;
  const sinPagar = delMes.filter((l) => l.estado === 'liquidada' && !l.gasto_id).length;
  const hayRecibos = delMes.length > 0;
  const confirmados = hayRecibos && sinConfirmar === 0;
  const pagadosTodos = confirmados && delMes.every((l) => l.estado === 'pagada');
  const pagado931 = pagados[conceptoPago('f931', periodo)] || 0;
  const pagadoSind = pagados[conceptoPago('sindicato', periodo)] || 0;

  const abrirPago = (x: PagoCargas) => { setPago(x); setMonto(String(x.monto)); setFecha(hoyISO()); };
  const registrarPago = async () => {
    if (!pago) return;
    const m = round2(parseFloat(monto.replace(',', '.')) || 0);
    if (m <= 0) return;
    setGuardando(true);
    const { error } = await supabase.from('movimientos').insert({
      consorcio_id: consorcio.id, cuenta_id: await cuentaPredeterminada(consorcio.id), fecha, tipo: 'egreso', concepto: conceptoPago(pago.clave, periodo), monto: m, origen: 'sueldo', origen_id: null,
    });
    setGuardando(false);
    if (error) { onMsg(`Error: ${error.message}`); return; }
    onMsg(`${pago.titulo}: se registró la salida de ${fmtMoney(m)} de la cuenta del consorcio. No genera un gasto nuevo: el costo ya entró a la expensa al pagar los sueldos.`);
    setPago(null); cargarPagos();
  };

  const pasos: { estado: Estado; titulo: string; texto: ReactNode; accion?: ReactNode; dudas: [string, string][] }[] = [
    {
      estado: activos.length === 0 ? 'falta' : faltanDatos.length ? 'ojo' : 'hecho', titulo: 'Datos del personal completos',
      texto: activos.length === 0 ? 'No hay empleados activos cargados.' : faltanDatos.length ? <ul className="list-disc ml-4">{faltanDatos.map((t) => <li key={t}>{t}</li>)}</ul> : `${activos.length} empleado(s) activo(s) con CUIL, ingreso, categoría y básico.`,
      accion: (activos.length === 0 || faltanDatos.length > 0) && <Button size="sm" variant="secondary" onClick={() => onIr('empleados')}>Ir a Empleados</Button>,
      dudas: [["¿Qué fecha de ingreso pongo?", "La del alta en ARCA. De esa fecha salen la antigüedad, los días de vacaciones y el aguinaldo proporcional del primer semestre trabajado."], ["¿Qué categoría elijo?", "La misma que figura en la escala del convenio para ese cargo y ese edificio. Si tildás \"usar escala\", el básico se actualiza solo con cada escala nueva; si no, queda fijo el que escribas en la ficha."], ["¿Y si un empleado se fue?", "Cargale la fecha de egreso: deja de liquidarse y conserva sus recibos. La liquidación final (vacaciones no gozadas, aguinaldo proporcional, indemnización) no la calcula el sistema: hacela revisar por el liquidador."]],
    },
    {
      estado: hayRecibos && sinRecibo.length === 0 ? 'hecho' : 'falta', titulo: `Liquidar ${periodoLabel(periodo)}${mesSac ? ' (con aguinaldo)' : ''}`,
      texto: hayRecibos && sinRecibo.length === 0 ? `${delMes.length} recibo(s) generado(s).${mesSac ? ' El SAC se calcula solo: 50% de la mejor remuneración del semestre, proporcional si ingresó en el semestre.' : ''}`
        : sinRecibo.length && hayRecibos ? `Falta el recibo de: ${sinRecibo.map((e) => e.nombre).join(', ')}.` : 'Genera un recibo por empleado con básico, antigüedad y adicionales.',
      accion: !(hayRecibos && sinRecibo.length === 0) && <Button size="sm" onClick={onLiquidar} disabled={busy}>Liquidar el mes</Button>,
      dudas: [["¿Qué período elijo?", "El mes trabajado. El sueldo de noviembre se liquida con período noviembre, aunque se pague en diciembre."], ["¿Qué pasa si toco \"Liquidar el mes\" dos veces?", "Nada: sólo genera el recibo de quien todavía no lo tiene. No duplica."], ["¿De dónde saca el básico?", "De la escala vigente a ese mes si el empleado usa escala; si no, del básico de su ficha. La antigüedad se calcula sola con la fecha de ingreso y el porcentaje de Parámetros."], ["¿Cómo calcula el aguinaldo?", "En junio y diciembre: la mitad de la mejor remuneración mensual del semestre, proporcional a los días trabajados si ingresó en el semestre. Toma los meses liquidados en el sistema; si los anteriores no están cargados, usa el mes actual y conviene revisar el importe a mano."]],
    },
    {
      estado: !hayRecibos ? 'falta' : avisos.length ? 'ojo' : confirmados ? 'hecho' : 'falta', titulo: 'Novedades, control y confirmación',
      texto: <>
        {!confirmados && <p>Cargá horas extras, vacaciones y descuentos en la planilla; después confirmá.</p>}
        {avisos.length > 0 ? <ul className="list-disc ml-4 text-amber-800">{avisos.map((t) => <li key={t}>{t}</li>)}</ul> : hayRecibos && <p>Controles sin observaciones{confirmados ? '; recibos confirmados.' : '.'}</p>}
      </>,
      accion: sinConfirmar > 0 && <><Button size="sm" variant="secondary" onClick={onPlanilla} disabled={busy}>Planilla de novedades</Button><Button size="sm" onClick={onConfirmar} disabled={busy}>Confirmar todos ({sinConfirmar})</Button></>,
      dudas: [["¿Cómo se pagan las horas extras?", "Cargás la cantidad de horas y el sistema las valoriza: (básico + antigüedad) dividido las horas mensuales de Parámetros, con 50% o 100% de recargo."], ["¿Cómo cargo las vacaciones?", "Poné los días gozados en el mes: suma el plus vacacional. Al abrir el lápiz del recibo, el sistema muestra cuántos días le corresponden por antigüedad."], ["Ya confirmé y encontré un error, ¿qué hago?", "Mientras no esté pagado, tocá \"editar\" en el recibo: vuelve a borrador, lo corregís con el lápiz y lo confirmás de nuevo. También podés eliminarlo y liquidar otra vez."], ["¿Qué significan los avisos en amarillo?", "Son controles automáticos: no frenan la liquidación, pero conviene entender cada uno antes de confirmar."]],
    },
    {
      estado: pagadosTodos ? 'hecho' : 'falta', titulo: 'Pagar los sueldos',
      texto: <>Saca el neto de la cuenta y carga en la expensa el <b>costo total</b> (sueldo, aguinaldo, aportes y contribuciones). <b>No cargues aparte el 931, el aguinaldo ni el sindicato como gasto: quedarían duplicados.</b></>,
      accion: sinPagar > 0 && <Button size="sm" onClick={onPagar} disabled={busy}>Pagar todos ({sinPagar})</Button>,
      dudas: [["¿Qué aparece en la expensa?", "Un gasto por empleado con el costo total (sueldo, aguinaldo, aportes y contribuciones), en el rubro de sueldos. Queda entre los gastos del edificio para la expensa del mes, y el detalle del recibo se imprime en la liquidación."], ["¿Qué sale de la cuenta?", "Con este paso sale sólo el neto que cobra el empleado. Lo del F.931 y el sindicato sale cuando registrás esos pagos en los pasos 5 y 6."], ["Pagué y estaba mal, ¿lo puedo corregir?", "Un recibo pagado ya no se edita ni se elimina desde esta pantalla, porque generó el gasto y la salida de caja. Revisá bien el paso 3 antes de pagar; si pasó, pedí asistencia para revertirlo."]],
    },
    {
      estado: pagado931 ? 'hecho' : 'falta', titulo: `F.931 en ARCA · vence el ${fmtDate(vto931)}`,
      texto: !hayRecibos ? 'Primero liquidá el mes.' : <>
        <p>Presentalo por Libro de Sueldos Digital (subís el TXT) o Declaración en línea, generá el VEP y pagalo. Importes que tienen que coincidir con ARCA:</p>
        <table className="mt-1 text-xs"><tbody>
          {[['Empleados', String(delMes.length)], ['Remuneración total', fmtMoney(masa)],
            ['Aportes seguridad social (jubilación + PAMI)', fmtMoney(de(p('ap_jubilacion') + p('ap_ley19032')))], ['Aportes obra social', fmtMoney(de(p('ap_obra_social')))],
            ['Contribuciones seguridad social', fmtMoney(de(p('co_sipa') + p('co_ley19032')))], ['Contribuciones obra social', fmtMoney(de(p('co_obra_social')))],
            ['ART', fmtMoney(round2(de(p('co_art_pct')) + p('co_art_fijo') * delMes.length))]].map(([a, b]) => <tr key={a}><td className="pr-4 text-slate-500">{a}</td><td className="text-right font-medium">{b}</td></tr>)}
          <tr className="border-t border-slate-300"><td className="pr-4 font-semibold">Total estimado del VEP</td><td className="text-right font-bold">{fmtMoney(f931)}</td></tr>
        </tbody></table>
        <p className="mt-1 text-slate-500">Si ARCA da otro total, no pagues a ciegas: suele ser un porcentaje desactualizado en Parámetros o una novedad sin cargar. El vencimiento depende de la terminación del CUIT; confirmalo en el calendario de ARCA.</p>
        {pagado931 > 0 && <p className="text-emerald-700">Pago registrado: {fmtMoney(pagado931)}.</p>}
      </>,
      accion: hayRecibos && <>{confirmados && <Button size="sm" variant="secondary" onClick={onLsd}>Libro de Sueldos (TXT)</Button>}<Button size="sm" variant="secondary" onClick={() => onIr('aportes')}>Ver detalle</Button>
        {!pagado931 && confirmados && <Button size="sm" onClick={() => abrirPago({ clave: 'f931', titulo: 'Pago del F.931', monto: f931 })}>Registrar pago del VEP</Button>}</>,
      dudas: [["¿El sistema presenta el F.931 por mí?", "No. Genera el archivo del Libro de Sueldos y los importes de control; la presentación y el VEP se hacen en ARCA con la clave fiscal del consorcio."], ["El total de ARCA no coincide con el de acá, ¿cuál vale?", "Vale el de ARCA. Antes de pagar buscá la diferencia: un porcentaje desactualizado en Parámetros, una novedad sin cargar o el FAL. Al registrar el pago podés escribir el importe real del VEP."], ["¿Tengo que cargar el VEP como gasto?", "No. El costo ya entró a la expensa al pagar los sueldos. \"Registrar pago del VEP\" sólo descuenta la plata de la cuenta."], ["Pagué fuera de término, ¿y los intereses?", "Esos sí se cargan aparte, como un gasto común del edificio, porque no forman parte del costo del sueldo."]],
    },
    {
      estado: pagadoSind || (hayRecibos && sindicato === 0) ? 'hecho' : 'falta', titulo: 'Boletas de SUTERH y FATERYH',
      texto: !hayRecibos ? 'Primero liquidá el mes.' : <>Cuota sindical y FATERYH (aporte del empleado y contribución del consorcio): <b>{fmtMoney(sindicato)}</b>. Se pagan con las boletas del sindicato, no van en el F.931.{pagadoSind > 0 && <span className="text-emerald-700"> Pago registrado: {fmtMoney(pagadoSind)}.</span>}</>,
      accion: hayRecibos && !pagadoSind && confirmados && sindicato > 0 && <Button size="sm" onClick={() => abrirPago({ clave: 'sindicato', titulo: 'Pago de SUTERH y FATERYH', monto: sindicato })}>Registrar pago</Button>,
      dudas: [["¿Por qué no está dentro del F.931?", "Porque la cuota sindical y FATERYH se pagan al sindicato con sus propias boletas, no a ARCA."], ["La boleta da otro importe, ¿cuál registro?", "El de la boleta. El de acá es un control calculado con los porcentajes de Parámetros; si difiere, revisá esos porcentajes para el mes siguiente."], ["¿Y el seguro de vida obligatorio?", "Lo cobra la aseguradora. Si está cargado en Parámetros ya forma parte del costo del sueldo; si lo pagás con una factura aparte, no lo cargues en los dos lados."]],
    },
    {
      estado: p('co_fal') > 0 ? 'hecho' : 'ojo', titulo: 'FAL · Fondo de Asistencia Laboral',
      texto: <>
        {p('co_fal') > 0
          ? <p>Con el {p('co_fal')}% cargado en Parámetros, sobre {fmtMoney(masa)} da <b>{fmtMoney(fal)}</b>. Compará este importe con el que calcula ARCA en la declaración.</p>
          : <p>Todavía no tiene porcentaje cargado en Parámetros ("FAL %").</p>}
        <ul className="list-disc ml-4 mt-1">
          <li><b>Qué alícuota va:</b> 1% es la general. 2,5% sólo si el consorcio tiene certificado MiPyME vigente o está calificado como entidad sin fines de lucro.</li>
          <li><b>Cómo verificarlo:</b> en ARCA, con la clave fiscal del consorcio → Sistema Registral → caracterizaciones. Si no figura MiPyME ni los códigos 647 a 650, es 1%.</li>
          <li><b>No cambia el costo:</b> el FAL se descuenta de las contribuciones patronales, por eso el sistema no lo suma a la expensa ni al total del VEP.</li>
          <li><b>Cómo se paga:</b> va dentro del mismo F.931 y el mismo VEP. "Declaración en línea" lo calcula solo; no se carga a mano ni tiene boleta aparte.</li>
          <li><b>Una sola vez, antes del primer pago:</b> declarar la condición de empleador y el ID FAL en Simplificación Registral.</li>
          <li><b>Si al abrir la declaración ARCA no muestra el FAL</b>, todavía no rige para ese período: no hay nada que hacer este mes.</li>
        </ul>
        <p className="mt-1 text-slate-500">Fuente: RG ARCA 5907/2026, artículos 2, 8, 9 y 10.</p>
      </>,
      accion: !(p('co_fal') > 0) && <Button size="sm" variant="secondary" onClick={() => onIr('parametros')}>Ir a Parámetros</Button>,
      dudas: [["¿Tengo que pagar algo aparte por el FAL?", "No. Va dentro del mismo VEP del F.931 y se descuenta de las contribuciones, así que el total a pagar no aumenta."], ["¿El porcentaje es el mismo para todos los edificios?", "En el sistema hay un solo porcentaje para todos. Si un consorcio tiene 2,5% y el resto 1%, el importe de control de ese edificio no va a coincidir con ARCA: vale el de ARCA."]],
    },
  ];
  const obligatorios = pasos.slice(0, 6);
  const hechos = obligatorios.filter((x) => x.estado === 'hecho').length;
  const icono = (e: Estado) => e === 'hecho' ? <CheckCircle2 size={18} className="text-emerald-600 shrink-0 mt-0.5" /> : e === 'ojo' ? <AlertTriangle size={18} className="text-amber-500 shrink-0 mt-0.5" /> : <Circle size={18} className="text-slate-300 shrink-0 mt-0.5" />;
  const toggle = () => setAbierto((a) => { try { localStorage.setItem('pasos_sueldos_cerrado', a ? '1' : '0'); } catch { /* noop */ } return !a; });

  return (
    <div className="mb-4 rounded-lg border border-slate-200 bg-white">
      <button onClick={toggle} className="w-full flex items-center gap-2 px-4 py-2.5 text-left">
        {abierto ? <ChevronDown size={16} className="text-slate-400" /> : <ChevronRight size={16} className="text-slate-400" />}
        <span className="font-semibold text-slate-700">Pasos del mes · {periodoLabel(periodo)}</span>
        <span className={`ml-auto text-xs font-medium rounded-full px-2 py-0.5 ${hechos === obligatorios.length ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>{hechos} de {obligatorios.length} listos</span>
      </button>
      {abierto && <ol className="border-t border-slate-100 divide-y divide-slate-100">
        {pasos.map((x, i) => (
          <li key={x.titulo} className="flex gap-3 px-4 py-3 text-sm">
            {icono(x.estado)}
            <div className="flex-1 min-w-0">
              <p className={`font-medium ${x.estado === 'hecho' ? 'text-slate-500' : 'text-slate-800'}`}>{i + 1}. {x.titulo}</p>
              <div className="text-slate-600 mt-0.5">{x.texto}</div>
              {x.accion && <div className="flex gap-2 flex-wrap mt-2">{x.accion}</div>}
              <details className="mt-2">
                <summary className="cursor-pointer text-xs font-medium text-sky-700">Dudas frecuentes de este paso</summary>
                <dl className="mt-1 space-y-1.5 text-xs text-slate-600">{x.dudas.map(([q, a]) => <div key={q}><dt className="font-semibold text-slate-700">{q}</dt><dd>{a}</dd></div>)}</dl>
              </details>
            </div>
          </li>
        ))}
      </ol>}
      <Modal open={!!pago} onClose={() => setPago(null)} title={pago?.titulo || ''}>
        <p className="text-sm text-slate-600 mb-3">Registra la salida de plata de la cuenta del consorcio. No crea un gasto: el costo de las cargas sociales ya entró a la expensa cuando pagaste los sueldos.</p>
        <div className="grid grid-cols-2 gap-3">
          <Input label="Importe pagado" type="number" value={monto} onChange={setMonto} ayuda="Lo que realmente pagaste según el VEP o la boleta. Viene cargado el importe calculado; corregilo si el comprobante dice otra cosa." />
          <Input label="Fecha de pago" type="date" value={fecha} onChange={setFecha} ayuda="El día en que la plata salió de la cuenta del consorcio." />
        </div>
        <div className="flex justify-end gap-2 mt-5"><Button variant="secondary" onClick={() => setPago(null)}>Cancelar</Button><Button onClick={registrarPago} disabled={guardando}>Registrar</Button></div>
      </Modal>
    </div>
  );
}
