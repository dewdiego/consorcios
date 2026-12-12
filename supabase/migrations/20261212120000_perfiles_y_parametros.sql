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
--
-- Además: "Ver como" (sólo superadmin). Mientras está activo, la base lo trata como el perfil o el usuario elegido
-- (ve lo mismo que él) y todo queda en sólo lectura.

-- ==================== 1. Perfil nuevo ====================
ALTER TABLE usuarios DROP CONSTRAINT IF EXISTS usuarios_rol_check;
ALTER TABLE usuarios ADD CONSTRAINT usuarios_rol_check CHECK (rol IN ('admin', 'operador', 'consulta', 'contador'));

-- ==================== 1b. "Ver como" (sólo superadmin) ====================
-- Una fila por superadmin que está mirando como otro. Nadie la lee ni la escribe directo: sólo las funciones de abajo.
CREATE TABLE IF NOT EXISTS ver_como_activo (
  email text PRIMARY KEY,                                   -- el superadmin (en minúsculas)
  usuario_id uuid REFERENCES usuarios(id) ON DELETE CASCADE, -- ver como este usuario…
  rol text,                                                 -- …o como este perfil, en la administración que tenga elegida
  desde timestamptz NOT NULL DEFAULT now(),
  CHECK (usuario_id IS NOT NULL OR rol IS NOT NULL)
);
ALTER TABLE ver_como_activo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ver_como_activo FROM anon, authenticated;

-- Como quién estoy mirando (sin filas = soy yo mismo)
CREATE OR REPLACE FUNCTION _viendo() RETURNS TABLE (tipo text, rol text, administracion_id uuid, nombre text, email text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN o.id IS NULL THEN 'rol' ELSE 'usuario' END, coalesce(o.rol, v.rol), coalesce(o.administracion_id, yo.administracion_id),
         coalesce(o.nombre, yo.nombre), lower(coalesce(o.email, yo.email))
  FROM ver_como_activo v
  JOIN usuarios yo ON lower(yo.email) = v.email AND yo.activo AND yo.superadmin
  LEFT JOIN usuarios o ON o.id = v.usuario_id AND o.activo
  WHERE v.email = lower(coalesce(auth.jwt() ->> 'email', '')) AND (o.id IS NOT NULL OR v.rol IS NOT NULL)
  LIMIT 1;
$$;

-- Empezar a ver como un usuario o un perfil; sin parámetros, volver a ser uno mismo
CREATE OR REPLACE FUNCTION ver_como(p_usuario uuid DEFAULT NULL, p_rol text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE yo text := lower(coalesce(auth.jwt() ->> 'email', ''));
BEGIN
  IF NOT EXISTS (SELECT 1 FROM usuarios u WHERE lower(u.email) = yo AND u.activo AND u.superadmin) THEN
    RAISE EXCEPTION 'Sólo un superadmin puede usar "Ver como"' USING ERRCODE = '42501';
  END IF;
  DELETE FROM ver_como_activo WHERE email = yo;
  IF p_usuario IS NOT NULL THEN
    INSERT INTO ver_como_activo (email, usuario_id) VALUES (yo, p_usuario);
  ELSIF p_rol IS NOT NULL THEN
    IF p_rol NOT IN ('admin', 'operador', 'consulta', 'contador') THEN RAISE EXCEPTION 'Perfil desconocido: %', p_rol; END IF;
    INSERT INTO ver_como_activo (email, rol) VALUES (yo, p_rol);
  END IF;
END $$;

-- Las funciones de contexto responden como el usuario que se está mirando
CREATE OR REPLACE FUNCTION mi_rol() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT v.rol FROM _viendo() v),
    (SELECT u.rol FROM usuarios u WHERE lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', '')) AND u.activo LIMIT 1));
$$;
CREATE OR REPLACE FUNCTION mi_administracion() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT v.administracion_id FROM _viendo() v),
    (SELECT u.administracion_id FROM usuarios u WHERE lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', '')) AND u.activo LIMIT 1));
$$;
CREATE OR REPLACE FUNCTION es_superadmin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT NOT EXISTS (SELECT 1 FROM _viendo())
    AND EXISTS (SELECT 1 FROM usuarios u WHERE lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', '')) AND u.activo AND u.superadmin AND u.ver_todo);
$$;
CREATE OR REPLACE FUNCTION tiene_superadmin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT NOT EXISTS (SELECT 1 FROM _viendo())
    AND EXISTS (SELECT 1 FROM usuarios u WHERE lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', '')) AND u.activo AND u.superadmin);
$$;

-- Quién soy para la aplicación (ya resuelto el "ver como"). Devuelve NULL si el mail no es un usuario del panel.
CREATE OR REPLACE FUNCTION mi_sesion() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'nombre', coalesce(v.nombre, u.nombre), 'rol', coalesce(v.rol, u.rol), 'activo', u.activo,
    'superadmin', u.superadmin AND v.rol IS NULL, 'superadmin_real', u.superadmin,
    'administracion_id', coalesce(v.administracion_id, u.administracion_id), 'ver_todo', u.ver_todo,
    'viendo', CASE WHEN v.rol IS NULL THEN NULL ELSE jsonb_build_object('tipo', v.tipo, 'nombre', v.nombre, 'email', v.email, 'rol', v.rol) END)
  FROM usuarios u LEFT JOIN _viendo() v ON true
  WHERE lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', '')) LIMIT 1;
$$;
GRANT EXECUTE ON FUNCTION _viendo(), ver_como(uuid, text), mi_sesion() TO authenticated;

-- ==================== 1c. Consorcios permitidos por usuario ====================
-- Sin filas para un usuario = ve todos los consorcios de su administración. Con filas = sólo esos.
CREATE TABLE IF NOT EXISTS usuario_consorcios (
  usuario_id uuid NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  consorcio_id uuid NOT NULL REFERENCES consorcios(id) ON DELETE CASCADE,
  PRIMARY KEY (usuario_id, consorcio_id)
);
ALTER TABLE usuario_consorcios ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "admin_all_usuario_consorcios" ON usuario_consorcios;
CREATE POLICY "admin_all_usuario_consorcios" ON usuario_consorcios FOR ALL TO authenticated
  USING (es_admin() AND consorcio_visible(consorcio_id) AND EXISTS (SELECT 1 FROM usuarios u WHERE u.id = usuario_id AND adm_visible(u.administracion_id)))
  WITH CHECK (es_admin() AND consorcio_visible(consorcio_id) AND EXISTS (SELECT 1 FROM usuarios u WHERE u.id = usuario_id AND adm_visible(u.administracion_id)));
GRANT ALL ON usuario_consorcios TO authenticated, service_role;

-- ¿Mi usuario (o el que estoy mirando con "ver como") puede entrar a este consorcio?
CREATE OR REPLACE FUNCTION consorcio_permitido(cid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH yo AS (
    SELECT u.id FROM usuarios u
    WHERE lower(u.email) = coalesce((SELECT v.email FROM _viendo() v WHERE v.tipo = 'usuario'), lower(coalesce(auth.jwt() ->> 'email', ''))) LIMIT 1)
  SELECT NOT EXISTS (SELECT 1 FROM usuario_consorcios uc JOIN yo ON yo.id = uc.usuario_id)
      OR EXISTS (SELECT 1 FROM usuario_consorcios uc JOIN yo ON yo.id = uc.usuario_id WHERE uc.consorcio_id = cid);
$$;
-- Todo lo que cuelga de un consorcio (gastos, liquidaciones, sueldos, unidades…) ya pasa por acá
CREATE OR REPLACE FUNCTION consorcio_visible(cid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT es_superadmin() OR (cid IS NULL AND es_admin())
      OR (EXISTS (SELECT 1 FROM consorcios c WHERE c.id = cid AND c.administracion_id = mi_administracion()) AND consorcio_permitido(cid));
$$;
GRANT EXECUTE ON FUNCTION consorcio_permitido(uuid) TO authenticated;
-- Y la lista de consorcios en sí
DROP POLICY IF EXISTS "consorcios_permitidos" ON consorcios;
CREATE POLICY "consorcios_permitidos" ON consorcios AS RESTRICTIVE FOR SELECT TO authenticated USING (es_superadmin() OR consorcio_permitido(id));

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
  SELECT NOT EXISTS (SELECT 1 FROM _viendo()) AND CASE mi_rol()      -- en "ver como" no se guarda nada
    WHEN 'admin' THEN (tabla <> 'parametros' OR es_superadmin())      -- los valores por defecto del sistema sólo los toca el superadmin
    WHEN 'operador' THEN tabla NOT IN ('parametros', 'usuarios', 'usuario_consorcios')      -- no puede cambiarse el perfil ni crear usuarios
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
    IF EXISTS (SELECT 1 FROM _viendo()) THEN
      RAISE EXCEPTION 'Estás en "Ver como": es sólo lectura. Volvé a tu usuario para guardar cambios.' USING ERRCODE = '42501';
    END IF;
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
