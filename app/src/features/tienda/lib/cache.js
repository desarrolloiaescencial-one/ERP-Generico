// Caché propia de la tienda: nombre y versión propios, nunca toca el service worker ni la IndexedDB del sistema de notas.
// v2: venta por unidad (el precio del catálogo pasó a llamarse precio_usd_cent). Lo guardado con v1 se borra
// (salvo el carrito, que tiene su propia clave y su propia versión: ver carritoStore.js y carrito.js).
const VERSION = 'tienda-v2'

try {
  for (const k of Object.keys(localStorage)) if (k.startsWith('tienda-v1:') && k !== 'tienda-v1:carrito') localStorage.removeItem(k)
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
