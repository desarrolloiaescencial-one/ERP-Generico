import { useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { Button, Modal, Skeleton, TARJETA, useToast } from '../../components/ui/index.js'
import { useUnidades } from '../../data/hooks.js'
import { unidades } from '../../data/repos/index.js'
import { esBase } from '../../lib/unidades.js'
import UnidadForm from './UnidadForm.jsx'

// Ajustes → Unidades de medida: crear, editar y eliminar. La unidad base no se toca; una unidad en uso no se elimina.
export default function ListaUnidades({ soloLectura }) {
  const avisar = useToast()
  const lista = useUnidades()
  // null: nada abierto · 'nueva' · una unidad (editándola)
  const [editando, setEditando] = useState(null)
  const [borrando, setBorrando] = useState(null)
  const [error, setError] = useState('')

  const eliminar = async () => {
    setError('')
    try {
      await unidades.eliminar(borrando.id)
      avisar('Unidad de medida eliminada', 'exito')
      setBorrando(null)
    } catch (e) {
      setError(e.message)
    }
  }

  return (
    <section className={`${TARJETA} flex flex-col gap-4 p-4 sm:p-5`}>
      <div>
        <h2 className="text-lg">Unidades de medida</h2>
        <p className="text-sm text-texto-suave">En qué más se vende un producto además de por unidad (docena, caja, paquete…). El stock se cuenta siempre en unidades: vender 1 docena descuenta 12.</p>
      </div>
      {lista.cargando && <Skeleton className="h-24" />}
      {lista.datos && (
        <ul className="flex flex-col divide-y divide-borde rounded-control border border-borde">
          {lista.datos.map((u) => (
            <li key={u.id} className="flex min-h-14 items-center gap-3 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="font-medium first-letter:uppercase">{u.nombre}</p>
                <p className="text-sm text-texto-suave">{esBase(u) ? 'Unidad base: todo producto se vende por unidad.' : `Trae ${u.equivalencia} unidades`}</p>
              </div>
              {!soloLectura && !esBase(u) && (
                <>
                  <Button variante="fantasma" className="w-11 px-0" icono={Pencil} aria-label={`Editar ${u.nombre}`} onClick={() => setEditando(u)} />
                  <Button variante="peligro_suave" className="w-11 px-0" icono={Trash2} aria-label={`Eliminar ${u.nombre}`} onClick={() => { setError(''); setBorrando(u) }} />
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {!soloLectura && <Button variante="secundario" icono={Plus} className="self-start" onClick={() => setEditando('nueva')}>Nueva unidad de medida</Button>}

      <Modal abierto={!!editando} onCerrar={() => setEditando(null)} titulo={editando === 'nueva' ? 'Nueva unidad de medida' : 'Editar unidad de medida'}>
        {editando && (
          <UnidadForm
            key={editando === 'nueva' ? 'nueva' : editando.id}
            unidad={editando === 'nueva' ? null : editando}
            onGuardada={() => {
              avisar('Unidad de medida guardada', 'exito')
              setEditando(null)
            }}
            onCancelar={() => setEditando(null)}
          />
        )}
      </Modal>
      <Modal abierto={!!borrando} onCerrar={() => setBorrando(null)} titulo={`¿Eliminar “${borrando?.nombre ?? ''}”?`}>
        <p className="mb-4 text-sm text-texto-suave">Las ventas anteriores conservan su copia. Solo se puede eliminar si ningún producto la usa.</p>
        {error && <p role="alert" className="mb-4 rounded-control bg-error-fondo p-3 text-sm text-error">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variante="fantasma" onClick={() => setBorrando(null)}>Cancelar</Button>
          <Button variante="peligro" icono={Trash2} onClick={eliminar}>Sí, eliminar</Button>
        </div>
      </Modal>
    </section>
  )
}
