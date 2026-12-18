import { createClient } from '@supabase/supabase-js';

export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string;
export const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string;
const url = SUPABASE_URL, key = SUPABASE_ANON_KEY;

export const supabase = createClient(url, key);

// "Ver como" (superadmin mirando como otro usuario): todo es sólo lectura. La base ya frena los guardados;
// esto frena además las funciones del sistema (envíos de mail, altas de usuarios, lecturas con IA).
export const AVISO_VER_COMO = 'Estás en "Ver como": es sólo lectura. Volvé a tu usuario para hacer cambios.';
let enVerComo = false;
export const setEnVerComo = (v: boolean) => { enVerComo = v; };
export const estaEnVerComo = () => enVerComo;
const invocar = supabase.functions.invoke.bind(supabase.functions);
supabase.functions.invoke = (async (...args: Parameters<typeof invocar>) =>
  enVerComo ? { data: null, error: new Error(AVISO_VER_COMO) } : invocar(...args)) as typeof invocar;

// ==================== Tipos ====================

export type Administracion = {
  id: string; nombre: string; cuit: string | null; email: string | null; telefono: string | null;
  direccion: string | null; rpa: string | null; logo_url: string | null; logo_web_url: string | null;
  firma_url: string | null; horario_atencion: string | null; activa: boolean;
};

export type Usuario = {
  id: string; nombre: string; email: string; rol: 'admin' | 'operador' | 'consulta' | 'contador'; activo: boolean; created_at: string;
  administracion_id: string | null; superadmin: boolean;
};

export type Notificacion = {
  id: string; tipo: string; titulo: string; detalle: string | null; leida: boolean; created_at: string;
};

export type Consorcio = {
  id: string; nombre: string; direccion: string | null; ciudad: string | null; cuit: string | null;
  telefono: string | null; email: string | null; cantidad_pisos: number; activo: boolean;
  banco: string | null; cbu: string | null; fecha_asamblea: string | null; fecha_mandato_hasta: string | null; administracion_id: string | null;
  monto_fijo_deudores: number; redondeo: 'ninguno' | 'unidad' | 'decena' | 'centena'; venc_no_habil: 'no_modificar' | 'siguiente_habil' | 'anterior_habil';
  url_comprobantes: string | null; mostrar_facturas_portal: boolean; url_reglamento?: string | null;
  dia_vencimiento_1: number; dia_vencimiento_2: number;
  recargo_2do_venc_pct: number; interes_mora_mensual_pct: number;
  honorarios_mensuales: number; notas: string | null; created_at: string;
};

export type Unidad = {
  id: string; consorcio_id: string; uf: number; depto: string; piso: string | null;
  superficie_m2: number;
  propietario: string | null; propietario_telefono: string | null; propietario_email: string | null; propietario_dni: string | null;
  alquilada: boolean; inquilino: string | null; inquilino_telefono: string | null; inquilino_email: string | null;
  coef_a: number; coef_b: number; coef_c: number; coef_d: number;
  activo: boolean; created_at: string;
};

export type Proveedor = {
  id: string; nombre: string; cuit: string | null; telefono: string | null; email: string | null;
  contacto: string | null; direccion: string | null; categoria: string; cbu: string | null;
  activo: boolean; created_at: string;
  condicion_iva: 'ri' | 'monotributo' | 'exento';
  ret_ganancias: boolean; ret_ganancias_alic: number | null;
  ret_iibb: boolean; ret_iibb_alic: number | null;
  ret_suss: boolean; ret_suss_alic: number | null;
};

export type Parametro = { clave: string; grupo: string; descripcion: string; valor: number; orden: number };
export type ConvenioEscala = { id: string; categoria: string; basico: number; vigencia_desde: string; notas: string | null; administracion_id?: string | null };
// Avisos de cambios de normativa de sueldos (los ve toda administración; los valores los publica el superadmin)
export type NormativaFuente = { id: string; nombre: string; url: string; patron: string; tipo: string; activo: boolean; ultimo_titulo: string | null; ultimo_link: string | null; ultimo_chequeo: string | null; ultimo_error: string | null };
export type NormativaAviso = { id: string; tipo: string; titulo: string; detalle: string | null; fuente_url: string | null; origen: 'automatico' | 'manual'; vigencia_desde: string | null; escala: { categoria: string; basico: number }[] | null; valores_at: string | null; activo: boolean; created_at: string };
export type NormativaEstado = { aviso_id: string; administracion_id: string; estado: 'aplicado' | 'visto'; created_at: string };
export type ConsorcioPoliza = {
  id: string; consorcio_id: string; tipo: string; compania: string | null; numero: string | null;
  vencimiento: string; monto: number | null; archivo_path: string | null; notas: string | null;
};

export type Certificacion = {
  id: string; proveedor_id: string; requerimiento: string; periodo: string; vencimiento: string | null;
  validado: boolean; validado_por: string | null; archivo_url: string | null; created_at: string;
  proveedores?: Proveedor;
};

export type Rubro = { id: string; nombre: string; orden: number };

export type Liquidacion = {
  id: string; consorcio_id: string; periodo: string; estado: 'abierta' | 'cerrada' | 'enviada';
  fecha_vencimiento_1: string | null; fecha_vencimiento_2: string | null;
  recargo_2do_venc_pct: number; interes_mora_pct: number;
  total_gastos: number; total_distribuido: number;
  cerrada_por: string | null; cerrada_at: string | null; enviada_at: string | null;
  pdf_path: string | null; extracto_path: string | null; nombre: string | null;
  notas: string | null; created_at: string;
  consorcios?: Consorcio;
};

export type Categoria = 'A' | 'B' | 'C' | 'D';

export type Gasto = {
  id: string; consorcio_id: string; liquidacion_id: string | null; proveedor_id: string | null;
  rubro_id: string | null; descripcion: string; categoria: Categoria; monto: number; fecha: string;
  comprobante: string | null; cae: string | null; pagado: boolean; fecha_pago: string | null;
  orden_pago_id: string | null; created_at: string;
  monto_a: number; monto_b: number; monto_c: number; monto_d: number;
  periodo_facturado: string | null; tipo_comprobante: string; recurrente: boolean; extraordinario: boolean; notas: string | null;
  archivo_path: string | null;
  proveedores?: Proveedor; rubros?: Rubro; consorcios?: Consorcio;
};

export type Provision = {
  id: string; consorcio_id: string; descripcion: string; proveedor_id: string | null; rubro_id: string | null;
  categoria: Categoria; monto_mensual: number; activa: boolean;
  proveedores?: Proveedor; rubros?: Rubro;
};

export type Cupon = {
  id: string; liquidacion_id: string; consorcio_id: string; unidad_id: string;
  monto_a: number; monto_b: number; monto_c: number; monto_d: number;
  saldo_anterior: number; intereses: number; otros?: number; total: number; total_2do_venc: number;
  estado: 'pendiente' | 'parcial' | 'pagado'; created_at: string;
  unidades?: Unidad; liquidaciones?: Liquidacion;
};

export type Pago = {
  id: string; consorcio_id: string; unidad_id: string; cupon_id: string | null;
  fecha: string; monto: number; metodo: string; comprobante: string | null; observaciones: string | null;
  registrado_por: string | null; created_at: string;
  unidades?: Unidad; cupones?: Cupon;
};

export type OrdenPago = {
  id: string; consorcio_id: string; proveedor_id: string | null; numero: number; fecha: string;
  monto: number; metodo: string; cheque_id: string | null;
  estado: 'pendiente' | 'pagada' | 'anulada'; observaciones: string | null; created_at: string;
  retenciones_total: number; neto_pagado: number | null; fecha_pago: string | null;
  proveedores?: Proveedor;
};

export type Cheque = {
  id: string; consorcio_id: string; banco: string; numero: string; monto: number;
  fecha_emision: string; fecha_cobro: string | null; origen: 'propio' | 'recibido';
  estado: string; destino: string | null; created_at: string;
};

export type PlanPago = {
  id: string; consorcio_id: string; unidad_id: string; deuda_original: number; interes_pct: number;
  cantidad_cuotas: number; monto_cuota: number; cuotas_pagadas: number; fecha_inicio: string;
  estado: 'vigente' | 'cumplido' | 'caido'; observaciones: string | null;
  unidades?: Unidad;
};

export type FacturaAdmin = {
  id: string; tipo: 'emitida' | 'recibida'; consorcio_id: string | null; periodo: string | null;
  concepto: string; numero: string | null; cae: string | null; monto: number;
  estado: 'pendiente' | 'pagada' | 'anulada'; fecha: string; created_at: string;
  consorcios?: Consorcio;
};

export type Reclamo = {
  id: string; consorcio_id: string; unidad_id: string | null; numero: number; titulo: string;
  descripcion: string | null; categoria: string; prioridad: string; estado: string;
  proveedor_id: string | null; etiquetas: string | null; fecha_resolucion: string | null; created_at: string;
  unidades?: Unidad; proveedores?: Proveedor;
};

export type ReclamoEvento = {
  id: string; reclamo_id: string; tipo: string; detalle: string; autor: string | null; created_at: string;
};

export type Consulta = {
  id: string; consorcio_id: string; unidad_id: string | null; numero: number; destinatario: string;
  asunto: string; mensaje: string | null; estado: 'abierta' | 'respondida' | 'cerrada';
  respuesta: string | null; respondida_at: string | null; created_at: string;
  unidades?: Unidad;
};

export type Comunicado = {
  id: string; consorcio_id: string | null; seccion: 'novedades' | 'comunicados' | 'muro'; tipo: string;
  titulo: string; contenido: string; fijado: boolean; activo: boolean; fecha_publicacion: string; created_at: string;
  numero: number | null; estado: 'borrador' | 'programado' | 'enviado'; etiquetas: string | null;
  destinatarios: 'todos' | 'propietarios' | 'inquilinos'; programado_at: string | null; ultimo_envio: string | null; adjunto_path: string | null;
  canal: 'mail' | 'push' | 'ambos';
  consorcios?: Consorcio;
};

export type MantenimientoTipo = { id: string; nombre: string; periodicidad_dias: number };

export type Mantenimiento = {
  id: string; consorcio_id: string; tipo_id: string | null; proveedor_id: string | null;
  descripcion: string | null; ultimo_mnt: string | null; vencimiento: string;
  recurrente: boolean; periodicidad_dias: number; created_at: string;
  mantenimiento_tipos?: MantenimientoTipo; proveedores?: Proveedor; consorcios?: Consorcio;
};

export type PedidoCompra = {
  id: string; consorcio_id: string; numero: number; descripcion: string; detalle: string | null;
  estado: string; created_at: string; consorcios?: Consorcio;
};

export type Cotizacion = {
  id: string; pedido_id: string; proveedor_id: string | null; monto: number; plazo_dias: number | null;
  notas: string | null; elegida: boolean; created_at: string;
  proveedores?: Proveedor; pedidos_compra?: PedidoCompra;
};

export type OrdenCompra = {
  id: string; pedido_id: string; cotizacion_id: string | null; numero: number; fecha: string;
  estado: string; created_at: string;
  pedidos_compra?: PedidoCompra; cotizaciones?: Cotizacion;
};

export type Empleado = {
  id: string; consorcio_id: string; nombre: string; cuil: string | null; cargo: string;
  categoria: string | null; sueldo_basico: number; antiguedad_fecha: string | null;
  vive_en_edificio: boolean; activo: boolean; created_at: string;
  usar_escala: boolean; adic_titulo: boolean; adic_vidrios: boolean; adic_residuos: boolean; adic_jardin: boolean;
  obra_social: string | null; cbu: string | null; fecha_egreso: string | null; jornada: string; email?: string | null;
  conceptos?: ConceptoExtra[] | null;   // conceptos que se repiten todos los meses
};

/** Concepto con nombre propio en un recibo (plus de cocheras, bono, embargo…) */
export type ConceptoExtra = { concepto: string; tipo: 'rem' | 'norem' | 'desc'; monto: number };
export type ReciboLinea = { concepto: string; tipo: 'rem' | 'norem' | 'desc'; monto: number; detalle?: string };

export type SueldoLiquidacion = {
  id: string; consorcio_id: string; empleado_id: string; periodo: string;
  basico: number; antiguedad: number; adicionales: number; no_remunerativo: number;
  bruto: number; aportes: number; neto: number; contribuciones: number; costo_total: number;
  estado: 'preliquidada' | 'liquidada' | 'pagada'; gasto_id: string | null; created_at: string;
  horas_50: number; horas_100: number; horas_extras: number; adic_convenio: number; sac: number;
  vacaciones: number; dias_vacaciones: number; descuentos: number; detalle: ReciboLinea[] | null;
  observaciones: string | null; fecha_pago: string | null; recibo_nro: number;
  conceptos?: ConceptoExtra[] | null; dias_trabajados?: number | null;   // conceptos propios de este recibo · días trabajados si el mes fue incompleto
  tipo?: 'mensual' | 'sac';   // 'sac' = recibo sólo de aguinaldo, aparte del sueldo del mes
  empleados?: Empleado;
};

export type Cuenta = {
  id: string; consorcio_id: string; nombre: string; tipo: 'caja' | 'banco'; banco: string | null;
  cbu: string | null; saldo_inicial: number; fecha_saldo_inicial: string; predeterminada: boolean; activa: boolean;
};

export type Conciliacion = {
  id: string; consorcio_id: string; cuenta_id: string; periodo: string;
  saldo_extracto: number | null; cerrada: boolean; notas: string | null;
};

export type Movimiento = {
  id: string; consorcio_id: string; cuenta_id: string | null; fecha: string; tipo: 'ingreso' | 'egreso';
  concepto: string; monto: number; origen: string; origen_id: string | null; conciliado: boolean; created_at: string;
  comprobante: string | null; fecha_conciliado: string | null;
  cuentas?: Cuenta;
};

export type Retencion = {
  id: string; consorcio_id: string; proveedor_id: string | null; tipo: string; monto: number;
  fecha: string; certificado: string | null; base: number | null; alicuota: number | null;
  estado: 'pendiente' | 'depositada'; orden_pago_id: string | null; movimiento_id: string | null; depositada_at: string | null;
  proveedores?: Proveedor;
};

export type Evento = {
  id: string; consorcio_id: string | null; titulo: string; tipo: string; fecha: string;
  hora: string | null; notas: string | null; consorcios?: Consorcio;
};

export type Archivo = {
  id: string; consorcio_id: string | null; nombre: string; categoria: string;
  storage_path: string | null; url_externa: string | null; subido_por: string | null; created_at: string;
  consorcios?: Consorcio;
};

export type Telefono = {
  id: string; consorcio_id: string | null; nombre: string; categoria: string; telefono: string; notas: string | null; visible_portal: boolean;
};

export type Encuesta = {
  id: string; consorcio_id: string; titulo: string; descripcion: string | null;
  estado: 'abierta' | 'cerrada'; fecha_cierre: string | null; created_at: string;
};

export type EncuestaOpcion = { id: string; encuesta_id: string; texto: string; votos: number };

// ==================== Paridad, tanda 1 ====================
export type AjusteUnidad = {
  id: string; consorcio_id: string; unidad_id: string; liquidacion_id: string | null; fecha: string;
  tipo: 'cargo' | 'descuento' | 'quita_deuda' | 'quita_intereses' | 'multa' | 'reserva' | 'plan';
  concepto: string; monto: number; monto_aplicado: number | null; origen: string | null; origen_id: string | null;
  creado_por: string | null; created_at: string; unidades?: Unidad; liquidaciones?: Liquidacion;
};
export type CobroNoIdentificado = {
  id: string; consorcio_id: string; cuenta_id: string | null; fecha: string; monto: number; metodo: string; descripcion: string | null;
  estado: 'pendiente' | 'identificado'; unidad_id: string | null; pago_id: string | null; created_at: string; unidades?: Unidad;
};
export type PagoInformado = {
  id: string; consorcio_id: string; unidad_id: string; cupon_id: string | null; fecha: string; monto: number; metodo: string;
  referencia: string | null; archivo_path: string | null; email: string | null; estado: 'pendiente' | 'aprobado' | 'rechazado';
  motivo: string | null; pago_id: string | null; created_at: string; unidades?: Unidad;
};
export type Juicio = {
  id: string; consorcio_id: string; unidad_id: string | null; caratula: string; expediente: string | null; juzgado: string | null;
  objeto: string | null; monto_reclamado: number | null; comentario: string | null; estado: 'activo' | 'finalizado';
};
export type Falta = {
  id: string; categoria: string | null; nombre: string; severidad: 'leve' | 'media' | 'grave'; nota: string | null;
  monto_fijo: boolean; monto: number; monto_max: number | null; dias_descargo: number;
};
export type Infraccion = {
  id: string; consorcio_id: string; unidad_id: string; falta_id: string | null; tipo: 'multa' | 'apercibimiento'; fecha: string;
  descripcion: string; monto: number; vence_descargo: string | null;
  estado: 'cargada' | 'notificada' | 'en_revision' | 'confirmada' | 'descartada'; notificada_at: string | null;
  descargo: string | null; descargo_at: string | null; resolucion: string | null; archivo_path: string | null;
  unidades?: Unidad; faltas?: Falta;
};
export type HorarioAmenity = { dia: number; desde: string; hasta: string; cupo: number };
export type Amenity = {
  id: string; consorcio_id: string; nombre: string; mensaje: string | null; reservable: boolean;
  max_dia: number; max_semana: number; max_mes: number; dias_anticipacion: number; dias_cancelacion: number; costo: number;
  horarios: HorarioAmenity[];
};
export type Reserva = {
  id: string; amenity_id: string; consorcio_id: string; unidad_id: string; fecha: string; desde: string; hasta: string;
  email: string | null; nombre: string | null; costo: number; estado: 'activa' | 'cancelada'; created_at: string;
  unidades?: Unidad; amenities?: Amenity;
};
export type Reunion = {
  id: string; consorcio_id: string; titulo: string; descripcion: string | null; fecha: string; hora: string;
  plataforma: 'meet' | 'zoom' | 'otra' | 'presencial'; link: string | null; destinatarios: 'propietarios' | 'todos' | 'consejo';
  notificada_at: string | null;
};
export type Invitado = {
  id: string; consorcio_id: string; unidad_id: string | null; nombre: string; documento: string | null; patente: string | null;
  vehiculo: string | null; email: string | null; desde: string; hasta: string | null; activo: boolean; unidades?: Unidad;
};
export type Acceso = { id: string; consorcio_id: string; invitado_id: string; entrada: string; salida: string | null; nota: string | null; invitados?: Invitado };
