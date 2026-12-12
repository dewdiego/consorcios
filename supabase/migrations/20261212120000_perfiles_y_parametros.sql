-- Perfiles de usuario que se cumplen de verdad, perfil "Contador" y parámetros de sueldos por administración.
-- Se puede correr más de una vez.
--
-- Qué puede cada perfil dentro de su administración:
--   admin     todo, y además gestionar usuarios
--   operador  todo, menos gestionar usuarios
--   contador  CARGA: sueldos (empleados, liquidaciones, escala, parámetros) y el envío de recibos.
--             VE: gastos, expensas, bancos, proveedores, cuentas corrientes.   NO VE: la comunicación con los vecinos.
--   consulta  ve todo, no modifica nada
-- El bloqueo está en la base: aunque alguien saltee la pantalla, no puede guardar lo que su perfil no permite.

-- ==================== 1. Perfil nuevo ====================
ALTER TABLE usuarios DROP CONSTRAINT IF EXISTS usuarios_rol_check;
ALTER TABLE usuarios ADD CONSTRAINT usuarios_rol_check CHECK (rol IN ('admin', 'operador', 'consulta', 'contador'));

CREATE OR REPLACE FUNCTION mi_rol() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT u.rol FROM usuarios u WHERE lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', '')) AND u.activo LIMIT 1;
$$;

-- ==================== 2. Parámetros de sueldos por administración ====================
-- `parametros` queda como los valores por defecto del sistema; cada administración guarda sus propios valores acá.
CREATE TABLE IF NOT EXISTS parametros_adm (
  administracion_id uuid NOT NULL DEFAULT mi_administracion() REFERENCES administracion(id) ON DELETE CASCADE,
  clave text NOT NULL REFERENCES parametros(clave) ON DELETE CASCADE,
  valor numeric(14,4) NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (administracion_id, clave)
);
ALTER TABLE parametros_adm ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "admin_all_parametros_adm" ON parametros_adm;
CREATE POLICY "admin_all_parametros_adm" ON parametros_adm FOR ALL TO authenticated USING (adm_visible(administracion_id)) WITH CHECK (adm_visible(administracion_id));

-- Lo que ya estaba cargado no se pierde: cada administración arranca con los valores actuales
INSERT INTO parametros_adm (administracion_id, clave, valor)
SELECT a.id, p.clave, p.valor FROM administracion a CROSS JOIN parametros p
ON CONFLICT DO NOTHING;

-- Los parámetros de MI administración (el valor propio y, si no tiene, el por defecto)
CREATE OR REPLACE FUNCTION mis_parametros() RETURNS TABLE (clave text, grupo text, descripcion text, valor numeric, orden int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.clave, p.grupo, p.descripcion, coalesce(a.valor, p.valor), p.orden
  FROM parametros p LEFT JOIN parametros_adm a ON a.clave = p.clave AND a.administracion_id = mi_administracion()
  WHERE es_admin();
$$;

-- ==================== 3. Qué puede modificar y qué puede ver cada perfil ====================
CREATE OR REPLACE FUNCTION puede_escribir(tabla text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE mi_rol()
    WHEN 'admin' THEN (tabla <> 'parametros' OR es_superadmin())      -- los valores por defecto del sistema sólo los toca el superadmin
    WHEN 'operador' THEN tabla NOT IN ('parametros', 'usuarios')      -- no puede cambiarse el perfil ni crear usuarios
    WHEN 'contador' THEN tabla = ANY (ARRAY['empleados', 'sueldo_liquidaciones', 'convenio_escalas', 'parametros_adm', 'normativa_avisos_estado', 'cola_envios'])
    ELSE false END;
$$;

CREATE OR REPLACE FUNCTION puede_leer(tabla text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(mi_rol(), '') <> 'contador' OR NOT (tabla = ANY (ARRAY[
    'comunicados', 'reclamos', 'reclamo_eventos', 'consultas', 'encuestas', 'trabajos_unidad', 'trabajos_pagos', 'reservas', 'infracciones', 'faltas',
    'reuniones', 'invitados', 'accesos', 'solicitudes_acceso', 'portal_info', 'push_suscripciones', 'notificaciones']));
$$;
GRANT EXECUTE ON FUNCTION mi_rol(), mis_parametros(), puede_escribir(text), puede_leer(text) TO authenticated;

-- Freno al guardar: corta el alta, la modificación o el borrado con un mensaje claro (un filtro silencioso dejaría creer que se guardó).
-- Sólo frena a los usuarios del panel; las funciones del sistema (portal de vecinos, envíos, recordatorios) no pasan por acá.
CREATE OR REPLACE FUNCTION _solo_con_permiso() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coalesce(auth.role(), '') = 'authenticated' AND NOT puede_escribir(TG_TABLE_NAME) THEN
    RAISE EXCEPTION 'Tu perfil (%) no permite modificar esto. Pedile el cambio a quien administra.',
      CASE coalesce(mi_rol(), '') WHEN 'contador' THEN 'contador' WHEN 'consulta' THEN 'solo consulta' WHEN 'admin' THEN 'administrador' WHEN 'operador' THEN 'operador' ELSE 'sin perfil' END
      USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END $$;

DO $$
DECLARE t text;
BEGIN
  -- Todas las tablas del sistema que tienen reglas de acceso
  FOR t IN SELECT DISTINCT tablename FROM pg_policies WHERE schemaname = 'public' LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS solo_con_permiso ON public.%I', t);
    EXECUTE format('CREATE TRIGGER solo_con_permiso BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION _solo_con_permiso()', t);
  END LOOP;
  -- Lo que el contador no ve
  FOREACH t IN ARRAY ARRAY['comunicados', 'reclamos', 'reclamo_eventos', 'consultas', 'encuestas', 'trabajos_unidad', 'trabajos_pagos', 'reservas', 'infracciones', 'faltas',
    'reuniones', 'invitados', 'accesos', 'solicitudes_acceso', 'portal_info', 'push_suscripciones', 'notificaciones'] LOOP
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = t) THEN
      EXECUTE format('DROP POLICY IF EXISTS "rol_lee_%s" ON public.%I', t, t);
      EXECUTE format('CREATE POLICY "rol_lee_%s" ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING (puede_leer(%L))', t, t, t);
    END IF;
  END LOOP;
END $$;
