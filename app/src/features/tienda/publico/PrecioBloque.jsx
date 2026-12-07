import { formatear, META_MONEDA } from '../../../lib/moneda.js'
import { textoCotizacion } from '../lib/cotizacion.js'
import { precioPublico } from '../lib/precioPublico.js'

// Precio por unidad (o por la presentación elegida: opcion = { nombre, equivalencia, precio_usd_cent }) en las monedas
// disponibles. Precio oculto = "a consultar" (nunca un cero).
export default function PrecioBloque({ producto, ajustes, compacto = false, opcion = null }) {
  const p = precioPublico({ precioUsdCent: opcion ? opcion.precio_usd_cent : producto?.precio_usd_cent, ajustes })
  const por = opcion && opcion.equivalencia > 1 ? `${opcion.nombre} (${opcion.equivalencia} u.)` : 'unidad'
  if (p.oculto) return <p className="t-suave text-sm">Precio a consultar</p>

  const [principal, ...otras] = p.monedas
  if (compacto) {
    // En la tarjeta: dólares y, si hay tasa válida, pesos argentinos (la moneda en la que se paga) o bolivianos.
    // Siempre aclarado "por unidad".
    const segunda = otras.find((m) => m.moneda === 'ars') ?? otras[0]
    return (
      <p className="text-sm">
        <span className="font-semibold">{formatear(principal.unidad, principal.moneda)}</span>
        {segunda && <span className="t-suave"> · {formatear(segunda.unidad, segunda.moneda)}</span>}
        <span className="t-suave block text-xs">por unidad</span>
      </p>
    )
  }
  return (
    <div className="flex flex-col gap-3">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="t-suave">
            <th className="py-1 font-medium">Moneda</th>
            <th className="py-1 text-right font-medium">Precio por {por}</th>
          </tr>
        </thead>
        <tbody>
          {p.monedas.map((m) => (
            <tr key={m.moneda} className="border-t border-(--t-borde)">
              <th scope="row" className="py-2 font-medium">{META_MONEDA[m.moneda].nombre}</th>
              <td className="py-2 text-right tabular-nums">{formatear(m.unidad, m.moneda)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {p.monedas.length === 1 && <p className="t-suave text-xs">Consultá a tu vendedor el importe en pesos o bolivianos.</p>}
      {p.monedas.length > 1 && <p className="t-suave text-xs">{textoCotizacion(ajustes)}</p>}
    </div>
  )
}
