-- Fotos de los trabajos en unidades y de los mantenimientos del edificio (rutas dentro del almacenamiento "archivos").
-- Las sube la administración y las ven los vecinos en el portal. Se puede correr más de una vez.
ALTER TABLE trabajos_unidad ADD COLUMN IF NOT EXISTS fotos text[] NOT NULL DEFAULT '{}';
ALTER TABLE mantenimientos  ADD COLUMN IF NOT EXISTS fotos text[] NOT NULL DEFAULT '{}';
