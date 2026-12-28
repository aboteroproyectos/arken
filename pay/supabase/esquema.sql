-- ARKEN PAY · esquema de la base de datos en la nube (Supabase / PostgreSQL 15+)
--
-- Se ejecuta en el «SQL Editor» del proyecto de Supabase: la primera vez y otra vez con cada versión
-- que lo indique (0.3.0 lo exige). Crea:
--   · la tabla arken_pay_eventos, la bitácora de todo lo que pasa en ARKEN PAY;
--   · un disparador que impide modificar o borrar eventos (ni siquiera el dueño de la base desde la
--     API: solo quedaría el acceso directo de superusuario, que deja rastro en Supabase);
--   · la función arken_pay_agregar_evento, la ÚNICA forma de escribir: verifica dentro de una
--     transacción quién escribe (sesión con contraseña), que su rol lo permita, que el evento sea el
--     siguiente número y que enlace con el hash del anterior;
--   · la función arken_pay_ingresar, que comprueba la contraseña en la base y frena los intentos
--     repetidos;
--   · seguridad por filas (RLS): solo los usuarios autenticados del proyecto leen, nadie escribe
--     directo en la tabla.
-- Es seguro ejecutarlo de nuevo: no borra datos.

create table if not exists public.arken_pay_eventos (
  seq         bigint      primary key check (seq > 0),
  id          text        not null unique,
  tipo        text        not null,
  fecha       text        not null,          -- texto ISO tal cual lo selló el programa (entra en el hash)
  usuario     text        not null,
  datos       jsonb       not null,
  hash_previo text        not null,
  hash        text        not null unique check (hash ~ '^[0-9a-f]{64}$'),
  recibido    timestamptz not null default now(),
  autor       uuid        not null default auth.uid()
);

comment on table public.arken_pay_eventos is 'ARKEN PAY: bitácora inmutable de eventos (facturas, notas, recaudos, usuarios...). No admite cambios ni borrados.';

-- Inmutabilidad
create or replace function public.arken_pay_bloquear_cambios() returns trigger
language plpgsql as $$
begin
  raise exception 'La bitácora de ARKEN PAY no admite cambios ni borrados. Corrija con un evento nuevo (nota, reversión).';
end $$;

drop trigger if exists arken_pay_sin_cambios on public.arken_pay_eventos;
create trigger arken_pay_sin_cambios before update or delete on public.arken_pay_eventos
  for each row execute function public.arken_pay_bloquear_cambios();

drop trigger if exists arken_pay_sin_vaciar on public.arken_pay_eventos;
create trigger arken_pay_sin_vaciar before truncate on public.arken_pay_eventos
  for each statement execute function public.arken_pay_bloquear_cambios();

-- ═══════════ Quién es quién ═══════════
-- Todos los equipos entran a Supabase con la misma cuenta de conexión; la persona se identifica con su
-- usuario y contraseña de ARKEN PAY. Aquí se verifica esa contraseña y se entrega una sesión de 12
-- horas: sin ella nadie escribe, y nadie puede escribir a nombre de otro ni fuera de su rol.

create table if not exists public.arken_pay_usuarios (
  id         text primary key,
  usuario    text not null unique,
  roles      text[] not null,
  activo     boolean not null default true,
  clave_hash text not null
);
create table if not exists public.arken_pay_sesiones (
  token_hash text primary key,
  usuario_id text not null references public.arken_pay_usuarios(id),
  creada     timestamptz not null default now(),
  vence      timestamptz not null
);
create table if not exists public.arken_pay_intentos (
  usuario text primary key,
  fallos  int not null default 0,
  hasta   timestamptz
);
alter table public.arken_pay_usuarios enable row level security;
alter table public.arken_pay_sesiones enable row level security;
alter table public.arken_pay_intentos enable row level security;
revoke all on public.arken_pay_usuarios, public.arken_pay_sesiones, public.arken_pay_intentos from public, anon, authenticated;

-- PBKDF2-HMAC-SHA256 (32 bytes), igual al del programa: «pbkdf2$iteraciones$sal$huella»
create or replace function public.arken_pay_clave_ok(p_clave text, p_guardada text) returns boolean
language plpgsql immutable set search_path = pg_catalog as $$
declare
  v  text[] := string_to_array(coalesce(p_guardada, ''), '$');
  k  bytea := convert_to(coalesce(p_clave, ''), 'UTF8');
  ip bytea := '\x';
  op bytea := '\x';
  u  bytea;
  r  bit(256);
begin
  if v[1] is distinct from 'pbkdf2' or v[2] !~ '^\d{1,7}$' or v[3] !~ '^([0-9a-f]{2})+$' or v[4] !~ '^[0-9a-f]{64}$' then
    return false;
  end if;
  if octet_length(k) > 64 then k := sha256(k); end if;
  k := k || decode(repeat('00', 64 - octet_length(k)), 'hex');
  for i in 0..63 loop
    ip := ip || set_byte('\x00'::bytea, 0, get_byte(k, i) # 54);
    op := op || set_byte('\x00'::bytea, 0, get_byte(k, i) # 92);
  end loop;
  u := sha256(op || sha256(ip || decode(v[3], 'hex') || '\x00000001'::bytea));
  r := ('x' || encode(u, 'hex'))::bit(256);
  for i in 2..v[2]::int loop
    u := sha256(op || sha256(ip || u));
    r := r # ('x' || encode(u, 'hex'))::bit(256);
  end loop;
  return r = ('x' || v[4])::bit(256);
end $$;

-- Mantiene la tabla de usuarios al día con los eventos de usuarios
create or replace function public.arken_pay_reflejar_usuario(p_tipo text, p_datos jsonb, p_usuario text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id text := coalesce(p_datos->>'id', '');
begin
  if p_tipo = 'usuario.creado' then
    insert into public.arken_pay_usuarios (id, usuario, roles, clave_hash)
      values (v_id, lower(trim(p_datos->>'usuario')), array(select jsonb_array_elements_text(p_datos->'roles')), p_datos->>'claveHash')
      on conflict do nothing;
  elsif p_tipo = 'usuario.actualizado' then
    update public.arken_pay_usuarios set
      roles      = case when jsonb_typeof(p_datos->'roles') = 'array' then array(select jsonb_array_elements_text(p_datos->'roles')) else roles end,
      activo     = case when jsonb_typeof(p_datos->'activo') = 'boolean' then (p_datos->>'activo')::boolean else activo end,
      clave_hash = coalesce(nullif(p_datos->>'claveHash', ''), clave_hash)
      where id = v_id;
  elsif p_tipo in ('usuario.clave_cambiada', 'usuario.clave_recuperada') then
    update public.arken_pay_usuarios set clave_hash = p_datos->>'claveHash' where id = v_id;
  end if;
  -- Quien cambia de contraseña, de roles o queda inactivo vuelve a ingresar en los demás equipos
  if (p_tipo = 'usuario.actualizado' and (p_datos ? 'claveHash' or p_datos ? 'activo')) or p_tipo = 'usuario.clave_recuperada' then
    delete from public.arken_pay_sesiones where usuario_id = v_id;
  end if;
end $$;

-- Al pasar de la versión 0.2: usuarios que ya existían en la bitácora
do $$
declare e record;
begin
  if not exists (select 1 from public.arken_pay_usuarios) then
    for e in select tipo, datos, usuario from public.arken_pay_eventos where tipo like 'usuario.%' order by seq loop
      perform public.arken_pay_reflejar_usuario(e.tipo, e.datos, e.usuario);
    end loop;
  end if;
end $$;

-- Ingreso: devuelve {ok, id, token} o {ok:false, espera}. No lanza error para que el conteo de
-- intentos fallidos quede guardado.
create or replace function public.arken_pay_ingresar(p_usuario text, p_clave text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_nombre text := lower(trim(coalesce(p_usuario, '')));
  v_u      public.arken_pay_usuarios%rowtype;
  v_i      public.arken_pay_intentos%rowtype;
  v_token  text;
begin
  if auth.uid() is null then raise exception 'ARKEN_PAY_SIN_SESION: inicie sesión.'; end if;
  perform pg_advisory_xact_lock(hashtext('arken_pay_ingreso:' || v_nombre));
  select * into v_i from public.arken_pay_intentos where usuario = v_nombre;
  if v_i.hasta is not null and v_i.hasta > now() then
    return jsonb_build_object('ok', false, 'espera', ceil(extract(epoch from v_i.hasta - now())));
  end if;
  select * into v_u from public.arken_pay_usuarios where usuario = v_nombre and activo;
  -- Con un usuario que no existe se hace el mismo trabajo: el tiempo de respuesta no lo delata
  if not public.arken_pay_clave_ok(p_clave, coalesce(v_u.clave_hash, 'pbkdf2$210000$00112233445566778899aabbccddeeff$' || repeat('0', 64))) or v_u.id is null then
    if exists (select 1 from public.arken_pay_usuarios where usuario = v_nombre) then
      insert into public.arken_pay_intentos as i (usuario, fallos) values (v_nombre, 1)
        on conflict (usuario) do update set fallos = i.fallos + 1,
          hasta = case when i.fallos + 1 >= 5 then now() + make_interval(secs => least(900, 30 * power(2, least(i.fallos - 4, 5)))) end;
    end if;
    return jsonb_build_object('ok', false);
  end if;
  delete from public.arken_pay_intentos where usuario = v_nombre;
  delete from public.arken_pay_sesiones where vence < now();
  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.arken_pay_sesiones (token_hash, usuario_id, vence)
    values (encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), v_u.id, now() + interval '12 hours');
  return jsonb_build_object('ok', true, 'id', v_u.id, 'token', v_token);
end $$;

create or replace function public.arken_pay_salir(p_token text) returns void
language sql security definer set search_path = public, pg_temp as $$
  delete from public.arken_pay_sesiones where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
$$;

-- Qué rol puede escribir cada evento: la misma tabla PERMISOS de nucleo/arken-pay-nucleo.js (una
-- prueba comprueba que sean iguales). '*' = cualquier usuario con sesión.
create or replace function public.arken_pay_roles(p_tipo text) returns text[]
language sql immutable set search_path = pg_catalog as $$
  select case p_tipo
    when 'sistema.iniciado' then array['*']
    when 'sistema.recuperacion_definida' then array['administrador']
    when 'usuario.clave_recuperada' then array['*']
    when 'usuario.creado' then array['administrador']
    when 'usuario.actualizado' then array['administrador']
    when 'usuario.clave_cambiada' then array['*']
    when 'empresa.registrada' then array['administrador']
    when 'empresa.actualizada' then array['administrador']
    when 'resolucion.registrada' then array['administrador', 'facturacion']
    when 'parametro.registrado' then array['administrador', 'aprobador']
    when 'cliente.registrado' then array['administrador', 'facturacion', 'tesoreria']
    when 'cliente.actualizado' then array['administrador', 'facturacion', 'tesoreria']
    when 'proyecto.registrado' then array['administrador', 'facturacion']
    when 'proyecto.actualizado' then array['administrador', 'facturacion']
    when 'factura.registrada' then array['facturacion']
    when 'factura.reclasificada' then array['aprobador']
    when 'factura.evento_radian' then array['facturacion', 'tesoreria']
    when 'factura.garantia_liberada' then array['facturacion', 'tesoreria']
    when 'nota.registrada' then array['facturacion', 'aprobador']
    when 'factura.registro_anulado' then array['aprobador']
    when 'nota.registro_anulado' then array['aprobador']
    when 'resolucion.registro_anulado' then array['administrador', 'aprobador']
    when 'cliente.documento_corregido' then array['administrador', 'aprobador']
    when 'empresa.nit_corregido' then array['administrador']
    when 'soporte.agregado' then array['facturacion', 'tesoreria', 'aprobador']
    when 'recaudo.registrado' then array['tesoreria']
    when 'recaudo.reversado' then array['aprobador']
    when 'saldo_favor.aplicado' then array['tesoreria']
    when 'retencion.certificada' then array['tesoreria', 'facturacion']
    when 'banco.movimientos_importados' then array['tesoreria']
    when 'banco.conciliado' then array['tesoreria']
    when 'banco.conciliacion_deshecha' then array['tesoreria', 'aprobador']
    when 'periodo.cerrado' then array['aprobador']
    when 'periodo.reabierto' then array['aprobador']
  end;
$$;

-- Escritura controlada: la ÚNICA forma de agregar a la bitácora
drop function if exists public.arken_pay_agregar_evento(bigint, text, text, text, text, jsonb, text, text);
create or replace function public.arken_pay_agregar_evento(
  p_seq bigint, p_id text, p_tipo text, p_fecha text, p_usuario text, p_datos jsonb, p_hash_previo text, p_hash text,
  p_token text default '', p_codigo text default ''
) returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_ultimo_seq  bigint;
  v_ultimo_hash text;
  v_roles       text[] := public.arken_pay_roles(p_tipo);
  v_u           public.arken_pay_usuarios%rowtype;
  v_codigo_hash text;
begin
  if auth.uid() is null then
    raise exception 'ARKEN_PAY_SIN_SESION: inicie sesión.';
  end if;
  if coalesce((p_datos->>'esquema')::int, 1) < 2 then
    raise exception 'ARKEN_PAY_VERSION: actualice ARKEN PAY en este equipo para poder registrar.';
  end if;
  if v_roles is null then
    raise exception 'ARKEN_PAY_VERSION: la base no conoce «%». Ejecute el esquema.sql de esta versión.', p_tipo;
  end if;
  -- Un escritor a la vez: los demás esperan y luego ven el número actualizado
  perform pg_advisory_xact_lock(hashtext('arken_pay_eventos'));
  select seq, hash into v_ultimo_seq, v_ultimo_hash from public.arken_pay_eventos order by seq desc limit 1;
  v_ultimo_seq  := coalesce(v_ultimo_seq, 0);
  v_ultimo_hash := coalesce(v_ultimo_hash, '');
  if p_seq <> v_ultimo_seq + 1 or p_hash_previo <> v_ultimo_hash then
    raise exception 'ARKEN_PAY_CONFLICTO: otro usuario registró algo primero (último %).', v_ultimo_seq
      using errcode = '40001';
  end if;

  if p_tipo = 'sistema.iniciado' then
    if v_ultimo_seq <> 0 then raise exception 'ARKEN_PAY_PERMISO: el sistema ya fue iniciado.'; end if;
  elsif p_tipo = 'usuario.creado' and not exists (select 1 from public.arken_pay_usuarios) then
    if not (p_datos->'roles' ? 'administrador') then raise exception 'ARKEN_PAY_PERMISO: el primer usuario debe ser administrador.'; end if;
  elsif p_tipo = 'usuario.clave_recuperada' then
    select datos->>'recuperacionHash' into v_codigo_hash from public.arken_pay_eventos
      where tipo in ('sistema.iniciado', 'sistema.recuperacion_definida', 'usuario.clave_recuperada') and datos ? 'recuperacionHash'
      order by seq desc limit 1;
    if not public.arken_pay_clave_ok(p_codigo, v_codigo_hash) then raise exception 'ARKEN_PAY_PERMISO: el código de recuperación no es válido.'; end if;
    if not exists (select 1 from public.arken_pay_usuarios where id = p_datos->>'id' and activo and 'administrador' = any(roles)) then
      raise exception 'ARKEN_PAY_PERMISO: solo un administrador recupera su contraseña con el código.';
    end if;
  else
    select u.* into v_u from public.arken_pay_sesiones s join public.arken_pay_usuarios u on u.id = s.usuario_id
      where s.token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex') and s.vence > now() and u.activo;
    if v_u.id is null then raise exception 'ARKEN_PAY_INGRESO: su sesión venció. Vuelva a escribir su contraseña.'; end if;
    if v_u.id <> p_usuario then raise exception 'ARKEN_PAY_PERMISO: no se puede registrar a nombre de otra persona.'; end if;
    if not ('*' = any(v_roles) or v_roles && v_u.roles) then raise exception 'ARKEN_PAY_PERMISO: su rol no permite «%».', p_tipo; end if;
    if p_tipo = 'usuario.clave_cambiada' and p_datos->>'id' is distinct from p_usuario then
      raise exception 'ARKEN_PAY_PERMISO: cada usuario cambia solo su propia contraseña.';
    end if;
  end if;

  insert into public.arken_pay_eventos (seq, id, tipo, fecha, usuario, datos, hash_previo, hash)
    values (p_seq, p_id, p_tipo, p_fecha, p_usuario, p_datos, p_hash_previo, p_hash);
  if p_tipo like 'usuario.%' then
    perform public.arken_pay_reflejar_usuario(p_tipo, p_datos, p_usuario);
  end if;
  return p_seq;
end $$;

-- Restaurar una copia completa, o pasar de «Solo este equipo» a la nube: solo en una base vacía
create or replace function public.arken_pay_importar(p_eventos jsonb) returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  e        jsonb;
  v_seq    bigint := 0;
  v_previo text := '';
begin
  if auth.uid() is null then raise exception 'ARKEN_PAY_SIN_SESION: inicie sesión.'; end if;
  perform pg_advisory_xact_lock(hashtext('arken_pay_eventos'));
  if exists (select 1 from public.arken_pay_eventos) then
    raise exception 'ARKEN_PAY_NO_VACIA: la base ya tiene datos. Una copia solo se restaura en una base vacía.';
  end if;
  for e in select value from jsonb_array_elements(p_eventos) loop
    v_seq := v_seq + 1;
    if (e->>'seq')::bigint <> v_seq or coalesce(e->>'hashPrevio', '') <> v_previo then
      raise exception 'La copia no está completa: falla en el registro %.', v_seq;
    end if;
    insert into public.arken_pay_eventos (seq, id, tipo, fecha, usuario, datos, hash_previo, hash)
      values (v_seq, e->>'id', e->>'tipo', e->>'fecha', coalesce(e->>'usuario', ''), e->'datos', v_previo, e->>'hash');
    v_previo := e->>'hash';
    if e->>'tipo' like 'usuario.%' then
      perform public.arken_pay_reflejar_usuario(e->>'tipo', e->'datos', e->>'usuario');
    end if;
  end loop;
  return v_seq;
end $$;

-- Versión de este esquema: el programa la consulta para saber si hay que ejecutarlo de nuevo
create or replace function public.arken_pay_version() returns int
language sql immutable as $$ select 2 $$;

-- Seguridad por filas
alter table public.arken_pay_eventos enable row level security;

drop policy if exists arken_pay_leer on public.arken_pay_eventos;
create policy arken_pay_leer on public.arken_pay_eventos for select to authenticated using (true);
-- Sin políticas de insert/update/delete: nadie escribe directo, solo con la función.

revoke all on public.arken_pay_eventos from anon;
revoke insert, update, delete, truncate on public.arken_pay_eventos from authenticated;
grant select on public.arken_pay_eventos to authenticated;
do $$
declare f record;
begin
  -- Nadie ejecuta las funciones internas; las cinco públicas, solo con la sesión de Supabase iniciada
  for f in select p.oid::regprocedure as firma, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'arken\_pay\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.firma);
    if f.proname in ('arken_pay_agregar_evento', 'arken_pay_ingresar', 'arken_pay_salir', 'arken_pay_importar', 'arken_pay_version') then
      execute format('grant execute on function %s to authenticated', f.firma);
    end if;
  end loop;
end $$;

-- Documentos soporte (XML y PDF de facturas y notas), guardados por su hash SHA-256.
-- Solo se agregan: no se modifican ni se borran. El hash se verifica en la base.
create table if not exists public.arken_pay_documentos (
  hash      text        primary key check (hash ~ '^[0-9a-f]{64}$'),
  nombre    text        not null default '',
  contenido text        not null,                 -- base64
  recibido  timestamptz not null default now(),
  autor     uuid        not null default auth.uid()
);

create or replace function public.arken_pay_verificar_documento() returns trigger
language plpgsql set search_path = public as $$
begin
  if encode(sha256(decode(new.contenido, 'base64')), 'hex') <> new.hash then
    raise exception 'El documento no corresponde a su hash.';
  end if;
  if octet_length(new.contenido) > 21000000 then
    raise exception 'El documento supera 15 MB.';
  end if;
  return new;
end $$;

drop trigger if exists arken_pay_doc_hash on public.arken_pay_documentos;
create trigger arken_pay_doc_hash before insert on public.arken_pay_documentos
  for each row execute function public.arken_pay_verificar_documento();
drop trigger if exists arken_pay_doc_sin_cambios on public.arken_pay_documentos;
create trigger arken_pay_doc_sin_cambios before update or delete on public.arken_pay_documentos
  for each row execute function public.arken_pay_bloquear_cambios();

alter table public.arken_pay_documentos enable row level security;
drop policy if exists arken_pay_doc_leer on public.arken_pay_documentos;
create policy arken_pay_doc_leer on public.arken_pay_documentos for select to authenticated using (true);
drop policy if exists arken_pay_doc_agregar on public.arken_pay_documentos;
create policy arken_pay_doc_agregar on public.arken_pay_documentos for insert to authenticated with check (true);
revoke all on public.arken_pay_documentos from anon;
revoke update, delete, truncate on public.arken_pay_documentos from authenticated;
grant select, insert on public.arken_pay_documentos to authenticated;
revoke all on function public.arken_pay_verificar_documento() from public, anon, authenticated;
