-- Recibo de aguinaldo aparte del sueldo del mes.
-- Hasta ahora había un solo recibo por empleado y por período; ahora puede haber dos: el mensual y el de SAC.
-- Se puede ejecutar más de una vez.
ALTER TABLE sueldo_liquidaciones ADD COLUMN IF NOT EXISTS tipo text NOT NULL DEFAULT 'mensual';
ALTER TABLE sueldo_liquidaciones DROP CONSTRAINT IF EXISTS sueldo_liquidaciones_tipo_check;
ALTER TABLE sueldo_liquidaciones ADD CONSTRAINT sueldo_liquidaciones_tipo_check CHECK (tipo IN ('mensual', 'sac'));
ALTER TABLE sueldo_liquidaciones DROP CONSTRAINT IF EXISTS sueldo_liquidaciones_empleado_id_periodo_key;
ALTER TABLE sueldo_liquidaciones DROP CONSTRAINT IF EXISTS sueldo_liquidaciones_empleado_periodo_tipo_key;
ALTER TABLE sueldo_liquidaciones ADD CONSTRAINT sueldo_liquidaciones_empleado_periodo_tipo_key UNIQUE (empleado_id, periodo, tipo);

-- Dos descuentos al encargado que faltaban en el recibo (convenio de encargados):
--   FATERYH - FMVDD (art. 27 del convenio): 1%      ·      Seguro de vida entera (Res. 100/2019): 0,75%
-- Quedan en Sueldos → Parámetros, donde cada administración puede cambiarlos. Se puede ejecutar más de una vez.
INSERT INTO parametros (clave, grupo, descripcion, valor, orden) VALUES
  ('ap_fmvdd',       'aportes', 'FATERYH - FMVDD (convenio art. 27) %',     1,    6),
  ('ap_seguro_vida', 'aportes', 'Seguro de vida entera (Res. 100/2019) %',  0.75, 7)
ON CONFLICT (clave) DO NOTHING;

-- Sueldos: conceptos con nombre propio (en el recibo y fijos por empleado) y mes incompleto (días trabajados).
-- Se puede ejecutar más de una vez.
ALTER TABLE sueldo_liquidaciones ADD COLUMN IF NOT EXISTS conceptos jsonb NOT NULL DEFAULT '[]';   -- [{concepto, tipo: rem|norem|desc, monto}]
ALTER TABLE sueldo_liquidaciones ADD COLUMN IF NOT EXISTS dias_trabajados int;                     -- NULL = mes completo
ALTER TABLE empleados ADD COLUMN IF NOT EXISTS conceptos jsonb NOT NULL DEFAULT '[]';              -- conceptos que se repiten todos los meses

