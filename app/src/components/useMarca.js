import { useConfig } from '../data/hooks.js'
import { urlDeImagen } from '../lib/blobUrl.js'
import { MARCA } from '../lib/marca.js'

// Logo de fábrica (app/public/brand): ícono neutro. Se usa mientras nadie suba otro logo en Ajustes.
export const IMAGOTIPO = '/brand/isotipo.svg'
export const ISOTIPO = '/brand/isotipo.svg'

// Logo y nombre del negocio cargados en Ajustes (logo = URL de imagen o null; sin logo propio se usan los de fábrica).
export function useMarca() {
  const { datos } = useConfig()
  const nombre = datos?.negocio?.nombre?.trim() || MARCA.nombre
  return { nombre, logo: urlDeImagen(datos?.logo), imagotipo: IMAGOTIPO, isotipo: ISOTIPO }
}
