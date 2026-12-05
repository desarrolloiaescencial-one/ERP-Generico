// Matriz de permisos por rol. Igual a las políticas del esquema (supabase/erp_schema.sql).

export const ROLES = {
  superadmin: 'Superadministrador/a',
  admin: 'Administradora',
  vendedor: 'Vendedor/a',
  enc_tienda: 'Encargada de tienda',
  enc_ventas: 'Encargada de ventas',
  enc_deposito: 'Encargada de depósito',
}

// transferencias.completar: cada quien las suyas; con ventas.ver_todas, las de todos.
const VENDEDOR = ['catalogo.ver', 'venta.crear', 'ventas.ver_propias', 'comisiones.ver_propia', 'transferencias.completar']
const ADMIN = [
  ...VENDEDOR,
  'catalogo.editar',
  'catalogo.eliminar',
  'venta.descontar',
  'ventas.ver_todas',
  'ventas.anular',
  'ventas.exportar',
  'precio.editar',
  'stock.ver',
  'stock.mover',
  'comisiones.ver_todas',
  'dashboard.ver_global',
  'ajustes.ver',
  'ajustes.editar',
]

export const PERMISOS = {
  vendedor: VENDEDOR,
  enc_tienda: [...VENDEDOR, 'venta.descontar', 'ventas.ver_todas', 'ventas.anular', 'stock.ver', 'dashboard.ver_global'],
  enc_ventas: [...VENDEDOR, 'venta.descontar', 'ventas.ver_todas', 'ventas.anular', 'ventas.exportar', 'comisiones.ver_todas', 'dashboard.ver_global'],
  enc_deposito: ['catalogo.ver', 'catalogo.editar', 'stock.ver', 'stock.mover'],
  admin: ADMIN,
  // Única que da de alta usuarios, asigna roles, restablece contraseñas y borra datos (limpieza de almacenamiento).
  superadmin: [...ADMIN, 'usuarios.gestionar', 'datos.borrar'],
}

// Qué ve cada rol, en palabras (pantalla de usuarios).
export const DESCRIPCION_ROL = {
  superadmin: 'Todo el sistema, más la gestión de usuarios y roles y la limpieza de datos.',
  admin: 'Todo el negocio: ventas, catálogo, stock, comisiones y ajustes.',
  enc_ventas: 'Vende, aplica descuentos, ve y anula ventas, exporta y ve comisiones del equipo.',
  enc_tienda: 'Vende, aplica descuentos, ve y anula ventas y consulta el stock.',
  enc_deposito: 'Edita el catálogo y mueve el stock. No vende.',
  vendedor: 'Busca modelos, vende y ve sus propias ventas y comisión.',
}

export const puede = (rol, accion) => !!rol && (PERMISOS[rol]?.includes(accion) ?? false)

// accion puede ser una sola o una lista (alcanza con una).
export const puedeAlguna = (rol, acciones) => [acciones].flat().some((a) => puede(rol, a))
