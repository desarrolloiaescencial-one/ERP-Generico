// Carrito de la tienda pública: funciones puras. Cantidades enteras de una presentación (unidad, docena, caja…).
// Guarda una "foto" del precio al agregar solo para AVISAR si cambió; el precio que se muestra es siempre el vigente.
import { CANTIDAD_MAXIMA, normalizarCantidad } from '../../../lib/unidades.js'

// v3: cada línea es un producto en una presentación (unidadId null = la unidad suelta). Un carrito v2 (todo por unidad)
// se conserva como líneas por unidad; uno v1 (en docenas) se descarta.
export const VERSION_CARRITO = 3
export const carritoVacio = () => ({ v: VERSION_CARRITO, lineas: [] })

const precioONulo = (p) => (Number.isInteger(p) && p >= 0 ? p : null)
const esId = (x) => typeof x === 'string' && x.length > 0 && x.length <= 64

// La línea por unidad suelta usa el id del producto como clave (así era en v2); otra presentación, "producto|unidad".
export const claveDe = (id, unidadId) => (unidadId ? `${id}|${unidadId}` : id)

// Presentaciones de un producto del catálogo público: la unidad suelta (precio_usd_cent) y las de la vista
// (presentaciones: [{ id, unidad, equivalencia, precio_usd_cent }]). Lo inválido se ignora.
export function opcionesTienda(producto) {
  const base = { id: null, nombre: 'unidad', equivalencia: 1, precio_usd_cent: precioONulo(producto?.precio_usd_cent) }
  const extras = (Array.isArray(producto?.presentaciones) ? producto.presentaciones : [])
    .filter((x) => x && esId(x.id) && typeof x.unidad === 'string' && x.unidad.trim() && Number.isInteger(x.equivalencia) && x.equivalencia >= 2)
    .map((x) => ({ id: x.id, nombre: x.unidad.trim().slice(0, 30), equivalencia: x.equivalencia, precio_usd_cent: precioONulo(x.precio_usd_cent) }))
  return [base, ...extras]
}

// La presentación de una línea en el producto vigente, o null si el producto ya no se vende así.
export const opcionTienda = (producto, unidadId) => opcionesTienda(producto).find((o) => o.id === (unidadId ?? null)) ?? null

// Lo que viene del almacenamiento puede estar roto, viejo o manipulado: se normaliza todo.
export function normalizarCarrito(crudo) {
  if (!crudo || typeof crudo !== 'object' || ![2, VERSION_CARRITO].includes(crudo.v) || !Array.isArray(crudo.lineas)) return carritoVacio()
  const vistas = new Set()
  const lineas = []
  for (const l of crudo.lineas) {
    if (!l || !esId(l.id)) continue
    const unidadId = crudo.v === VERSION_CARRITO && esId(l.unidadId) ? l.unidadId : null
    const clave = claveDe(l.id, unidadId)
    if (vistas.has(clave)) continue
    const c = Number(l.cantidad)
    if (!Number.isFinite(c) || c <= 0) continue
    vistas.add(clave)
    const eq = Number(l.equivalencia)
    lineas.push({
      clave,
      id: l.id,
      unidadId,
      unidad: unidadId && typeof l.unidad === 'string' && l.unidad.trim() ? l.unidad.trim().slice(0, 30) : 'unidad',
      equivalencia: unidadId && Number.isInteger(eq) && eq >= 2 ? eq : 1,
      codigo: String(l.codigo ?? '').slice(0, 40),
      nombre: String(l.nombre ?? '').slice(0, 120),
      precioUsdCent: precioONulo(l.precioUsdCent),
      cantidad: normalizarCantidad(c),
    })
  }
  return { v: VERSION_CARRITO, lineas: lineas.slice(0, 200) }
}

// opcion: una de opcionesTienda(producto); por defecto, la unidad suelta.
export function agregarLinea(carrito, producto, cantidad, opcion = opcionesTienda(producto)[0]) {
  const c = normalizarCantidad(cantidad)
  const clave = claveDe(producto.id, opcion.id)
  const precio = precioONulo(opcion.precio_usd_cent)
  const existe = carrito.lineas.some((l) => l.clave === clave)
  if (!existe) {
    const nueva = { clave, id: producto.id, unidadId: opcion.id, unidad: opcion.nombre, equivalencia: opcion.equivalencia, codigo: producto.codigo, nombre: producto.nombre, precioUsdCent: precio, cantidad: c }
    return { ...carrito, lineas: [...carrito.lineas, nueva] }
  }
  return {
    ...carrito,
    lineas: carrito.lineas.map((l) => (l.clave === clave ? { ...l, cantidad: Math.min(CANTIDAD_MAXIMA, l.cantidad + c), precioUsdCent: precio } : l)),
  }
}

export const quitarLinea = (carrito, clave) => ({ ...carrito, lineas: carrito.lineas.filter((l) => l.clave !== clave) })

export function cambiarCantidad(carrito, clave, cantidad) {
  if (!(Number(cantidad) > 0)) return quitarLinea(carrito, clave)
  return { ...carrito, lineas: carrito.lineas.map((l) => (l.clave === clave ? { ...l, cantidad: normalizarCantidad(cantidad) } : l)) }
}
