-- FAL (Fondo de Asistencia Laboral, F.1272): porcentaje informativo para la guía de sueldos.
-- 1% general; 2,5% si el consorcio es MiPyME o entidad sin fines de lucro calificada (RG ARCA 5907/2026). Queda en 0 hasta cargarlo.
-- Se descuenta de las contribuciones patronales: no se suma al costo. Se puede correr más de una vez.
INSERT INTO parametros (clave, grupo, descripcion, valor, orden) VALUES
  ('co_fal', 'contribuciones', 'FAL %: 1 general, 2,5 MiPyME o sin fines de lucro (no se suma al costo)', 0, 8)
ON CONFLICT (clave) DO NOTHING;
