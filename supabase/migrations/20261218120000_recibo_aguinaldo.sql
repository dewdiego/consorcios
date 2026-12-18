-- Recibo de aguinaldo aparte del sueldo del mes.
-- Hasta ahora había un solo recibo por empleado y por período; ahora puede haber dos: el mensual y el de SAC.
-- Se puede ejecutar más de una vez.
ALTER TABLE sueldo_liquidaciones ADD COLUMN IF NOT EXISTS tipo text NOT NULL DEFAULT 'mensual';
ALTER TABLE sueldo_liquidaciones DROP CONSTRAINT IF EXISTS sueldo_liquidaciones_tipo_check;
ALTER TABLE sueldo_liquidaciones ADD CONSTRAINT sueldo_liquidaciones_tipo_check CHECK (tipo IN ('mensual', 'sac'));
ALTER TABLE sueldo_liquidaciones DROP CONSTRAINT IF EXISTS sueldo_liquidaciones_empleado_id_periodo_key;
ALTER TABLE sueldo_liquidaciones DROP CONSTRAINT IF EXISTS sueldo_liquidaciones_empleado_periodo_tipo_key;
ALTER TABLE sueldo_liquidaciones ADD CONSTRAINT sueldo_liquidaciones_empleado_periodo_tipo_key UNIQUE (empleado_id, periodo, tipo);

-- Control: tiene que devolver una sola fila, la de (empleado_id, periodo, tipo)
SELECT conname, pg_get_constraintdef(oid) AS definicion FROM pg_constraint
WHERE conrelid = 'sueldo_liquidaciones'::regclass AND contype = 'u';
