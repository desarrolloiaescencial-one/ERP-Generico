// Unidades de medida. El stock y las ventas se cuentan SIEMPRE en la unidad base ("unidad", enteros).
// Cada unidad de medida equivale a N unidades (docena = 12, caja = 24). Un producto se vende siempre por unidad (su
// precio_usd_cent) y, además, en sus presentaciones: unidades de medida con precio calculado (equivalencia × precio por
// unidad) o propio. Las cantidades son enteras: 2 docenas, nunca 1,5.
export const UNIDAD_BASE_ID = '00000000-0000-4000-8000-000000000001'
export const UNIDAD_BASE = Object.freeze({ id: UNIDAD_BASE_ID, nombre: 'unidad', equivalencia: 1 })
export const esBase = (unidad) => unidad?.id === UNIDAD_BASE_ID

export const CANTIDAD_MAXIMA = 999
export const normalizarCantidad = (n) => Math.min(CANTIDAD_MAXIMA, Math.max(1, Math.round(Number(n) || 0)))
export const esCantidadValida = (n) => Number.isInteger(n) && n > 0

const formato = new Intl.NumberFormat('es-BO', { maximumFractionDigits: 0 })
export const textoCantidad = (n) => formato.format(n)

// Unidades como texto: "12 u." (corto) / "1 unidad" / "12 unidades".
export const textoUnidades = (n, { corto = true } = {}) => {
  if (corto) return `${textoCantidad(n)} u.`
  return `${textoCantidad(n)} ${Math.abs(n) === 1 ? 'unidad' : 'unidades'}`
}

// "docena" → "docenas", "unidad" → "unidades", "par" → "pares", "caja x 6" → "cajas x 6", "pack" → "packs".
export function plural(nombre) {
  const [primera = '', ...resto] = String(nombre).split(' ')
  let p
  if (/[aeiouáéíóú]$/i.test(primera)) p = `${primera}s`
  else if (/z$/i.test(primera)) p = `${primera.slice(0, -1)}ces`
  else if (/[sx]$/i.test(primera)) p = primera
  else if (/[lrndj]$/i.test(primera)) p = `${primera}es`
  else p = `${primera}s`
  return [p, ...resto].join(' ')
}
export const nombreUnidad = (unidad, n) => (Math.abs(n) === 1 ? unidad.nombre : plural(unidad.nombre))
export const textoConUnidad = (n, unidad) => `${textoCantidad(n)} ${nombreUnidad(unidad, n)}`

// Presentación guardada en un ítem de venta (copia de cuando se vendió). Ítems viejos: por unidad.
export const unidadDeItem = (item) => ({ id: item.unidad_medida_id ?? UNIDAD_BASE_ID, nombre: item.unidad_nombre || 'unidad', equivalencia: Number(item.equivalencia) || 1 })

// Cantidad en una presentación → unidades base.
export const aUnidades = (cantidad, equivalencia = 1) => Math.round(cantidad * equivalencia)

// Stock (en unidades base) desglosado en las unidades del producto, de la más grande a la más chica:
// "3 cajas + 1 docena + 5 unidades", "-2 unidades". unidades: las unidades de medida del producto (con o sin la base).
export function textoStock(stock, unidades = [UNIDAD_BASE]) {
  const signo = stock < 0 ? '-' : ''
  let resto = Math.abs(stock)
  const grandes = unidades.filter((u) => u.equivalencia > 1).sort((a, b) => b.equivalencia - a.equivalencia)
  const partes = []
  for (const u of grandes) {
    const c = Math.floor(resto / u.equivalencia)
    if (c) partes.push(textoConUnidad(c, u))
    resto -= c * u.equivalencia
  }
  if (resto || partes.length === 0) partes.push(textoConUnidad(resto, UNIDAD_BASE))
  return signo + partes.join(' + ')
}

// Lo que escribe la persona ("5", "12") → unidades enteras, o error. permitirCero: para un conteo real (ajuste).
export function leerUnidades(texto, { permitirCero = false } = {}) {
  const r = leerCantidad(texto, UNIDAD_BASE, { permitirCero })
  return r.error ? r : { unidades: r.cantidad }
}

// Lo que escribe la persona → cantidad entera de esa unidad de medida, o error.
export function leerCantidad(texto, unidad = UNIDAD_BASE, { permitirCero = false } = {}) {
  const t = String(texto ?? '').trim().replace(',', '.')
  const n = Number(t)
  const nombres = plural(unidad.nombre)
  if (t === '' || !Number.isFinite(n) || n < 0) return { error: `Ingresá la cantidad en ${nombres} (ej. 1, 5, 12).` }
  if (!Number.isInteger(n)) return { error: esBase(unidad) ? 'Solo unidades enteras (ej. 1, 5, 12).' : `Solo cantidades enteras de ${nombres} (ej. 1, 2, 3).` }
  if (n === 0 && !permitirCero) return { error: 'La cantidad debe ser mayor a 0.' }
  return { cantidad: n }
}

export const subtotal = (cantidad, precioCent) => Math.round(cantidad * precioCent)

// ── Presentaciones de un producto ──
// producto.presentaciones: [{ id, unidad_medida_id, precio_usd_cent (null = calculado), orden, unidad: { id, nombre, equivalencia } }]

// Precio en centavos de USD de una presentación: el propio, o equivalencia × precio por unidad.
export const precioPresentacionUsd = (producto, presentacion) => presentacion.precio_usd_cent ?? presentacion.unidad.equivalencia * producto.precio_usd_cent

// En qué se vende el producto: la unidad suelta primero y después sus presentaciones (de la más chica a la más grande).
// Cada opción: { unidad, precio_usd_cent, calculado }.
export function opcionesDeVenta(producto) {
  const extras = (producto?.presentaciones ?? [])
    .filter((p) => p.unidad && !esBase(p.unidad))
    .map((p) => ({ unidad: p.unidad, precio_usd_cent: precioPresentacionUsd(producto, p), calculado: p.precio_usd_cent == null }))
  return [{ unidad: UNIDAD_BASE, precio_usd_cent: producto?.precio_usd_cent ?? 0, calculado: false }, ...extras]
}

// Unidades de medida del producto (para desglosar su stock y elegir en qué se carga o se vende).
export const unidadesDelProducto = (producto) => opcionesDeVenta(producto).map((o) => o.unidad)

// La opción de venta en esa unidad (o la unidad suelta si el producto ya no se vende así).
export const opcionDe = (producto, unidadId) => {
  const opciones = opcionesDeVenta(producto)
  return opciones.find((o) => o.unidad.id === unidadId) ?? opciones[0]
}

// Ahorro de una presentación frente a comprar sus unidades sueltas (0 si no hay). En %, entero.
export function ahorroPorcentaje(producto, opcion) {
  const sueltas = opcion.unidad.equivalencia * (producto?.precio_usd_cent ?? 0)
  if (!sueltas || opcion.precio_usd_cent >= sueltas) return 0
  return Math.round(((sueltas - opcion.precio_usd_cent) / sueltas) * 100)
}
