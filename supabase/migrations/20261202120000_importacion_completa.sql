-- Liquidaciones importadas desde PDF: se guarda tal cual lo que no se puede recalcular
-- (detalle de los recibos de sueldo, estado financiero, formas de pago y pagos recibidos por UF)
-- para reimprimir la liquidación igual que la original. Se puede correr más de una vez.
ALTER TABLE liquidaciones ADD COLUMN IF NOT EXISTS datos_importados jsonb;
