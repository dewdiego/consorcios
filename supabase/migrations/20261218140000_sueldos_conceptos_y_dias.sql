-- Sueldos: conceptos con nombre propio (en el recibo y fijos por empleado) y mes incompleto (días trabajados).
-- Se puede ejecutar más de una vez.
ALTER TABLE sueldo_liquidaciones ADD COLUMN IF NOT EXISTS conceptos jsonb NOT NULL DEFAULT '[]';   -- [{concepto, tipo: rem|norem|desc, monto}]
ALTER TABLE sueldo_liquidaciones ADD COLUMN IF NOT EXISTS dias_trabajados int;                     -- NULL = mes completo
ALTER TABLE empleados ADD COLUMN IF NOT EXISTS conceptos jsonb NOT NULL DEFAULT '[]';              -- conceptos que se repiten todos los meses

-- Control: tienen que salir las tres columnas
SELECT table_name, column_name FROM information_schema.columns
WHERE table_schema = 'public' AND (table_name, column_name) IN (('sueldo_liquidaciones', 'conceptos'), ('sueldo_liquidaciones', 'dias_trabajados'), ('empleados', 'conceptos'));
