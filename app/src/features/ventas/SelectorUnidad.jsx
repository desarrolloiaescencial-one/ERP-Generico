import { cn } from '../../lib/cn.js'
import { formatear } from '../../lib/moneda.js'

// En qué presentación se vende (unidad, docena, caja…), con su precio. opciones: [{ unidad, precioCent }].
export default function SelectorUnidad({ opciones, valor, moneda, onCambiar, etiqueta = 'Se vende por', className }) {
  return (
    <div role="radiogroup" aria-label={etiqueta} className={cn('flex flex-wrap gap-2', className)}>
      {opciones.map(({ unidad, precioCent }) => {
        const activa = unidad.id === valor
        return (
          <button
            key={unidad.id}
            type="button"
            role="radio"
            aria-checked={activa}
            onClick={() => onCambiar(unidad.id)}
            className={cn(
              'flex min-h-11 flex-col items-start justify-center rounded-control border px-3 py-1.5 text-left transition-colors',
              activa ? 'border-tinta bg-tinte text-sobre-tinte' : 'border-borde-fuerte bg-superficie hover:bg-superficie-2',
            )}
          >
            <span className="text-sm font-medium first-letter:uppercase">
              {unidad.nombre}
              {unidad.equivalencia > 1 && <span className="font-normal text-texto-suave"> · {unidad.equivalencia} u.</span>}
            </span>
            {precioCent != null && <span className="text-xs tabular-nums text-texto-suave">{formatear(precioCent, moneda)}</span>}
          </button>
        )
      })}
    </div>
  )
}
