-- Trabajos del edificio: un trabajo sin unidad es de las partes comunes y lo ven todos los vecinos del consorcio.
-- Usa la misma tabla que los trabajos en unidades. Se puede correr más de una vez.
ALTER TABLE trabajos_unidad ALTER COLUMN unidad_id DROP NOT NULL;
