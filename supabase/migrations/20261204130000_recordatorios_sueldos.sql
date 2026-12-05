-- Recordatorios de sueldos (función recordar-sueldos): registro de lo ya enviado, para no mandar dos veces el mismo día.
-- Sólo la usa la función, con la clave de servicio. Se puede correr más de una vez.
CREATE TABLE IF NOT EXISTS recordatorios_enviados (
  clave text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE recordatorios_enviados ENABLE ROW LEVEL SECURITY;
