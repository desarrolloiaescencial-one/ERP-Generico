// Verificación de SOLO LECTURA de lo que dejó erp_schema.sql en la instancia (DATABASE_URL, Session pooler 5432).
// Comprueba: tablas y RLS, permisos de anon/authenticated, funciones, bucket y que los otros proyectos no se tocaron.
import pg from 'pg'

const cliente = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } })
const q = async (sql, params) => (await cliente.query(sql, params)).rows
let fallas = 0
const ok = (cond, texto) => {
  console.log(`${cond ? 'OK   ' : 'FALLA'}  ${texto}`)
  if (!cond) fallas++
}

await cliente.connect()
try {
  const tablas = (await q("select c.relname as t, c.relrowsecurity as rls, (select count(*)::int from pg_policy p where p.polrelid = c.oid) as politicas from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'erp\\_%' order by 1"))
  ok(tablas.length === 14, `14 tablas erp_* (hay ${tablas.length})`)
  ok(tablas.every((t) => t.rls), 'RLS activado en todas las tablas erp_*')
  for (const t of tablas) console.log(`        ${t.t}: ${t.politicas} política(s)`)

  const privilegios = await q(
    "select t.relname as tabla, has_table_privilege('anon', t.oid, 'select,insert,update,delete') as anon_todo, has_table_privilege('anon', t.oid, 'select') as anon_select, has_table_privilege('authenticated', t.oid, 'delete') as auth_delete, has_table_privilege('authenticated', t.oid, 'select') as auth_select from pg_class t join pg_namespace n on n.oid = t.relnamespace where n.nspname = 'public' and t.relkind = 'r' and t.relname like 'erp\\_%'",
  )
  ok(privilegios.every((p) => !p.anon_select), 'anon NO puede ni leer las tablas erp_*')
  ok(privilegios.every((p) => !p.auth_delete), 'authenticated NO puede borrar en ninguna tabla erp_*')
  ok(privilegios.every((p) => p.auth_select), 'authenticated puede leer (filtrado por las políticas de miembro)')

  const vista = await q("select has_table_privilege('anon', 'public.erp_catalogo_publico', 'select') as anon, has_table_privilege('authenticated', 'public.erp_catalogo_publico', 'select') as auth")
  ok(vista[0].anon && vista[0].auth, 'el catálogo público (vista) se puede leer sin login')

  const funcion = async (firma, rol) => (await q('select has_function_privilege($1, $2, $3) as p', [rol, firma, 'execute']))[0].p
  for (const f of ['erp_registrar_venta(jsonb)', 'erp_anular_venta(jsonb)', 'erp_actualizar_comision_venta(jsonb)', 'erp_guardar_producto(jsonb)', 'erp_guardar_unidad(jsonb)', 'erp_ver_claves()']) {
    ok(!(await funcion(f, 'anon')) && (await funcion(f, 'authenticated')), `${f}: anon NO, authenticated sí`)
  }
  const alta = 'erp_configurar_usuario(text, erp_rol_usuario, text, text, text)'
  ok(!(await funcion(alta, 'anon')) && !(await funcion(alta, 'authenticated')), 'erp_configurar_usuario: ni anon ni authenticated (solo quien administra el proyecto)')

  const reg = await q("select estado, jsonb_array_length(tablas)::int as n from proyectos where identificador = 'erp'")
  ok(reg.length === 1, `registrado en proyectos (estado ${reg[0]?.estado}, ${reg[0]?.n} elementos)`)
  ok((await q('select count(*)::int as c from erp_config'))[0].c >= 6, 'ajustes base cargados')

  const bucket = await q("select public from storage.buckets where id = 'erp_productos'")
  ok(bucket.length === 1 && bucket[0].public === true, 'bucket erp_productos existe (lectura pública)')
  const comprobantes = await q("select public from storage.buckets where id = 'erp_comprobantes'")
  ok(comprobantes.length === 1 && comprobantes[0].public === false, 'bucket erp_comprobantes existe (privado)')
  const polStorage = await q("select count(*)::int as c from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'storage' and c.relname = 'objects' and p.polname like 'erp\\_%'")
  ok(polStorage[0].c === 8, `8 políticas erp_* en storage.objects: 4 de fotos y 4 de comprobantes (hay ${polStorage[0].c})`)

  ok((await q("select count(*)::int as c from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'auth' and not t.tgisinternal"))[0].c === 0, 'sin triggers sobre auth.users')

  // Gestión de usuarios: las funciones de la app sí; el alta interna (sin control) NUNCA desde la app.
  for (const f of ['erp_crear_usuario(text,text,erp_rol_usuario,text,text)', 'erp_editar_usuario(uuid,text,text,erp_rol_usuario,text,boolean)', 'erp_cambiar_clave(uuid,text)', 'erp_uso_almacenamiento()',
    'erp_eliminar_productos(jsonb)', 'erp_eliminar_productos_de_baja(jsonb)', 'erp_borrar_ventas(jsonb)', 'erp_resumir_movimientos(jsonb)', 'erp_previsualizar_limpieza(jsonb)',
    'erp_guardar_ci(uuid,text)', 'erp_ver_ci(uuid)']) {
    const [p] = await q(`select has_function_privilege('anon', '${f}', 'execute') as anon, has_function_privilege('authenticated', '${f}', 'execute') as auth`)
    ok(!p.anon && p.auth, `${f.split('(')[0]}: anon NO, authenticated sí (adentro exige superadmin)`)
  }
  const [interno] = await q("select has_function_privilege('authenticated', 'erp_crear_usuario_interno(text,text,erp_rol_usuario,text,text)', 'execute') as auth, has_function_privilege('anon', 'erp_crear_usuario_interno(text,text,erp_rol_usuario,text,text)', 'execute') as anon")
  ok(!interno.auth && !interno.anon, 'erp_crear_usuario_interno: ni anon ni authenticated')

  // El CI (contraseña = CI) vive en su propia tabla: RLS con una sola política (select, solo superadmin) y sin escritura directa.
  const ci = await q("select c.relrowsecurity as rls, (select count(*)::int from pg_policy p where p.polrelid = c.oid) as politicas, (select count(*)::int from pg_policy p where p.polrelid = c.oid and p.polcmd = 'r') as de_lectura, has_table_privilege('authenticated', c.oid, 'insert,update,delete') as escribe from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'erp_perfiles_ci'")
  ok(ci.length === 1 && ci[0].rls && ci[0].politicas === 1 && ci[0].de_lectura === 1, 'erp_perfiles_ci: RLS activado y una sola política (de lectura)')
  ok(ci.length === 1 && !ci[0].escribe, 'erp_perfiles_ci: authenticated NO escribe directo (solo por erp_guardar_ci)')
  const cl = await q("select c.relrowsecurity as rls, (select count(*)::int from pg_policy p where p.polrelid = c.oid) as politicas, has_table_privilege('authenticated', c.oid, 'insert,update,delete') as escribe from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'erp_perfiles_clave'")
  ok(cl.length === 1 && cl[0].rls && cl[0].politicas === 1 && !cl[0].escribe, 'erp_perfiles_clave: RLS, una sola política (lectura superadmin) y sin escritura directa')
  ok(!(await funcion('erp_guardar_clave_visible(uuid, text)', 'authenticated')) && !(await funcion('erp_guardar_clave_visible(uuid, text)', 'anon')), 'erp_guardar_clave_visible: ni anon ni authenticated (solo la usan crear y cambiar clave)')
  ok(!(await q("select 1 from information_schema.columns where table_schema = 'public' and table_name = 'erp_perfiles' and column_name = 'ci'")).length, 'erp_perfiles NO tiene columna ci (el CI no viaja a los celulares)')

  ok((await q("select count(*)::int as c from proyectos where identificador = 'erp'"))[0].c === 1, 'el proyecto erp está registrado en proyectos')
} finally {
  await cliente.end()
}
console.log(fallas ? `\n${fallas} FALLA(S)` : '\nTodo en orden.')
process.exitCode = fallas ? 1 : 0
