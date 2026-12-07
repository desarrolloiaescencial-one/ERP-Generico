import { useState } from 'react'
import { Calculator, Plus, Tag, Trash2 } from 'lucide-react'
import { Button, Input, Select } from '../../../components/ui/index.js'
import { cn } from '../../../lib/cn.js'
import { formatear } from '../../../lib/moneda.js'
import { esBase } from '../../../lib/unidades.js'
import UnidadForm from '../../unidades/UnidadForm.jsx'
import { filaNueva, leerPrecioPropio } from './presentaciones.js'

// Interruptor de dos opciones: Calculado / Precio propio.
function ModoPrecio({ nombre, valor, onChange }) {
  const opciones = [
    { valor: 'calculado', etiqueta: 'Calculado', icono: Calculator },
    { valor: 'propio', etiqueta: 'Precio propio', icono: Tag },
  ]
  return (
    <div role="radiogroup" aria-label={`Precio de ${nombre}`} className="inline-flex rounded-control border border-borde-fuerte bg-superficie p-0.5">
      {opciones.map((o) => {
        const activa = valor === o.valor
        const Icono = o.icono
        return (
          <button
            key={o.valor}
            type="button"
            role="radio"
            aria-checked={activa}
            onClick={() => onChange(o.valor)}
            className={cn('flex min-h-10 items-center gap-1.5 rounded-[0.6rem] px-3 text-sm font-medium transition-colors', activa ? 'bg-tinta text-sobre-tinta' : 'text-texto-suave hover:bg-superficie-2')}
          >
            <Icono size={15} strokeWidth={1.75} aria-hidden />
            {o.etiqueta}
          </button>
        )
      })}
    </div>
  )
}

// Comparación con comprar las mismas unidades sueltas: "US$ 0,83 c/u · 17% menos que suelto".
function Comparacion({ totalCent, equivalencia, precioUnidadCent }) {
  const porUnidad = Math.round(totalCent / equivalencia)
  const sueltas = equivalencia * precioUnidadCent
  let detalle = null
  if (precioUnidadCent != null && sueltas > 0 && totalCent !== sueltas) {
    const pct = Math.round((Math.abs(sueltas - totalCent) / sueltas) * 100)
    detalle = totalCent < sueltas ? <span className="text-exito">{pct}% menos que suelto</span> : <span className="text-alerta">{pct}% más caro que suelto</span>
  }
  return (
    <p className="text-xs tabular-nums text-texto-suave">
      {formatear(porUnidad, 'usd')} c/u{detalle && <> · {detalle}</>}
    </p>
  )
}

// Presentaciones extra en las que se vende el producto (docena, caja…), además de la unidad suelta.
// Cada una con precio calculado (cuánto trae × precio por unidad, sigue al precio por unidad) o propio (fijo).
// filas: ver filaNueva. unidades: todas las unidades de medida (con la base). precioUnidadCent: el precio por unidad
// escrito arriba (null si todavía no es válido). errores: { [key]: mensaje }.
export default function PresentacionesEditor({ filas, onChange, unidades, precioUnidadCent, errores = {} }) {
  const [creando, setCreando] = useState(false)
  const extras = unidades.filter((u) => !esBase(u))
  const usadas = new Set(filas.map((f) => f.unidad_medida_id))
  const libres = extras.filter((u) => !usadas.has(u.id))
  const unidadPorId = new Map(unidades.map((u) => [u.id, u]))
  const cambiar = (key, cambios) => onChange(filas.map((f) => (f.key === key ? { ...f, ...cambios } : f)))
  const agregar = (unidadId) => onChange([...filas, filaNueva(unidadId)])

  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-2">
        {/* La unidad suelta siempre está: su precio es el "Precio por unidad" de arriba. */}
        <li className="flex min-h-14 items-center justify-between gap-3 rounded-control border border-borde bg-superficie-2/40 px-3 py-2">
          <div>
            <p className="font-medium">Unidad</p>
            <p className="text-xs text-texto-suave">Siempre se vende suelto · es el precio por unidad de arriba</p>
          </div>
          <p className="text-right font-medium tabular-nums">{precioUnidadCent == null ? '—' : formatear(precioUnidadCent, 'usd')}</p>
        </li>

        {filas.map((f) => {
          const unidad = unidadPorId.get(f.unidad_medida_id)
          const eq = unidad?.equivalencia ?? 1
          const nombre = unidad?.nombre ?? 'presentación'
          const opciones = extras.filter((u) => u.id === f.unidad_medida_id || !usadas.has(u.id)).map((u) => ({ valor: u.id, etiqueta: `${u.nombre} (${u.equivalencia} u.)` }))
          const calculado = precioUnidadCent == null ? null : eq * precioUnidadCent
          const propio = f.modo === 'propio' ? leerPrecioPropio(f.precio) : null
          return (
            <li key={f.key} className="flex flex-col gap-3 rounded-control border border-borde bg-superficie-2/40 p-3">
              <div className="flex items-start gap-2">
                <Select ariaLabel="Se vende por" className="min-w-0 flex-1" opciones={opciones} valor={f.unidad_medida_id} onChange={(v) => cambiar(f.key, { unidad_medida_id: v })} />
                <Button variante="peligro_suave" className="w-11 shrink-0 px-0" icono={Trash2} aria-label={`Quitar ${nombre}`} onClick={() => onChange(filas.filter((x) => x.key !== f.key))} />
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <ModoPrecio nombre={nombre} valor={f.modo} onChange={(modo) => cambiar(f.key, { modo, precio: modo === 'propio' && !f.precio && calculado != null ? (calculado / 100).toFixed(2).replace('.', ',') : f.precio })} />
                {f.modo === 'calculado' && (
                  <p className="text-sm tabular-nums">
                    {calculado == null ? (
                      <span className="text-texto-suave">Cargá el precio por unidad</span>
                    ) : (
                      <>
                        <span className="font-semibold">{formatear(calculado, 'usd')}</span>
                        <span className="text-texto-suave"> = {eq} × {formatear(precioUnidadCent, 'usd')}</span>
                      </>
                    )}
                  </p>
                )}
              </div>
              {f.modo === 'propio' && (
                <div className="flex flex-col gap-1">
                  <Input
                    etiqueta={`Precio de 1 ${nombre} (US$)`}
                    inputMode="decimal"
                    value={f.precio}
                    onChange={(e) => cambiar(f.key, { precio: e.target.value })}
                    placeholder={calculado == null ? '0,00' : (calculado / 100).toFixed(2).replace('.', ',')}
                    error={errores[f.key]}
                    className="max-w-60"
                  />
                  {propio?.cent != null && !errores[f.key] && <Comparacion totalCent={propio.cent} equivalencia={eq} precioUnidadCent={precioUnidadCent} />}
                </div>
              )}
            </li>
          )
        })}
      </ul>

      <div className="flex flex-wrap gap-2">
        {libres.length > 0 && <Button variante="secundario" icono={Plus} onClick={() => agregar(libres[0].id)}>Agregar presentación</Button>}
        <Button variante={creando ? 'suave' : 'fantasma'} icono={Plus} aria-expanded={creando} onClick={() => setCreando(!creando)}>Crear unidad de medida</Button>
      </div>
      {extras.length === 0 && !creando && <p className="text-xs text-texto-suave">Todavía no hay unidades de medida. Creá una (ej. docena = 12 unidades) para vender este producto de otra forma además de suelto.</p>}
      {extras.length > 0 && libres.length === 0 && !creando && <p className="text-xs text-texto-suave">Ya usaste todas las unidades de medida. Para vender en otra, creala con “Crear unidad de medida”.</p>}
      {creando && (
        <div className="rounded-control bg-superficie-2/70 p-3">
          <UnidadForm
            onGuardada={(u) => {
              setCreando(false)
              agregar(u.id)
            }}
            onCancelar={() => setCreando(false)}
          />
        </div>
      )}
    </div>
  )
}
