import { createClient } from 'npm:@supabase/supabase-js@2';
// Edge Function: interpreta el texto de una liquidación de expensas (formato "Mis Expensas" GCABA, de
// cualquier sistema: Octavo Piso, Roman, Sistemas Administrativos, etc.) y devuelve los datos estructurados.
// Secretos: GEMINI_API_KEY (gratis, Google AI Studio) y/o ANTHROPIC_API_KEY.
// Si están los dos: usa Gemini y, si Gemini falla (saturado, error, respuesta ilegible), pasa a Claude.
// Opcionales: GEMINI_MODEL (default gemini-3.8-flash), ANTHROPIC_MODEL (default claude-sonnet-5-5)

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const SCHEMA = {
  type: 'object',
  properties: {
    administracion: { type: 'object', properties: { nombre: { type: 'string' }, cuit: { type: 'string' }, email: { type: 'string' }, telefono: { type: 'string' }, rpa: { type: 'string' } } },
    consorcio: {
      type: 'object',
      properties: { nombre: { type: 'string' }, direccion: { type: 'string' }, cuit: { type: 'string' }, clave_suterh: { type: 'string' } },
      required: ['nombre'],
    },
    periodo: { type: 'string', description: 'Período liquidado en formato YYYY-MM' },
    vencimiento_1: { type: ['string', 'null'], description: 'Primer vencimiento YYYY-MM-DD' },
    vencimiento_2: { type: ['string', 'null'], description: 'Segundo vencimiento YYYY-MM-DD, null si no hay' },
    interes_mora_mensual_pct: { type: ['number', 'null'], description: 'Interés mensual por mora si la liquidación lo informa' },
    columnas: {
      type: 'array',
      description: 'Columnas de prorrateo detectadas y a qué categoría del sistema corresponden',
      items: { type: 'object', properties: { titulo_pdf: { type: 'string' }, categoria: { type: 'string', enum: ['A', 'B', 'C', 'D'] }, total: { type: 'number' } }, required: ['titulo_pdf', 'categoria', 'total'] },
    },
    unidades: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          uf: { type: 'integer' }, depto: { type: 'string' }, propietario: { type: 'string' },
          coef_a: { type: 'number' }, coef_b: { type: 'number' }, coef_c: { type: 'number' }, coef_d: { type: 'number' },
          monto_a: { type: 'number' }, monto_b: { type: 'number' }, monto_c: { type: 'number' }, monto_d: { type: 'number' },
          saldo_anterior: { type: 'number', description: 'Deuda neta que arrastra la UF después de los pagos del período (negativo si tiene saldo a favor)' },
          intereses: { type: 'number' }, redondeo: { type: 'number' }, total: { type: 'number' },
        },
        required: ['uf', 'depto', 'propietario', 'coef_a', 'coef_b', 'coef_c', 'coef_d', 'monto_a', 'monto_b', 'monto_c', 'monto_d', 'saldo_anterior', 'intereses', 'total'],
      },
    },
    gastos: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          rubro_pdf: { type: 'string' }, rubro_sistema: { type: 'string', description: 'Uno de los rubros del sistema, el más parecido' },
          proveedor: { type: ['string', 'null'] }, cuit_proveedor: { type: ['string', 'null'] },
          descripcion: { type: 'string' }, comprobante: { type: ['string', 'null'] },
          categoria: { type: 'string', enum: ['A', 'B', 'C', 'D'] }, monto: { type: 'number' },
        },
        required: ['rubro_pdf', 'rubro_sistema', 'descripcion', 'categoria', 'monto'],
      },
    },
    empleados: {
      type: 'array',
      items: {
        type: 'object',
        properties: { nombre: { type: 'string' }, cuil: { type: ['string', 'null'] }, cargo: { type: 'string' }, categoria: { type: ['string', 'null'] }, sueldo_basico: { type: 'number' }, neto: { type: 'number' }, fecha_ingreso: { type: ['string', 'null'] }, vive_en_edificio: { type: 'boolean' } },
        required: ['nombre', 'cargo', 'sueldo_basico', 'neto'],
      },
    },
    totales: { type: 'object', properties: { gastos: { type: 'number' }, distribuido: { type: 'number' } }, required: ['gastos', 'distribuido'] },
    observaciones: { type: 'array', items: { type: 'string' }, description: 'Dudas o cosas que no se pudieron interpretar con certeza' },
  },
  required: ['consorcio', 'periodo', 'columnas', 'unidades', 'gastos', 'totales'],
};

// Gemini usa un subconjunto de OpenAPI: "type" no puede ser lista → se pasa a nullable
function schemaGemini(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(schemaGemini);
  if (node && typeof node === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (k === 'type' && Array.isArray(v)) { out.type = v.find((t) => t !== 'null'); if (v.includes('null')) out.nullable = true; }
      else out[k] = schemaGemini(v);
    }
    return out;
  }
  return node;
}

// Verifica que quien llama sea un operador habilitado (tabla usuarios)
async function esAdmin(req: Request): Promise<{ ok: boolean; email: string }> {
  const auth = req.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return { ok: false, email: '' };
  const userClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user?.email) return { ok: false, email: '' };
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data } = await sb.from('usuarios').select('id').ilike('email', user.email).eq('activo', true).maybeSingle();
  return { ok: !!data, email: user.email.toLowerCase() };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const adm = await esAdmin(req);
  if (!adm.ok) return json({ error: 'Tenés que estar logueado como operador para importar.' }, 403);
  const GEMINI_KEY = Deno.env.get('GEMINI_API_KEY');
  const ANTHROPIC_KEY = Deno.env.get('ANTHROPIC_API_KEY');
  if (!GEMINI_KEY && !ANTHROPIC_KEY) return json({ error: 'Falta el secreto GEMINI_API_KEY (o ANTHROPIC_API_KEY) en Supabase.' }, 500);

  let body: { texto?: string; rubros?: string[] };
  try { body = await req.json(); } catch { return json({ error: 'Body inválido' }, 400); }
  const texto = (body.texto || '').trim();
  if (texto.length < 200) return json({ error: 'El PDF no tiene texto legible (¿es una imagen escaneada?).' }, 400);
  const rubros = body.rubros || [];

  const base = `Sos un asistente experto en administración de consorcios en Argentina. Recibís el texto de una liquidación de
expensas formato "Mis Expensas" (Ley 941 CABA) de cualquier sistema (Octavo Piso, Roman, Sistemas Administrativos u otro).
Devolvé SOLO los datos pedidos, exactos, sin inventar. Números argentinos: "1.234.567,89" = 1234567.89; negativos con "-" o paréntesis.
Categorías de prorrateo destino: A = expensas ordinarias (columna principal), B = cocheras o segunda columna de ordinarias
("Expensas B"), C = fondo / cuota extraordinaria / obras / pintura / reserva, D = gastos particulares. Usá la misma asignación en todo.
periodo "YYYY-MM" (ej. Septiembre 2026 → "2026-09"); fechas "YYYY-MM-DD"; lo que no esté → null o 0.`;

  // ---- Consulta 1: consorcio + planilla de UF (formato compacto para que la respuesta sea corta) ----
  const instrUnidades = `${base}
Tarea: datos del consorcio, período, vencimientos, interés de mora si lo informa, columnas de prorrateo y la planilla
"Estado de cuentas y prorrateo" COMPLETA (todas las UF, sin omitir ninguna). Campos de cada UF, claves cortas:
u = n° de UF (entero), d = depto/piso tal cual, p = propietario, a/b/c/dd = % de las columnas A/B/C/D (0 si no existe),
s = deuda neta que arrastra DESPUÉS de los pagos del período (columna "Deuda" o saldo neto; negativo si pagó de más),
pg = pagos recibidos en el período (columna "Pagos Recibidos"; 0 si no existe), i = intereses punitorios, t = total a pagar de la UF. No incluyas los importes prorrateados (los calculo yo).
cols: una por columna de prorrateo del PDF con su título, categoría y total de la columna.
tg = total general de gastos; td = total de la columna TOTAL de la planilla.`;
  const schemaUnidades = {
    type: 'object',
    properties: {
      adm: { type: 'object', properties: { nombre: { type: 'string' }, cuit: { type: 'string' }, email: { type: 'string' }, telefono: { type: 'string' } } },
      con: { type: 'object', properties: { nombre: { type: 'string' }, direccion: { type: 'string' }, cuit: { type: 'string' } }, required: ['nombre'] },
      periodo: { type: 'string' }, v1: { type: ['string', 'null'] }, v2: { type: ['string', 'null'] }, mora: { type: ['number', 'null'] },
      cols: { type: 'array', items: { type: 'object', properties: { tit: { type: 'string' }, cat: { type: 'string', enum: ['A', 'B', 'C', 'D'] }, tot: { type: 'number' } }, required: ['tit', 'cat', 'tot'] } },
      uf: { type: 'array', items: { type: 'object', properties: {
        u: { type: 'integer' }, d: { type: 'string' }, p: { type: 'string' },
        a: { type: 'number' }, b: { type: 'number' }, c: { type: 'number' }, dd: { type: 'number' },
        s: { type: 'number' }, pg: { type: 'number' }, i: { type: 'number' }, t: { type: 'number' },
      }, required: ['u', 'd', 'p', 'a', 'b', 'c', 'dd', 's', 'i', 't'] } },
      tg: { type: 'number' }, td: { type: 'number' },
      obs: { type: 'array', items: { type: 'string' } },
    },
    required: ['con', 'periodo', 'cols', 'uf', 'tg', 'td'],
  };

  // ---- Consulta 2: gastos + empleados ----
  const instrGastos = `${base}
Tarea: todos los gastos del período y los empleados, EN EL MISMO ORDEN en que aparecen en el PDF.
Gastos (claves cortas): r = rubro del sistema, EXACTAMENTE uno de:
${rubros.join(' | ')}
Elegí el rubro por el título numerado bajo el que está el gasto en el PDF (ej. "4 ABONO DE SERVICIOS"): si el sistema tiene un rubro
con ese mismo nombre, usá ese; no lo cambies por otro parecido ni por lo que diga el concepto.
p = proveedor (nombre solo, sin CUIT ni domicilio, o null; en sueldos y cargas sociales siempre null);
cu = CUIT del proveedor o null; dom = domicilio del proveedor o null; tc = tipo de comprobante si lo dice ("Factura A", "Factura B",
"Factura C", "Recibo", "Ticket") o null; nc = número de comprobante tal cual (ej. "00001-00026176") o null si no tiene o dice S/N o S/C;
d = concepto TAL CUAL figura, completo y sin resumir (hasta 300 caracteres), quitándole sólo el proveedor, el CUIT, el domicilio,
el "Periodo ..." y el tipo y número de comprobante, que van en sus propios campos;
pe = período que dice la línea ("Periodo Noviembre/2026" → "2026-11") o null si la línea no lo dice;
ex = true si la línea está marcada EXTRAORDINARIO;
c = categoría A/B/C/D según la columna donde está el importe; m = importe. Un ítem por cada comprobante/concepto, incluidos
sueldos y cargas sociales (rubro de sueldos: un ítem por el neto de cada empleado y uno por cada aporte/contribución).
Empleados: n = nombre, cu = CUIL o null, ca = cargo, cat = categoría o null, b = sueldo básico, ne = neto cobrado.`;
  const schemaGastos = {
    type: 'object',
    properties: {
      g: { type: 'array', items: { type: 'object', properties: {
        r: { type: 'string' }, p: { type: ['string', 'null'] }, cu: { type: ['string', 'null'] }, dom: { type: ['string', 'null'] },
        tc: { type: ['string', 'null'] }, nc: { type: ['string', 'null'] }, d: { type: 'string' }, pe: { type: ['string', 'null'] }, ex: { type: 'boolean' },
        c: { type: 'string', enum: ['A', 'B', 'C', 'D'] }, m: { type: 'number' },
      }, required: ['r', 'd', 'c', 'm'] } },
      e: { type: 'array', items: { type: 'object', properties: {
        n: { type: 'string' }, cu: { type: ['string', 'null'] }, ca: { type: 'string' }, cat: { type: ['string', 'null'] }, b: { type: 'number' }, ne: { type: 'number' },
      }, required: ['n', 'ca', 'b', 'ne'] } },
      obs: { type: 'array', items: { type: 'string' } },
    },
    required: ['g'],
  };

  // ---- Consulta 3: lo que no son importes a prorratear (recibos de sueldo, estado financiero, notas, formas de pago) ----
  const instrExtras = `${base}
Tarea: copiar tal cual estas secciones (si alguna no está, devolvela vacía).
su = recibos de sueldo de "Remuneraciones al personal": uno por empleado con n = nombre, cu = CUIL, ca = cargo tal cual,
cat = categoría del edificio, pe = período del sueldo "YYYY-MM", fi = fecha de ingreso, viv = true si el cargo dice "con vivienda",
h = haberes (cada línea de la columna de haberes: c = concepto tal cual, m = importe), de = deducciones (cada línea de la columna
de deducciones: c = concepto tal cual, m = importe), br = total bruto, td = total deducciones, ne = total neto.
ef = cuadros del "Estado financiero" en el orden del PDF, incluido el "Estado patrimonial": t = título del cuadro,
f = filas (l = texto de la fila, m = importe con su signo).
notas = texto completo de la sección NOTAS, con saltos de línea entre párrafos.
fp = formas de pago: titular, banco, cuenta, cbu, alias, sucursal.`;
  const schemaExtras = {
    type: 'object',
    properties: {
      su: { type: 'array', items: { type: 'object', properties: {
        n: { type: 'string' }, cu: { type: ['string', 'null'] }, ca: { type: 'string' }, cat: { type: ['string', 'null'] }, pe: { type: ['string', 'null'] },
        fi: { type: ['string', 'null'] }, viv: { type: 'boolean' },
        h: { type: 'array', items: { type: 'object', properties: { c: { type: 'string' }, m: { type: 'number' } }, required: ['c', 'm'] } },
        de: { type: 'array', items: { type: 'object', properties: { c: { type: 'string' }, m: { type: 'number' } }, required: ['c', 'm'] } },
        br: { type: 'number' }, td: { type: 'number' }, ne: { type: 'number' },
      }, required: ['n', 'ca', 'h', 'de', 'br', 'td', 'ne'] } },
      ef: { type: 'array', items: { type: 'object', properties: {
        t: { type: 'string' }, f: { type: 'array', items: { type: 'object', properties: { l: { type: 'string' }, m: { type: 'number' } }, required: ['l', 'm'] } },
      }, required: ['t', 'f'] } },
      notas: { type: ['string', 'null'] },
      fp: { type: 'object', properties: { titular: { type: ['string', 'null'] }, banco: { type: ['string', 'null'] }, cuenta: { type: ['string', 'null'] }, cbu: { type: ['string', 'null'] }, alias: { type: ['string', 'null'] }, sucursal: { type: ['string', 'null'] } } },
    },
    required: ['su', 'ef'],
  };

  const conTimeout = (ms: number) => { const c = new AbortController(); const t = setTimeout(() => c.abort(), ms); return { signal: c.signal, listo: () => clearTimeout(t) }; };

  /**
   * Otros modelos de Gemini para cuando el principal está saturado. Se le pregunta a Google cuáles hay (así no dependen
   * de nombres escritos a mano que cambian con el tiempo) y se toman los "flash" de texto, una sola vez por ejecución.
   */
  let alternativos: Promise<string[]> | null = null;
  const modelosAlternativos = (principal: string): Promise<string[]> => alternativos ||= (async () => {
    const fijos = (Deno.env.get('GEMINI_MODELOS_ALTERNATIVOS') || '').split(',').map((x) => x.trim()).filter(Boolean);
    if (fijos.length) return fijos;
    try {
      const t = conTimeout(8000);
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${GEMINI_KEY}`, { signal: t.signal });
      const d = await r.json() as { models?: { name: string; supportedGenerationMethods?: string[] }[] };
      t.listo();
      return (d.models || []).filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
        .map((m) => m.name.replace(/^models\//, ''))
        .filter((n) => /^gemini-[\d.]+-flash(-lite)?$/.test(n) && n !== principal)
        .sort((a, b) => Number(/lite/.test(a)) - Number(/lite/.test(b)) || b.localeCompare(a, undefined, { numeric: true }))
        .slice(0, 2);
    } catch { return []; }
  })();

  /** Una consulta a la IA: Gemini (reintenta y, si sigue saturado, prueba con otros modelos de Gemini) y, si falla, Claude. Tiempos acotados al límite de Supabase. */
  const consultar = async (instrucciones: string, schema: unknown, nombre: string): Promise<Record<string, unknown>> => {
    let errorGemini = '';
    if (GEMINI_KEY) {
      const MODEL = Deno.env.get('GEMINI_MODEL') || 'gemini-3.8-flash';
      const cuerpo = JSON.stringify({
        systemInstruction: { parts: [{ text: instrucciones }] },
        contents: [{ role: 'user', parts: [{ text: `Texto de la liquidación:\n\n${texto}` }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 12000, responseMimeType: 'application/json', responseSchema: schemaGemini(schema) },
      });
      // Intentos: el modelo principal dos veces y, si Google responde "saturado", hasta dos modelos alternativos
      const cola: string[] = [MODEL, MODEL]; let sumados = false; const empezo = Date.now();
      for (let intento = 1; intento <= cola.length; intento++) {
        const modelo = cola[intento - 1];
        const restante = (ANTHROPIC_KEY ? 80000 : 125000) - (Date.now() - empezo); if (restante < 15000) break;
        const t = conTimeout(Math.min(restante, modelo === MODEL ? 60000 : 45000));
        try {
          const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent?key=${GEMINI_KEY}`, {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: cuerpo, signal: t.signal,
          });
          const data = await r.json().catch(() => ({})) as { error?: { message?: string }; candidates?: { content?: { parts?: { text?: string }[] } }[] };
          if (r.ok) {
            const txt = data.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
            try { return JSON.parse(txt); } catch { errorGemini = 'respuesta ilegible'; break; }
          }
          errorGemini = data.error?.message || `respondió ${r.status}`;
          // Un error que no es de saturación en el modelo principal no se arregla reintentando; en un alternativo se pasa al siguiente
          if (r.status !== 503 && r.status !== 429 && r.status !== 500 && modelo === MODEL) break;
          if (intento === 1) await new Promise((res) => setTimeout(res, 3000));
          if (intento === 2 && !sumados) { sumados = true; cola.push(...await modelosAlternativos(MODEL)); }
        } catch (e) {
          errorGemini = (e as Error).name === 'AbortError' ? 'tardó demasiado' : (e as Error).message;
          if (modelo === MODEL) break;
        } finally { t.listo(); }
      }
      if (/high demand|overloaded|unavailable/i.test(errorGemini)) errorGemini = 'el servicio está saturado en este momento (se probó con el modelo principal y con los alternativos)';
      if (!ANTHROPIC_KEY) throw new Error(`Gemini (${nombre}): ${errorGemini}. Probá de nuevo en unos minutos.`);
    }
    const MODEL = Deno.env.get('ANTHROPIC_MODEL') || 'claude-sonnet-5-5';
    const t = conTimeout(115000);
    try {
      const r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST', signal: t.signal,
        headers: { 'x-api-key': ANTHROPIC_KEY!, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({
          model: MODEL, max_tokens: 20000,
          system: `${instrucciones}\n\nRespondé ÚNICAMENTE con un JSON válido (sin texto antes ni después, sin \`\`\`) que cumpla este esquema:\n${JSON.stringify(schema)}`,
          messages: [{ role: 'user', content: `Texto de la liquidación:\n\n${texto}\n\nRespondé sólo con el JSON, empezando directamente con {` }],
        }),
      });
      const data = await r.json() as { error?: { message?: string }; stop_reason?: string; content?: { type: string; text?: string }[] };
      if (!r.ok) throw new Error(`${errorGemini ? `Gemini: ${errorGemini}. ` : ''}${/credit balance/i.test(data.error?.message || '') ? 'El servicio de respaldo (Anthropic) no tiene saldo cargado. Probá de nuevo en unos minutos.' : `Anthropic (${nombre}): ${data.error?.message || `respondió ${r.status}`}`}`);
      let txt = (data.content || []).filter((c) => c.type === 'text').map((c) => c.text || '').join('').trim();
      txt = txt.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
      if (txt.indexOf('{') > 0) txt = txt.slice(txt.indexOf('{'));
      if (data.stop_reason === 'max_tokens') throw new Error(`Anthropic (${nombre}): la respuesta se cortó por tamaño (liquidación muy larga). Probá importando sólo las páginas de unidades/gastos.`);
      try { return JSON.parse(txt.slice(0, txt.lastIndexOf('}') + 1)); }
      catch {
        console.error(`Anthropic (${nombre}) respuesta ilegible:`, txt.slice(0, 500));
        throw new Error(`${errorGemini ? `Gemini: ${errorGemini} · ` : ''}Anthropic (${nombre}): devolvió una respuesta que no se pudo interpretar (empieza: ${txt.slice(0, 80).replace(/\s+/g, ' ')}…).`);
      }
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw new Error(`${errorGemini ? `Gemini: ${errorGemini} · ` : ''}Anthropic (${nombre}): tardó demasiado. Probá de nuevo.`);
      throw e;
    } finally { t.listo(); }
  };

  const r2 = (n: unknown) => Math.round((Number(n) || 0) * 100) / 100;

  // Dos consultas en paralelo; después se expande el formato compacto al que usa la app
  const trabajo = async (): Promise<unknown> => {
    // La tercera consulta es complementaria: si falla, se importa igual y se avisa
    let errorExtras = '';
    const [u, g, ex] = await Promise.all([consultar(instrUnidades, schemaUnidades, 'unidades'), consultar(instrGastos, schemaGastos, 'gastos'),
      consultar(instrExtras, schemaExtras, 'detalle').catch((e) => { errorExtras = e instanceof Error ? e.message : String(e); return {} as Record<string, unknown>; })]);
    type UF = { u: number; d: string; p: string; a: number; b: number; c: number; dd: number; s: number; pg?: number; i: number; t: number };
    type Col = { tit: string; cat: 'A' | 'B' | 'C' | 'D'; tot: number };
    const cols = ((u.cols as Col[]) || []);
    const totCat: Record<string, number> = { A: 0, B: 0, C: 0, D: 0 };
    for (const c of cols) totCat[c.cat] += Number(c.tot) || 0;
    const unidades = ((u.uf as UF[]) || []).map((x) => ({
      uf: Number(x.u), depto: String(x.d || ''), propietario: String(x.p || ''),
      coef_a: r2(x.a), coef_b: r2(x.b), coef_c: r2(x.c), coef_d: r2(x.dd),
      monto_a: r2(totCat.A * (Number(x.a) || 0) / 100), monto_b: r2(totCat.B * (Number(x.b) || 0) / 100),
      monto_c: r2(totCat.C * (Number(x.c) || 0) / 100), monto_d: r2(totCat.D * (Number(x.dd) || 0) / 100),
      saldo_anterior: r2(x.s), pagos: r2(x.pg), intereses: r2(x.i), total: r2(x.t),
    }));
    type G = { r: string; p: string | null; cu?: string | null; dom?: string | null; tc?: string | null; nc?: string | null; d: string; pe?: string | null; ex?: boolean; c: string; m: number };
    type E = { n: string; cu: string | null; ca: string; cat: string | null; b: number; ne: number };
    const gastos = ((g.g as G[]) || []).map((x) => ({ rubro_pdf: x.r, rubro_sistema: x.r, proveedor: x.p || null, cuit_proveedor: x.cu || null, domicilio_proveedor: x.dom || null,
      tipo_comprobante: x.tc || null, comprobante: x.nc || null, descripcion: x.d, periodo: /^\d{4}-\d{2}$/.test(x.pe || '') ? x.pe : null, extraordinario: !!x.ex, categoria: x.c, monto: r2(x.m) }));
    type L = { c: string; m: number };
    type S = { n: string; cu?: string | null; ca: string; cat?: string | null; pe?: string | null; fi?: string | null; viv?: boolean; h: L[]; de: L[]; br: number; td: number; ne: number };
    const lin = (ls: L[]) => (ls || []).map((l) => ({ concepto: String(l.c || ''), monto: r2(l.m) }));
    const sueldos = ((ex.su as S[]) || []).map((s) => ({ nombre: s.n, cuil: s.cu || null, cargo: s.ca, categoria: s.cat || null, periodo: s.pe || null, fecha_ingreso: s.fi || null,
      vive_en_edificio: !!s.viv, haberes: lin(s.h), deducciones: lin(s.de), bruto: r2(s.br), total_deducciones: r2(s.td), neto: r2(s.ne) }));
    const mismo = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
    const empleados = ((g.e as E[]) || []).map((e) => { const s = sueldos.find((y) => mismo(y.nombre, e.n)); return { nombre: e.n, cuil: e.cu || s?.cuil || null, cargo: e.ca, categoria: e.cat || s?.categoria || null,
      sueldo_basico: r2(e.b), neto: r2(e.ne), fecha_ingreso: s?.fecha_ingreso || null, vive_en_edificio: s ? s.vive_en_edificio : /con vivienda/i.test(e.ca) }; });
    const estado_financiero = ((ex.ef as { t: string; f: { l: string; m: number }[] }[]) || []).map((c) => ({ titulo: String(c.t || ''), filas: (c.f || []).map((f) => ({ texto: String(f.l || ''), monto: r2(f.m) })) }));
    const con = (u.con as { nombre?: string; direccion?: string; cuit?: string }) || {};
    return { resultado: {
      administracion: u.adm || {}, consorcio: { nombre: con.nombre || '', direccion: con.direccion || '', cuit: con.cuit || '' },
      periodo: u.periodo, vencimiento_1: u.v1 || null, vencimiento_2: u.v2 || null, interes_mora_mensual_pct: u.mora ?? null,
      columnas: cols.map((c) => ({ titulo_pdf: c.tit, categoria: c.cat, total: r2(c.tot) })),
      unidades, gastos, empleados, sueldos, estado_financiero, notas: (ex.notas as string) || null, formas_pago: ex.fp || null,
      totales: { gastos: r2(u.tg), distribuido: r2(u.td) },
      observaciones: [...((u.obs as string[]) || []), ...((g.obs as string[]) || []),
        ...(errorExtras ? [`No se pudo leer el detalle de sueldos, el estado financiero ni las notas (${errorExtras}). El resto se importa igual.`] : [])],
    } };
  };

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(ctrl) {
      const latido = setInterval(() => { try { ctrl.enqueue(enc.encode(' ')); } catch { /* cerrado */ } }, 10000);
      try {
        const res = await trabajo();
        ctrl.enqueue(enc.encode('\n' + JSON.stringify(res)));
      } catch (e) {
        ctrl.enqueue(enc.encode('\n' + JSON.stringify({ error: e instanceof Error ? e.message : String(e) })));
      } finally { clearInterval(latido); ctrl.close(); }
    },
  });
  return new Response(stream, { headers: { ...cors, 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' } });
});
