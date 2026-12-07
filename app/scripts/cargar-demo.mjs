// Carga DATOS DE DEMOSTRACIÓN en la base real (Supabase), para mostrar el sistema: equipo de prueba, catálogo con
// imágenes ilustrativas, stock con historial, ventas (en las tres monedas, con descuento, anulada, transferencias),
// comisiones pagadas y pendientes, unidades de medida (docena, media docena) con presentaciones, y locales y horarios
// de la tienda.
//
// · Todo tiene ids fijos: correrlo de nuevo no duplica nada.
// · Las ventas, descuentos, anulaciones y productos pasan por las MISMAS funciones que usa la app (con sus controles).
// · No carga datos bancarios ni teléfonos: un número inventado podría ser de una persona real. Se cargan desde la app.
// · --borrar quita todo lo de demostración: ventas, productos (con su stock y fotos), locales y horarios de la tienda;
//   el equipo de prueba queda dado de baja (no puede entrar). Los celulares se enteran solos al sincronizar.
//
// Uso (desde app/):
//   node --env-file=.env.servidor.local scripts/cargar-demo.mjs                     # prueba y revierte (no sube fotos)
//   node --env-file=.env.servidor.local scripts/cargar-demo.mjs --aplicar           # carga
//   node --env-file=.env.servidor.local scripts/cargar-demo.mjs --borrar            # prueba el borrado y revierte
//   node --env-file=.env.servidor.local scripts/cargar-demo.mjs --borrar --aplicar  # borra
//   … --sin-ventas --aplicar      carga todo menos las ventas
//   … --quitar-ventas --aplicar   borra TODAS las ventas (de prueba o no) y sus movimientos de stock (ventas y anulaciones):
//                                 el stock vuelve a lo que había sin vender. Sirve para limpiar después de cada demostración.
// Necesita en .env.servidor.local: DATABASE_URL, PG_CA_FILE, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY y, para crear al equipo
// de prueba, DEMO_EQUIPO_CI=florencia:<ci>,paula:<ci>,… (sus contraseñas: NUNCA en el repo, que es público).
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { createClient } from '@supabase/supabase-js'
import { prepararConfig } from './cargar-config-tienda.mjs'
import { precioUnidad, subtotal } from '../src/features/ventas/calculos.js'
import { calcularDescuento } from '../src/lib/descuentos.js'
import { idDeterministico } from '../src/lib/id.js'

const AQUI = dirname(fileURLToPath(import.meta.url))
const FOTOS = join(AQUI, 'demo-fotos')
const BUCKET = 'erp_productos'
const APLICAR = process.argv.includes('--aplicar')
const BORRAR = process.argv.includes('--borrar')
const QUITAR_VENTAS = process.argv.includes('--quitar-ventas')
const SIN_VENTAS = process.argv.includes('--sin-ventas')

// Ids fijos por nombre (UUID v5-like): lo mismo en cada corrida.
const uuidDe = (nombre) => {
  const h = createHash('sha1').update(`erp-demo-real:${nombre}`).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 0x3) | 0x8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`
}

// Equipo de prueba. Contraseña = CI (como el resto del equipo), leído de DEMO_EQUIPO_CI (fuera del repo).
export const EQUIPO_DEMO = [
  { usuario: 'florencia', nombre: 'Florencia Rojas', rol: 'admin' },
  { usuario: 'paula', nombre: 'Paula Acosta', rol: 'enc_tienda' },
  { usuario: 'lucia', nombre: 'Lucía Vargas', rol: 'enc_ventas' },
  { usuario: 'mario', nombre: 'Mario Suárez', rol: 'enc_deposito' },
  { usuario: 'alex', nombre: 'Alex Molina', rol: 'vendedor' },
  { usuario: 'camila', nombre: 'Camila Morales', rol: 'vendedor' },
]
const CI_DEMO = Object.fromEntries(
  String(process.env.DEMO_EQUIPO_CI ?? '')
    .split(',')
    .map((par) => par.split(':').map((s) => s.trim()))
    .filter(([u, ci]) => u && ci),
)

const CATEGORIAS = ['BLUSAS Y TOPS', 'PANTALONES Y SHORTS', 'FALDAS', 'VESTIDOS Y CONJUNTOS', 'CHALECOS Y BLAZERS']

// codigo, archivo de imagen, nombre, categoría, color, hex, precio por unidad (centavos de USD), stock inicial, nuevo
const PRODUCTOS = [
  ['D-001', 'blazer-clasico', 'Blazer clásico', 'CHALECOS Y BLAZERS', 'Negro', '#2b2b2b', 3500, 30, false, 'Blazer entallado con dos botones y bolsillos con tapa.'],
  ['D-002', 'blusa-basica', 'Blusa básica', 'BLUSAS Y TOPS', 'Blanco', '#f2efe9', 1200, 80, false, 'Blusa de algodón, cuello en V y manga corta.'],
  ['D-003', 'blusa-manga-larga', 'Blusa manga larga', 'BLUSAS Y TOPS', 'Rosa', '#e8a5b4', 1500, 45, true, 'Blusa liviana de manga larga, ideal para media estación.'],
  ['D-004', 'camisa-clasica', 'Camisa clásica', 'BLUSAS Y TOPS', 'Celeste', '#9cc3e0', 1800, 40, false, 'Camisa de botones, corte recto.'],
  ['D-005', 'chaleco-sastre', 'Chaleco sastre', 'CHALECOS Y BLAZERS', 'Gris', '#8a8d91', 2800, 22, true, 'Chaleco largo de sastrería, sin mangas.'],
  ['D-006', 'falda-corta', 'Falda corta', 'FALDAS', 'Rojo', '#c0392b', 1400, 50, false, 'Falda corta en A con cintura alta.'],
  ['D-007', 'falda-midi', 'Falda midi', 'FALDAS', 'Verde oliva', '#6b7041', 1900, 35, false, 'Falda midi evasé.'],
  ['D-008', 'pantalon-palazzo', 'Pantalón palazzo', 'PANTALONES Y SHORTS', 'Beige', '#d8c3a5', 2400, 40, true, 'Pantalón de pierna ancha y tiro alto.'],
  ['D-009', 'pantalon-recto', 'Pantalón recto', 'PANTALONES Y SHORTS', 'Azul marino', '#1f2a44', 2200, 60, false, 'Pantalón de vestir de corte recto.'],
  ['D-010', 'short-clasico', 'Short clásico', 'PANTALONES Y SHORTS', 'Denim', '#4a6a8a', 1300, 70, false, 'Short de jean con botón y cierre.'],
  ['D-011', 'top-basico', 'Top básico', 'BLUSAS Y TOPS', 'Lila', '#b39ddb', 900, 100, false, 'Top sin mangas de tela de algodón.'],
  ['D-012', 'vestido-largo', 'Vestido largo', 'VESTIDOS Y CONJUNTOS', 'Terracota', '#c4704f', 3200, 6, true, 'Vestido largo con falda amplia.'],
].map(([codigo, archivo, nombre, categoria, color, hex, precio, stock, nuevo, descripcion]) => ({
  id: uuidDe(`producto:${codigo}`),
  colorId: uuidDe(`color:${codigo}`),
  fotoId: uuidDe(`foto:${codigo}`),
  codigo, archivo, nombre, categoria, color, hex, precio, stock, nuevo, descripcion,
}))
const porCodigo = new Map(PRODUCTOS.map((p) => [p.codigo, p]))

// Unidades de medida, con el MISMO id que les daría la app al crearlas (así un celular sin señal no crea otra "docena").
const UNIDADES = [
  { nombre: 'docena', equivalencia: 12 },
  { nombre: 'media docena', equivalencia: 6 },
].map((u) => ({ ...u, id: idDeterministico(`unidad:${u.nombre}`) }))
const unidadPorNombre = new Map(UNIDADES.map((u) => [u.nombre, u]))

// Presentaciones por producto: [unidad, precio propio en centavos de USD o null = calculado (equivalencia × unidad)].
const PRESENTACIONES = {
  'D-002': [['docena', 12000]],
  'D-010': [['docena', null]],
  'D-011': [['media docena', null], ['docena', 9000]],
}
const presentacionesDe = (p) => (PRESENTACIONES[p.codigo] ?? []).map(([nombre, precio], orden) => ({
  id: uuidDe(`presentacion:${p.codigo}:${nombre}`), unidad_medida_id: unidadPorNombre.get(nombre).id, precio_usd_cent: precio, orden,
}))
// Precio de lista de una presentación (como lo calcula la app).
const precioPresentacion = (p, nombre) => {
  if (nombre === 'unidad') return p.precio
  const fila = (PRESENTACIONES[p.codigo] ?? []).find(([n]) => n === nombre)
  if (!fila) throw new Error(`${p.codigo} no se vende por ${nombre}`)
  return fila[1] ?? unidadPorNombre.get(nombre).equivalencia * p.precio
}

const TC = { bs: 6.96, ars: 1450 }

// Ventas: quién, hace cuántos días, moneda, pago, entrega, cliente e ítems [código, cantidad, unidad de medida (por defecto unidad)].
// extra: descuento al vender (solo encargadas/administración), descuento después, anulación, comisión pagada, comprobante.
const VENTAS = [
  { quien: 'alex', dias: 18, moneda: 'usd', pago: 'efectivo', entrega: 'tienda', cliente: 'María López', items: [['D-002', 6], ['D-011', 10]], comisionPagada: true },
  { quien: 'alex', dias: 16, moneda: 'bs', pago: 'transferencia', entrega: 'envio', cliente: 'Rosa Gutiérrez', direccion: 'Barrio Equipetrol, calle 4 nº 120', items: [['D-008', 4]], comprobante: true, comisionPagada: true },
  { quien: 'camila', dias: 14, moneda: 'ars', pago: 'transferencia', entrega: 'domicilio', cliente: 'Carla Fernández', direccion: 'Av. San Martín 845', items: [['D-004', 3], ['D-006', 5]] },
  { quien: 'camila', dias: 11, moneda: 'usd', pago: 'efectivo', entrega: 'personal', cliente: 'Lucía Paz', items: [['D-001', 2], ['D-005', 3]], descuentoDespues: { por: 'paula', modo: 'porcentaje', valor: 10 } },
  { quien: 'paula', dias: 9, moneda: 'usd', pago: 'efectivo', entrega: 'tienda', cliente: 'Ana Torres', items: [['D-012', 6]] },
  { quien: 'lucia', dias: 7, moneda: 'bs', pago: 'efectivo', entrega: 'tienda', cliente: 'Gabriela Ríos', items: [['D-010', 8]], descuento: { modo: 'monto', valor: 2384 } },
  { quien: 'alex', dias: 6, moneda: 'usd', pago: 'efectivo', entrega: 'personal', cliente: 'Sofía Méndez', items: [['D-007', 4]], anular: { por: 'florencia', motivo: 'La clienta desistió de la compra' } },
  { quien: 'alex', dias: 4, moneda: 'usd', pago: 'transferencia', entrega: 'envio', cliente: 'Valeria Castro', direccion: 'Calle Sucre 233', items: [['D-003', 5], ['D-009', 3]] },
  { quien: 'camila', dias: 2, moneda: 'ars', pago: 'efectivo', entrega: 'tienda', cliente: 'Natalia Gómez', items: [['D-002', 4], ['D-011', 6]] },
  { quien: 'alex', dias: 1, moneda: 'bs', pago: 'efectivo', entrega: 'personal', cliente: 'Daniela Suárez', items: [['D-006', 3], ['D-010', 2]] },
  { quien: 'camila', dias: 0, moneda: 'usd', pago: 'efectivo', entrega: 'tienda', cliente: 'Paola Rivera', items: [['D-011', 1, 'docena'], ['D-003', 2]] },
].map((v, i) => ({ ...v, id: uuidDe(`venta:${i + 1}`) }))

// Movimientos de stock además de las ventas (para que el historial tenga de todo).
const OTROS_MOVIMIENTOS = [
  { clave: 'salida:D-006', codigo: 'D-006', tipo: 'salida', delta: -2, motivo: 'Prendas falladas', dias: 5 },
  { clave: 'ajuste:D-010', codigo: 'D-010', tipo: 'ajuste', delta: 3, motivo: 'Conteo de inventario', dias: 3 },
  { clave: 'entrada2:D-002', codigo: 'D-002', tipo: 'entrada', delta: 24, motivo: 'Reposición', dias: 8 },
]

// Tienda: locales y horarios de ejemplo (sin datos bancarios ni teléfonos).
const TIENDA_DEMO = {
  locales: [
    { nombre: 'Local Centro', direccion: 'Calle Principal 100, esquina Comercio', horario: 'Lunes a sábado: 9:00 a 13:00 y 15:00 a 19:00', lat: -17.7838, lng: -63.1812 },
    { nombre: 'Local Norte', direccion: 'Avenida Norte 250', horario: 'Lunes a sábado: 9:00 a 18:00', lat: -17.7712, lng: -63.1845 },
  ],
  horarios: ['Lunes a sábado: 9:00 a 19:00', 'Domingos y feriados: cerrado'],
}

// Fecha de hace `dias` días a una hora fija; "hoy" (0 días) es siempre un rato antes de ahora (nunca en el futuro).
const hace = (dias, hora = 11) => {
  const d = new Date()
  if (dias <= 0) return new Date(d.getTime() - (90 - hora) * 60000).toISOString()
  d.setDate(d.getDate() - dias)
  d.setHours(hora + (dias % 5), (dias * 7) % 60, 0, 0)
  return d.toISOString()
}

function conectar() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('Falta DATABASE_URL (usá --env-file=.env.servidor.local).')
  const ca = process.env.PG_CA_FILE && existsSync(process.env.PG_CA_FILE) ? readFileSync(process.env.PG_CA_FILE, 'utf8') : undefined
  return new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: true, ca }, query_timeout: 120000 })
}

function storage() {
  const { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: clave } = process.env
  if (!url || !clave) throw new Error('Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY.')
  return { url, sb: createClient(url, clave, { auth: { persistSession: false, autoRefreshToken: false } }) }
}

const rutaFoto = (p) => `${p.codigo}/${p.fotoId}.jpg`

async function cargar(c, supabaseUrl) {
  const q = (s, p) => c.query(s, p)
  const como = (id) => q(`select set_config('request.jwt.claim.sub', $1, true)`, [id])
  const rpc = async (quien, fn, p) => {
    await como(quien)
    return (await q(`select ${fn}($1::jsonb) as r`, [JSON.stringify(p)])).rows[0].r
  }

  // 1) Equipo (si ya existe alguien con ese usuario, se deja como está).
  const creados = []
  for (const u of EQUIPO_DEMO) {
    const ya = await q('select id from erp_perfiles where usuario = $1', [u.usuario])
    if (ya.rowCount) continue
    const ci = CI_DEMO[u.usuario]
    if (!/^[0-9]{6,12}$/.test(ci ?? '')) throw new Error(`Falta el CI de «${u.usuario}» en DEMO_EQUIPO_CI (usuario:ci separados por comas, en .env.servidor.local).`)
    const { rows } = await q('select erp_crear_usuario_interno($1, $2, $3::erp_rol_usuario, $4, null) as id', [u.usuario, u.nombre, u.rol, ci])
    await q(`insert into erp_perfiles_ci (perfil_id, ci) values ($1, $2) on conflict (perfil_id) do update set ci = excluded.ci`, [rows[0].id, ci])
    creados.push(u.usuario)
  }
  const { rows: perfiles } = await q('select id, usuario, nombre, iniciales, activo from erp_perfiles where usuario = any($1)', [EQUIPO_DEMO.map((u) => u.usuario)])
  const P = Object.fromEntries(perfiles.map((p) => [p.usuario, p]))
  const inactivos = perfiles.filter((p) => !p.activo).map((p) => p.usuario)
  if (inactivos.length) await q('update erp_perfiles set activo = true where usuario = any($1)', [inactivos])

  // 2) Ajustes: tipo de cambio real (no de ejemplo), precios visibles en la tienda.
  const ajuste = (clave, valor) => q(`insert into erp_config (clave, valor) values ($1, $2::jsonb) on conflict (clave) do update set valor = excluded.valor`, [clave, JSON.stringify(valor)])
  await ajuste('tipo_cambio', { ...TC, ejemplo: false, actualizado_en: new Date().toISOString() })
  await ajuste('mostrar_precios_publico', true)

  // 3) Unidades de medida y catálogo (por las funciones de la app, como administración).
  for (const u of UNIDADES) await rpc(P.florencia.id, 'erp_guardar_unidad', { id: u.id, nombre: u.nombre, equivalencia: u.equivalencia, eliminado: false })
  for (const p of PRODUCTOS) {
    await rpc(P.florencia.id, 'erp_guardar_producto', {
      id: p.id, codigo: p.codigo, nombre: p.nombre, descripcion: p.descripcion, precio_usd_cent: p.precio, nuevo: p.nuevo, activo: true,
      categoria: { id: uuidDe(`categoria:${p.categoria}`), nombre: p.categoria, orden: CATEGORIAS.indexOf(p.categoria) },
      colores: [{ id: p.colorId, nombre: p.color, hex: p.hex, orden: 0 }],
      fotos: [{ id: p.fotoId, orden: 0, ruta: `${supabaseUrl}/storage/v1/object/public/${BUCKET}/${rutaFoto(p)}` }],
      presentaciones: presentacionesDe(p),
    })
  }

  // 4) Stock: ingreso inicial (depósito) y otros movimientos.
  const mov = (clave, p, tipo, delta, motivo, creado_en) =>
    q(`insert into erp_movimientos_stock (id, producto_id, color_id, tipo, delta, motivo, usuario_id, creado_en)
       values ($1, $2, $3, $4::erp_tipo_movimiento, $5, $6, $7, $8) on conflict (id) do nothing`, [uuidDe(`mov:${clave}`), p.id, p.colorId, tipo, delta, motivo, P.mario.id, creado_en])
  for (const p of PRODUCTOS) await mov(`inicial:${p.codigo}`, p, 'entrada', p.stock, 'Ingreso de mercadería', hace(25, 9))
  for (const m of OTROS_MOVIMIENTOS) await mov(m.clave, porCodigo.get(m.codigo), m.tipo, m.delta, m.motivo, hace(m.dias, 16))

  // 5) Ventas, como las arma la app (número por persona, precio convertido, movimientos que restan stock).
  const numeros = {}
  const ventasACargar = SIN_VENTAS ? [] : VENTAS
  for (const v of [...ventasACargar].sort((a, b) => b.dias - a.dias)) {
    const vendedor = P[v.quien]
    numeros[v.quien] = (numeros[v.quien] ?? 0) + 1
    const numero = `NV-${vendedor.iniciales}-${String(numeros[v.quien]).padStart(4, '0')}`
    const creada_en = hace(v.dias)
    const tc = v.moneda === 'usd' ? 1 : TC[v.moneda]
    const items = v.items.map(([codigo, cantidad, nombreUnidad = 'unidad'], i) => {
      const p = porCodigo.get(codigo)
      const u = unidadPorNombre.get(nombreUnidad) ?? { id: '00000000-0000-4000-8000-000000000001', nombre: 'unidad', equivalencia: 1 }
      const precio = precioUnidad({ precioUsdCent: precioPresentacion(p, nombreUnidad), moneda: v.moneda, tc: TC })
      const unidades = cantidad * u.equivalencia
      return {
        id: uuidDe(`item:${v.id}:${i}`), producto_id: p.id, color_id: p.colorId, codigo: p.codigo, nombre: p.nombre, color_nombre: p.color,
        cantidad, unidad_medida_id: u.id, unidad_nombre: u.nombre, equivalencia: u.equivalencia, unidades, precio_cent: precio, subtotal_cent: subtotal(cantidad, precio),
      }
    })
    const suma = items.reduce((t, i) => t + i.subtotal_cent, 0)
    const descuento_cent = calcularDescuento(suma, v.descuento ?? null)
    await rpc(vendedor.id, 'erp_registrar_venta', {
      id: v.id, numero, vendedor_id: vendedor.id, vendedor_nombre: vendedor.nombre, moneda: v.moneda, tipo_cambio: tc, metodo_pago: v.pago,
      cliente_nombre: v.cliente, cliente_telefono: '', cliente_email: '', cliente_direccion: v.direccion ?? '', metodo_entrega: v.entrega, retira_nombre: '',
      total_cent: suma - descuento_cent, creada_en,
      descuento_modo: descuento_cent > 0 ? v.descuento.modo : null,
      descuento_porcentaje: descuento_cent > 0 && v.descuento.modo === 'porcentaje' ? v.descuento.valor : null,
      descuento_cent,
      items,
      movimientos: items.map((i) => ({ id: uuidDe(`movventa:${i.id}`), producto_id: i.producto_id, color_id: i.color_id, delta: -i.unidades, motivo: numero, creado_en: creada_en })),
    })
    if (v.descuentoDespues) {
      const d = v.descuentoDespues
      await rpc(P[d.por].id, 'erp_descontar_venta', { id: v.id, descuento_modo: d.modo, descuento_porcentaje: d.modo === 'porcentaje' ? d.valor : null, descuento_cent: calcularDescuento(suma, d), descuento_en: hace(v.dias - 1, 10) })
    }
    if (v.comprobante) await rpc(vendedor.id, 'erp_completar_transferencia', { id: v.id, completado: true })
    if (v.anular) {
      await rpc(P[v.anular.por].id, 'erp_anular_venta', {
        id: v.id, motivo: v.anular.motivo, anulada_en: hace(v.dias, 15),
        movimientos: items.map((i) => ({ id: uuidDe(`movanul:${i.id}`), producto_id: i.producto_id, color_id: i.color_id, delta: i.unidades, motivo: `Anulación ${numero}`, creado_en: hace(v.dias, 15) })),
      })
    }
  }
  const pagadas = ventasACargar.filter((v) => v.comisionPagada).map((v) => v.id)
  if (pagadas.length) await rpc(P.florencia.id, 'erp_actualizar_comision_venta', { ids: pagadas, comision_pagada: true })

  // 6) Tienda: locales y horarios (mismas validaciones que el Gestor web).
  const { filas, errores } = prepararConfig(TIENDA_DEMO)
  if (errores.length) throw new Error(`Configuración de la tienda: ${errores.join('; ')}`)
  for (const f of filas) await q(`insert into tienda_config (clave, valor, publico) values ($1, $2::jsonb, true) on conflict (clave) do update set valor = excluded.valor, publico = true`, [f.clave, JSON.stringify(f.valor)])

  await q(`select set_config('request.jwt.claim.sub', '', true)`)
  return { creados, reactivados: inactivos }
}

async function resumen(c) {
  const ids = PRODUCTOS.map((p) => p.id)
  const { rows } = await c.query(
    `select p.codigo, p.nombre, coalesce(sum(m.delta), 0)::int as stock from erp_productos p left join erp_movimientos_stock m on m.producto_id = p.id
      where p.id = any($1) group by p.codigo, p.nombre order by p.codigo`, [ids])
  const ventas = (await c.query(`select v.numero, v.moneda, v.total_cent, v.estado, v.descuento_cent, v.comision_pagada, v.comprobante_completado, v.metodo_pago
      from erp_ventas v where id = any($1) order by v.creada_en`, [VENTAS.map((v) => v.id)])).rows
  return { stock: rows, ventas }
}

async function borrar(c) {
  const q = (s, p) => c.query(s, p)
  const { rows } = await q(`select id from erp_perfiles where rol = 'superadmin' and activo order by usuario limit 1`)
  if (!rows.length) throw new Error('No hay superadmin activo para registrar el borrado.')
  await q(`select set_config('request.jwt.claim.sub', $1, true)`, [rows[0].id])
  const ventas = VENTAS.map((v) => v.id)
  await q('update erp_movimientos_stock set venta_id = null where venta_id = any($1)', [ventas])
  const { rowCount: nVentas } = await q('delete from erp_ventas where id = any($1)', [ventas])
  // Los celulares, al ver esta limpieza, descartan sus ventas sincronizadas y vuelven a bajar las que quedan.
  if (nVentas) await q(`insert into erp_limpiezas (tipo, antes_de, cantidad, por) values ('ventas', now(), $1, $2)`, [nVentas, rows[0].id])
  const r = (await q(`select erp_eliminar_productos($1::jsonb) as r`, [JSON.stringify({ ids: PRODUCTOS.map((p) => p.id) })])).rows[0].r
  await q(`delete from erp_categorias c where c.id = any($1) and not exists (select 1 from erp_productos p where p.categoria_id = c.id)`, [CATEGORIAS.map((n) => uuidDe(`categoria:${n}`))])
  // Unidades de demostración: se dan de baja si ningún producto (real) las usa.
  await q(`update erp_unidades_medida u set eliminado = true where u.id = any($1) and not u.eliminado and not exists (select 1 from erp_producto_presentaciones pp where pp.unidad_medida_id = u.id)`, [UNIDADES.map((u) => u.id)])
  await q(`delete from tienda_config where clave = any($1)`, [Object.keys(TIENDA_DEMO)])
  const { rowCount: nEquipo } = await q(`update erp_perfiles set activo = false where usuario = any($1) and activo`, [EQUIPO_DEMO.map((u) => u.usuario)])
  await q(`select set_config('request.jwt.claim.sub', '', true)`)
  return { ventas: nVentas, productos: r.cantidad, equipoDadoDeBaja: nEquipo }
}

// Todas las ventas y los movimientos de stock que generaron (venta y anulación). Los demás movimientos (ingresos, salidas,
// ajustes) quedan. Se registran las limpiezas para que cada celular descarte su copia y vuelva a bajar lo que queda.
async function quitarVentas(c) {
  const q = (s, p) => c.query(s, p)
  const { rows } = await q(`select id from erp_perfiles where rol = 'superadmin' and activo order by usuario limit 1`)
  if (!rows.length) throw new Error('No hay superadmin activo para registrar la limpieza.')
  const comprobantes = (await q('select comprobante_ruta as r from erp_ventas where comprobante_ruta is not null')).rows.map((x) => x.r)
  const { rowCount: movimientos } = await q(`delete from erp_movimientos_stock where tipo in ('venta', 'anulacion')`)
  const { rowCount: ventas } = await q('delete from erp_ventas') // ítems en cascada
  if (ventas) await q(`insert into erp_limpiezas (tipo, antes_de, cantidad, por) values ('ventas', now(), $1, $2)`, [ventas, rows[0].id])
  if (movimientos) await q(`insert into erp_limpiezas (tipo, antes_de, cantidad, por) values ('movimientos', now(), $1, $2)`, [movimientos, rows[0].id])
  return { ventas, movimientos, comprobantes }
}

async function principal() {
  const c = conectar()
  await c.connect()
  const { url, sb } = storage()
  let comprobantes = []
  try {
    await c.query('begin')
    if (QUITAR_VENTAS) {
      const r = await quitarVentas(c)
      comprobantes = r.comprobantes
      console.log(`Ventas borradas: ${r.ventas} · movimientos de venta y anulación borrados: ${r.movimientos} · comprobantes: ${r.comprobantes.length}`)
      console.log('Stock que queda:', (await resumen(c)).stock.map((p) => `${p.codigo} ${p.stock}`).join(' · '))
    } else if (BORRAR) {
      const r = await borrar(c)
      console.log(`Ventas borradas: ${r.ventas} · productos eliminados: ${r.productos} · equipo de prueba dado de baja: ${r.equipoDadoDeBaja}`)
    } else {
      const r = await cargar(c, url)
      const s = await resumen(c)
      console.log(`Equipo creado: ${r.creados.join(', ') || '(ya existía)'}${r.reactivados.length ? ` · reactivado: ${r.reactivados.join(', ')}` : ''}`)
      console.log('Stock final:', s.stock.map((p) => `${p.codigo} ${p.stock}`).join(' · '))
      for (const v of s.ventas) console.log(`  ${v.numero} ${v.moneda.toUpperCase()} ${(v.total_cent / 100).toFixed(2)} ${v.estado}${Number(v.descuento_cent) ? ' · con descuento' : ''}${v.comision_pagada ? ' · comisión pagada' : ''}${v.metodo_pago === 'transferencia' ? (v.comprobante_completado ? ' · transferencia completada' : ' · transferencia pendiente') : ''}`)
    }
    await c.query(APLICAR ? 'commit' : 'rollback')
  } catch (e) {
    await c.query('rollback').catch(() => {})
    throw e
  } finally {
    await c.end()
  }
  if (!APLICAR) return console.log('Era una prueba: no quedó nada. Para hacerlo de verdad: --aplicar')
  if (QUITAR_VENTAS) {
    if (comprobantes.length) {
      const { error } = await sb.storage.from('erp_comprobantes').remove(comprobantes)
      if (error) throw new Error(`No se pudieron quitar los comprobantes: ${error.message}`)
    }
    return console.log('Listo: ventas borradas.')
  }

  // Imágenes (después de confirmar la base): se suben o se quitan del bucket público.
  if (BORRAR) {
    const { error } = await sb.storage.from(BUCKET).remove(PRODUCTOS.map(rutaFoto))
    if (error) throw new Error(`No se pudieron quitar las imágenes: ${error.message}`)
  } else {
    for (const p of PRODUCTOS) {
      const { error } = await sb.storage.from(BUCKET).upload(rutaFoto(p), readFileSync(join(FOTOS, `${p.archivo}.jpg`)), { upsert: true, contentType: 'image/jpeg' })
      if (error) throw new Error(`No se pudo subir la imagen de ${p.codigo}: ${error.message}`)
    }
  }
  console.log(BORRAR ? 'Listo: datos de demostración borrados.' : 'Listo: datos de demostración cargados.')
}

principal().catch((e) => {
  console.error('Error:', String(e.message ?? e).replace(/postgres(ql)?:\/\/\S+/gi, '[conexión]'))
  process.exit(1)
})
