-- Rubros de gastos iguales a los del formato "Mis Expensas" (Ley 941 CABA), en el mismo orden y con la misma numeración
-- que usa la liquidación. Los gastos ya cargados conservan su rubro: los rubros viejos se renombran, no se borran.
-- "Ascensores" y "Seguridad / Vigilancia" no existen en ese formato: sus gastos pasan a "Abono de servicios".
-- Se puede correr más de una vez.

-- 1) Renombrar los que tienen equivalente directo
UPDATE rubros SET nombre = 'Detalle de sueldos y cargas sociales' WHERE nombre = 'Sueldos y cargas sociales'      AND NOT EXISTS (SELECT 1 FROM rubros WHERE nombre = 'Detalle de sueldos y cargas sociales');
UPDATE rubros SET nombre = 'Abono de servicios'                   WHERE nombre = 'Abonos y servicios'             AND NOT EXISTS (SELECT 1 FROM rubros WHERE nombre = 'Abono de servicios');
UPDATE rubros SET nombre = 'Mantenimiento partes comunes'         WHERE nombre = 'Reparaciones y mantenimiento'   AND NOT EXISTS (SELECT 1 FROM rubros WHERE nombre = 'Mantenimiento partes comunes');
UPDATE rubros SET nombre = 'Gastos bancarios'                     WHERE nombre = 'Bancarios e impuestos'          AND NOT EXISTS (SELECT 1 FROM rubros WHERE nombre = 'Gastos bancarios');
UPDATE rubros SET nombre = 'Gastos de limpieza'                   WHERE nombre = 'Limpieza'                       AND NOT EXISTS (SELECT 1 FROM rubros WHERE nombre = 'Gastos de limpieza');
UPDATE rubros SET nombre = 'Gastos de administración'             WHERE nombre = 'Administración / Honorarios'    AND NOT EXISTS (SELECT 1 FROM rubros WHERE nombre = 'Gastos de administración');
UPDATE rubros SET nombre = 'Pagos del período por seguros'        WHERE nombre = 'Seguros'                        AND NOT EXISTS (SELECT 1 FROM rubros WHERE nombre = 'Pagos del período por seguros');

-- 2) Crear los que falten
INSERT INTO rubros (nombre, orden) VALUES
  ('Detalle de sueldos y cargas sociales', 1), ('Aportes y contribuciones', 2), ('Servicios públicos', 3), ('Abono de servicios', 4),
  ('Mantenimiento partes comunes', 5), ('Trabajos de reparaciones en unidades', 6), ('Gastos bancarios', 7), ('Gastos de limpieza', 8),
  ('Gastos de administración', 9), ('Pagos del período por seguros', 10), ('Otros', 11), ('Gastos particulares', 12)
ON CONFLICT (nombre) DO NOTHING;

-- 3) Orden y numeración
UPDATE rubros SET orden = CASE nombre
  WHEN 'Detalle de sueldos y cargas sociales' THEN 1 WHEN 'Aportes y contribuciones' THEN 2 WHEN 'Servicios públicos' THEN 3 WHEN 'Abono de servicios' THEN 4
  WHEN 'Mantenimiento partes comunes' THEN 5 WHEN 'Trabajos de reparaciones en unidades' THEN 6 WHEN 'Gastos bancarios' THEN 7 WHEN 'Gastos de limpieza' THEN 8
  WHEN 'Gastos de administración' THEN 9 WHEN 'Pagos del período por seguros' THEN 10 WHEN 'Otros' THEN 11 WHEN 'Gastos particulares' THEN 12 END
WHERE nombre IN ('Detalle de sueldos y cargas sociales', 'Aportes y contribuciones', 'Servicios públicos', 'Abono de servicios', 'Mantenimiento partes comunes',
  'Trabajos de reparaciones en unidades', 'Gastos bancarios', 'Gastos de limpieza', 'Gastos de administración', 'Pagos del período por seguros', 'Otros', 'Gastos particulares');

-- 4) Los dos rubros que no existen en "Mis Expensas": sus gastos y provisiones pasan a "Abono de servicios" y el rubro se quita
UPDATE gastos      SET rubro_id = (SELECT id FROM rubros WHERE nombre = 'Abono de servicios') WHERE rubro_id IN (SELECT id FROM rubros WHERE nombre IN ('Ascensores', 'Seguridad / Vigilancia'));
UPDATE provisiones SET rubro_id = (SELECT id FROM rubros WHERE nombre = 'Abono de servicios') WHERE rubro_id IN (SELECT id FROM rubros WHERE nombre IN ('Ascensores', 'Seguridad / Vigilancia'));
DELETE FROM rubros WHERE nombre IN ('Ascensores', 'Seguridad / Vigilancia');
