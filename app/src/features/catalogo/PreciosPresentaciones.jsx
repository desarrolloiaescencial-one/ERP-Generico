import { useConfig } from '../../data/hooks.js'
import { cn } from '../../lib/cn.js'
import { convertirDesdeUsd, formatear } from '../../lib/moneda.js'
import { opcionesDeVenta } from '../../lib/unidades.js'

// Precio de cada presentación además de la unidad (docena, caja…): "Docena · 12 u. — US$ 12,00".
// equivalentes: también en Bs y ARS. compacto: una sola línea ("También por docena y caja").
export default function PreciosPresentaciones({ producto, equivalentes = false, compacto = false, className }) {
  const { datos } = useConfig()
  const tc = datos?.tipo_cambio
  const extras = opcionesDeVenta(producto).slice(1)
  if (extras.length === 0) return null
  if (compacto) {
    const nombres = extras.map((o) => o.unidad.nombre)
    const lista = nombres.length === 1 ? nombres[0] : `${nombres.slice(0, -1).join(', ')} y ${nombres.at(-1)}`
    return <p className={cn('text-xs text-texto-suave', className)}>También por {lista}</p>
  }
  return (
    <ul className={cn('flex flex-col gap-1', className)}>
      {extras.map((o) => (
        <li key={o.unidad.id} className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
          <span>
            <span className="font-medium first-letter:uppercase">{o.unidad.nombre}</span>
            <span className="text-texto-suave"> · {o.unidad.equivalencia} u.</span>
          </span>
          <span className="text-right tabular-nums">
            <span className="font-medium">{formatear(o.precio_usd_cent, 'usd')}</span>
            {equivalentes && tc && <span className="text-texto-suave"> · {formatear(convertirDesdeUsd(o.precio_usd_cent, 'bs', tc), 'bs')} · {formatear(convertirDesdeUsd(o.precio_usd_cent, 'ars', tc), 'ars')}</span>}
          </span>
        </li>
      ))}
    </ul>
  )
}
