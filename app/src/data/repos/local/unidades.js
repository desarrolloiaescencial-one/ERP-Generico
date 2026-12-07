// Repositorio de unidades de medida (docena, caja…).
//   listar() · obtener(id) · enUso(id) · crear({ nombre, equivalencia }) · actualizar(id, datos) · eliminar(id)
// La unidad base ("unidad", equivalencia 1) siempre existe: no se edita ni se borra. Una unidad que usa algún producto no se borra.
import { z } from 'zod'
import { db } from '../../db.js'
import { idDeterministico, nuevoId } from '../../../lib/id.js'
import { esBase, UNIDAD_BASE, UNIDAD_BASE_ID } from '../../../lib/unidades.js'
import { encolar } from '../../sync/cola.js'

export const esquemaUnidad = z.object({
  nombre: z.string().trim().toLowerCase().min(1, 'El nombre es obligatorio.').max(30, 'El nombre es demasiado largo.'),
  equivalencia: z
    .number({ message: 'Indicá cuántas unidades trae.' })
    .int('Trae un número entero de unidades.')
    .min(2, 'Tiene que traer 2 unidades o más.')
    .max(100000, 'Es demasiado grande.'),
})

const mismoNombre = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase()

async function validarNombre(nombre, idPropio) {
  if (mismoNombre(nombre, UNIDAD_BASE.nombre)) throw new Error('“unidad” ya existe: es la unidad base.')
  const otra = (await db.unidades_medida.toArray()).find((u) => mismoNombre(u.nombre, nombre) && u.id !== idPropio)
  if (otra) throw new Error(`Ya existe la unidad de medida “${otra.nombre}”.`)
}

async function guardar(fila) {
  await db.transaction('rw', db.unidades_medida, db.cola_sync, async () => {
    await db.unidades_medida.put(fila)
    await encolar({ operacion: 'guardar', entidad: 'unidad', entidad_id: fila.id, payload: { ...fila, eliminado: false } })
  })
  return fila
}

export const unidades = {
  // La unidad base primero; las demás de la más chica a la más grande.
  async listar() {
    const lista = (await db.unidades_medida.toArray()).filter((u) => !esBase(u))
    return [UNIDAD_BASE, ...lista.sort((a, b) => a.equivalencia - b.equivalencia || a.nombre.localeCompare(b.nombre, 'es'))]
  },
  obtener: async (id) => (id === UNIDAD_BASE_ID ? UNIDAD_BASE : db.unidades_medida.get(id)),
  // Cuántos productos la usan como presentación.
  async enUso(id) {
    const ids = new Set((await db.producto_presentaciones.where('unidad_medida_id').equals(id).toArray()).map((p) => p.producto_id))
    return ids.size
  },

  async crear(datos) {
    const d = esquemaUnidad.parse(datos)
    await validarNombre(d.nombre)
    // Mismo nombre → mismo id en todos los dispositivos (dos celulares sin señal que crean "docena" no chocan).
    // Si ese id ya lo usa otra unidad (se renombró), se usa uno nuevo para no pisarla.
    const fijo = idDeterministico(`unidad:${d.nombre}`)
    const ocupado = await db.unidades_medida.get(fijo)
    return guardar({ id: ocupado ? nuevoId() : fijo, ...d })
  },

  async actualizar(id, datos) {
    if (id === UNIDAD_BASE_ID) throw new Error('La unidad base no se puede modificar.')
    const d = esquemaUnidad.parse(datos)
    await validarNombre(d.nombre, id)
    return guardar({ id, ...d })
  },

  async eliminar(id) {
    if (id === UNIDAD_BASE_ID) throw new Error('La unidad base no se puede eliminar.')
    const usos = await unidades.enUso(id)
    if (usos) throw new Error(`La usan ${usos} ${usos === 1 ? 'producto' : 'productos'}: quitala de sus presentaciones antes de eliminarla.`)
    const u = await db.unidades_medida.get(id)
    if (!u) return
    await db.transaction('rw', db.unidades_medida, db.cola_sync, async () => {
      await db.unidades_medida.delete(id)
      await encolar({ operacion: 'guardar', entidad: 'unidad', entidad_id: id, payload: { ...u, eliminado: true } })
    })
  },
}
