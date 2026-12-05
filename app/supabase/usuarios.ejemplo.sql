-- Asignar rol a cada persona del equipo (alternativa manual a la pantalla Usuarios de la app).
-- 1) En Supabase: Authentication → Users → "Add user" → correo + contraseña (marcá "Auto Confirm User"), uno por persona.
-- 2) Copiá este archivo, reemplazá los correos por los reales y pegalo en el SQL Editor.
-- Roles: admin · vendedor · enc_tienda · enc_ventas · enc_deposito. Permisos de cada rol: src/lib/permisos.js.
-- Las iniciales NO se pueden repetir entre personas (forman el número de nota: NV-AM-0001).
-- Es seguro correrlo más de una vez (actualiza, no duplica).

select erp_configurar_usuario('nadia@ejemplo.com',   'admin',        'Nadia',         'NT');
select erp_configurar_usuario('alex@ejemplo.com',    'vendedor',     'Alex Molina',  'AM');
select erp_configurar_usuario('bruno@ejemplo.com',   'vendedor',     'Bruno Acuña',  'BA');
select erp_configurar_usuario('nuria@ejemplo.com',    'vendedor',     'Nuria Torres',   'NO');
select erp_configurar_usuario('monica@ejemplo.com',    'enc_deposito', 'Mónica Cáceres',  'MC');
select erp_configurar_usuario('paula@ejemplo.com',   'enc_tienda',   'Paula Acosta', 'PA');
select erp_configurar_usuario('julia@ejemplo.com', 'enc_ventas',   'Julia Castro', 'JC');

-- Para dar de baja a alguien sin borrar su historial:
--   update erp_perfiles set activo = false where id = (select id from auth.users where email = 'correo@ejemplo.com');
