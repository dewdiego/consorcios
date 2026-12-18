-- Bonificación anual de encargados (Res. S.T. 1934/2015): 20% del básico, se paga con el aguinaldo de diciembre.
-- Queda en Sueldos → Parámetros para poder cambiar el porcentaje. Se puede ejecutar más de una vez.
INSERT INTO parametros (clave, grupo, descripcion, valor, orden) VALUES
  ('cv_bonif_anual_pct', 'convenio', 'Bonificación anual con el aguinaldo de diciembre: % del básico (Res. 1934/2015)', 20, 8)
ON CONFLICT (clave) DO NOTHING;
SELECT clave, descripcion, valor FROM parametros WHERE clave = 'cv_bonif_anual_pct';
