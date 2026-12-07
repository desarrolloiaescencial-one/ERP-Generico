import { useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Button, Input } from '../../components/ui/index.js'
import { unidades } from '../../data/repos/index.js'
import { plural, textoStock } from '../../lib/unidades.js'

// Crear o editar una unidad de medida: nombre y cuántas unidades trae.
// Cambiar cuánto trae una unidad que usan productos pide confirmación: el stock (guardado en unidades) se ve distinto
// y el precio calculado de esa presentación cambia.
// unidad: la que se edita (o nada para crear). onGuardada(unidad), onCancelar().
export default function UnidadForm({ unidad, onGuardada, onCancelar }) {
  const [nombre, setNombre] = useState(unidad?.nombre ?? '')
  const [equivalencia, setEquivalencia] = useState(unidad ? String(unidad.equivalencia) : '')
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [aviso, setAviso] = useState(null)

  const eq = Number(equivalencia)
  const nombreMostrado = nombre.trim().toLowerCase() || 'unidad de medida'

  const guardar = async (confirmado = false) => {
    setError('')
    if (!Number.isInteger(eq) || eq < 2) return setError('Indicá cuántas unidades trae (un número entero, 2 o más).')
    if (unidad && !confirmado && eq !== unidad.equivalencia) {
      const usos = await unidades.enUso(unidad.id)
      if (usos > 0) return setAviso(usos)
    }
    setGuardando(true)
    try {
      const datos = { nombre, equivalencia: eq }
      onGuardada(unidad ? await unidades.actualizar(unidad.id, datos) : await unidades.crear(datos))
    } catch (e) {
      setError(e.issues?.[0]?.message ?? e.message)
      setGuardando(false)
    }
  }

  if (aviso) {
    const ejemplo = unidad.equivalencia * 2
    return (
      <div className="flex flex-col gap-3">
        <p role="alert" className="flex gap-2 rounded-control bg-alerta-fondo p-3 text-sm text-alerta">
          <AlertTriangle size={18} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0" />
          <span>
            La usan {aviso} {aviso === 1 ? 'producto' : 'productos'}. El stock se guarda en unidades: no cambia, pero se va a mostrar distinto
            (por ejemplo, {ejemplo} unidades eran 2 {plural(unidad.nombre)} y pasan a ser {textoStock(ejemplo, [{ id: 'x', nombre: nombreMostrado, equivalencia: eq }])}).
            Las presentaciones con precio calculado cambian de precio. ¿Cambiar igual?
          </span>
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variante="fantasma" onClick={() => setAviso(null)}>Volver</Button>
          <Button cargando={guardando} onClick={() => guardar(true)}>Sí, cambiar</Button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Input etiqueta="Nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Ej. docena, caja, paquete" autoFocus />
        <Input
          etiqueta={`¿Cuántas unidades trae 1 ${nombreMostrado}?`}
          inputMode="numeric"
          value={equivalencia}
          onChange={(e) => setEquivalencia(e.target.value.replace(/\D/g, ''))}
          placeholder="Ej. 12"
          ayuda={eq >= 2 ? `Vender 1 ${nombreMostrado} descuenta ${eq} unidades del stock.` : undefined}
        />
      </div>
      {error && <p role="alert" className="text-sm text-error">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variante="fantasma" onClick={onCancelar}>Cancelar</Button>
        <Button cargando={guardando} deshabilitado={!nombre.trim() || !equivalencia} onClick={() => guardar()}>{unidad ? 'Guardar' : 'Crear unidad'}</Button>
      </div>
    </div>
  )
}
