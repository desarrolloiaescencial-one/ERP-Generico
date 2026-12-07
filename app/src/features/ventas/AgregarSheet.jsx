import { useState } from 'react'
import { Minus, Plus } from 'lucide-react'
import { Button, CAMPO, ErrorState, Sheet, Skeleton } from '../../components/ui/index.js'
import { useConfig, useProducto, useStockDe } from '../../data/hooks.js'
import { formatear } from '../../lib/moneda.js'
import { aUnidades, nombreUnidad, opcionesDeVenta, plural, textoStock, UNIDAD_BASE_ID, unidadesDelProducto } from '../../lib/unidades.js'
import ColorStock from '../catalogo/ColorStock.jsx'
import Foto from '../catalogo/Foto.jsx'
import { normalizarCantidad, precioUnidad, subtotal, textoCantidad } from './calculos.js'
import SelectorUnidad from './SelectorUnidad.jsx'

function Contenido({ productoId, moneda, onAgregar }) {
  const prod = useProducto(productoId)
  const stock = useStockDe(productoId)
  const cfg = useConfig()
  // Se escribe libre; al salir del campo se ajusta a una cantidad entera (mínimo 1).
  const [texto, setTexto] = useState('1')
  const [unidadId, setUnidadId] = useState(UNIDAD_BASE_ID)
  const cantidad = normalizarCantidad(texto)

  if (prod.cargando || cfg.cargando) return <Skeleton className="h-64" />
  if (prod.error || !prod.datos) return <ErrorState mensaje="No pudimos cargar el producto." onReintentar={prod.reintentar} />
  const p = prod.datos
  const tc = cfg.datos.tipo_cambio
  const opciones = opcionesDeVenta(p).map((o) => ({ unidad: o.unidad, precioCent: precioUnidad({ precioUsdCent: o.precio_usd_cent, moneda, tc }) }))
  const elegida = opciones.find((o) => o.unidad.id === unidadId) ?? opciones[0]
  const unidad = elegida.unidad
  const disponible = stock.datos ?? 0
  const pide = aUnidades(cantidad, unidad.equivalencia)
  const cambiar = (n) => setTexto(textoCantidad(normalizarCantidad(n)))

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <Foto foto={p.fotos[0]} alt="" className="size-20 shrink-0 rounded-control" />
        <div className="min-w-0">
          <p className="text-xs font-semibold tabular-nums text-tinta">{p.codigo}</p>
          <p className="text-base font-medium leading-snug">{p.nombre}</p>
          <p className="text-sm tabular-nums text-texto-suave">{formatear(opciones[0].precioCent, moneda)} por unidad</p>
        </div>
      </div>

      <ColorStock colores={p.colores} stock={disponible} umbral={cfg.datos.stock_bajo_unidades} unidades={unidadesDelProducto(p)} />

      {opciones.length > 1 && (
        <section aria-label="Presentación" className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold uppercase tracking-[0.08em] text-texto-suave">Se vende por</h3>
          <SelectorUnidad opciones={opciones} valor={unidad.id} moneda={moneda} onCambiar={setUnidadId} />
        </section>
      )}

      <section aria-label="Cantidad" className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold uppercase tracking-[0.08em] text-texto-suave first-letter:uppercase">{plural(unidad.nombre)}</h3>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" aria-label={`Restar 1 ${unidad.nombre}`} disabled={cantidad <= 1} onClick={() => cambiar(cantidad - 1)} className="flex size-12 items-center justify-center rounded-control border border-borde-fuerte bg-superficie hover:bg-superficie-2 disabled:opacity-40"><Minus size={20} strokeWidth={1.75} aria-hidden /></button>
          <input
            aria-label={`Cantidad de ${plural(unidad.nombre)}`}
            inputMode="numeric"
            value={texto}
            onChange={(e) => setTexto(e.target.value.replace(/\D/g, ''))}
            onBlur={() => cambiar(cantidad)}
            className={`${CAMPO} h-12 w-24 border-borde-campo text-center text-xl tabular-nums`}
          />
          <button type="button" aria-label={`Sumar 1 ${unidad.nombre}`} onClick={() => cambiar(cantidad + 1)} className="flex size-12 items-center justify-center rounded-control border border-borde-fuerte bg-superficie hover:bg-superficie-2"><Plus size={20} strokeWidth={1.75} aria-hidden /></button>
        </div>
        <p className="text-xs text-texto-suave">
          {unidad.equivalencia > 1
            ? `${textoCantidad(cantidad)} ${nombreUnidad(unidad, cantidad)} = ${textoCantidad(pide)} unidades · ${formatear(elegida.precioCent, moneda)} c/${unidad.nombre}`
            : 'Por unidad suelta.'}
        </p>
        {pide > disponible && (
          <p role="status" className="rounded-control bg-alerta-fondo p-2 text-sm text-alerta">
            Hay {textoStock(disponible, unidadesDelProducto(p))} de este producto. Podés agregarlo igual, pero revisá el stock.
          </p>
        )}
      </section>

      <Button tamano="lg" ancho onClick={() => onAgregar({ productoId: p.id, colorId: p.colores[0]?.id ?? null, unidadId: unidad.id, cantidad })}>
        {`Agregar · ${formatear(subtotal(cantidad, elegida.precioCent), moneda)}`}
      </Button>
    </div>
  )
}

export default function AgregarSheet({ productoId, moneda, onCerrar, onAgregar }) {
  return (
    <Sheet abierto={!!productoId} onCerrar={onCerrar} titulo="Agregar a la venta">
      {productoId && <Contenido key={productoId} productoId={productoId} moneda={moneda} onAgregar={onAgregar} />}
    </Sheet>
  )
}
