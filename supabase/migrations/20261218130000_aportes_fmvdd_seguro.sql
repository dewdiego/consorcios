-- Dos descuentos al encargado que faltaban en el recibo (convenio de encargados):
--   FATERYH - FMVDD (art. 27 del convenio): 1%      ·      Seguro de vida entera (Res. 100/2019): 0,75%
-- Quedan en Sueldos → Parámetros, donde cada administración puede cambiarlos. Se puede ejecutar más de una vez.
INSERT INTO parametros (clave, grupo, descripcion, valor, orden) VALUES
  ('ap_fmvdd',       'aportes', 'FATERYH - FMVDD (convenio art. 27) %',     1,    6),
  ('ap_seguro_vida', 'aportes', 'Seguro de vida entera (Res. 100/2019) %',  0.75, 7)
ON CONFLICT (clave) DO NOTHING;

-- Control: los aportes del empleado tienen que sumar 21,75
SELECT clave, descripcion, valor FROM parametros WHERE grupo = 'aportes' ORDER BY orden;
