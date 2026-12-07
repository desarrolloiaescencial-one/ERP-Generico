// Caché propia de la tienda: nombre y versión propios, nunca toca el service worker ni la IndexedDB del sistema de notas.
// v2: venta por unidad (el precio del catálogo pasó a llamarse precio_usd_cent). v3: el catálogo trae las
// presentaciones (docena, caja…). Lo guardado con versiones anteriores se borra (salvo el carrito, que tiene su propia
// clave y su propia versión: ver carritoStore.js y carrito.js).
const VERSION = 'tienda-v3'

try {
  for (const k of Object.keys(localStorage)) if ((k.startsWith('tienda-v1:') || k.startsWith('tienda-v2:')) && k !== 'tienda-v1:carrito') localStorage.removeItem(k)
} catch {
  /* sin almacenamiento: no hay nada que limpiar */
}

export function guardarCache(clave, datos, origen = '') {
  try {
    localStorage.setItem(`${VERSION}:${origen}:${clave}`, JSON.stringify({ t: Date.now(), datos }))
  } catch {
    /* sin almacenamiento: la tienda funciona igual, solo sin caché */
  }
}

export function leerCache(clave, origen = '') {
  try {
    const crudo = localStorage.getItem(`${VERSION}:${origen}:${clave}`)
    if (!crudo) return null
    const { t, datos } = JSON.parse(crudo)
    return typeof t === 'number' ? { t, datos } : null
  } catch {
    return null
  }
}
