/**
 * Inventario (22/12): categorías, artículos, proveedores, compras, notas de
 * entrega y reportes. Los montos llegan como texto (decimales de la base).
 */

import apiClient from './api'

type Monto = string | number

interface Respuesta<T> {
  success: boolean
  data: T
}

export interface CategoriaInventario {
  id: number
  codigo: string
  descripcion: string
  _count?: { articulos: number }
}

export interface ArticuloInventario {
  id: number
  codigo: string
  descripcion: string
  precio_venta_usd: Monto
  categoria_id: number
  activo: boolean
  existencia: number
  categoria: { id: number; codigo: string; descripcion: string }
}

export interface ProveedorInventario {
  id: number
  rif: string
  razon_social: string
  direccion: string | null
  telefono: string | null
  _count?: { compras: number }
}

export type TipoCompra = 'fiscal' | 'no_fiscal'
export type TipoEntrega = 'prestamo' | 'venta'

export const TIPOS_COMPRA: { id: string; valor: TipoCompra; texto: string }[] = [
  { id: '00', valor: 'fiscal', texto: 'Fiscal' },
  { id: '01', valor: 'no_fiscal', texto: 'No Fiscal' },
]

export const TIPOS_ENTREGA: { id: string; valor: TipoEntrega; texto: string }[] = [
  { id: '00', valor: 'prestamo', texto: 'Préstamo' },
  { id: '01', valor: 'venta', texto: 'Venta' },
]

export const textoTipoCompra = (t: TipoCompra) => {
  const x = TIPOS_COMPRA.find((o) => o.valor === t)
  return x ? `${x.id} ${x.texto}` : t
}
export const textoTipoEntrega = (t: TipoEntrega) => {
  const x = TIPOS_ENTREGA.find((o) => o.valor === t)
  return x ? `${x.id} ${x.texto}` : t
}

interface ArticuloEnLinea {
  id: number
  codigo: string
  descripcion: string
}

export interface CompraInventario {
  id: number
  numero_factura: string
  fecha: string
  proveedor_id: number
  tipo_compra: TipoCompra
  tasa_cambio: Monto
  observacion: string | null
  created_at: string
  proveedor: ProveedorInventario
  usuario: { nombre_completo: string }
  detalle: {
    id: number
    articulo_id: number
    cantidad: number
    precio_usd: Monto
    precio_bs: Monto
    articulo: ArticuloEnLinea
  }[]
  total_usd: number
  total_bs: number
}

export interface EntregaInventario {
  id: number
  fecha: string
  socio_id: number
  tipo: TipoEntrega
  descripcion: string | null
  observacion: string | null
  tasa_cambio: Monto
  created_at: string
  socio: {
    id: number
    codigo_socio: string
    cedula: string
    nombre: string
    apellido: string
    telefono: string | null
    direccion: string | null
    estado: string
  }
  usuario: { nombre_completo: string }
  detalle: {
    id: number
    articulo_id: number
    cantidad: number
    precio_venta_usd: Monto
    articulo: ArticuloEnLinea
  }[]
  total_usd: number
  total_bs: number
}

export interface FilaReporteInventario {
  articulo_id: number
  codigo: string
  descripcion: string
  categoria: string
  anterior: number
  entradas: number
  salidas: number
  existencia: number
  costo_usd: number
  costo_bs: number
  subtotal_usd: number
  subtotal_bs: number
}

export interface ReporteInventario {
  desde: string
  hasta: string
  lineas: FilaReporteInventario[]
  total_usd: number
  total_bs: number
}

export interface ReportePrecios {
  tasa: number
  articulos: {
    id: number
    codigo: string
    descripcion: string
    precio_venta_usd: Monto
    categoria: { descripcion: string }
  }[]
}

const datos = async <T>(p: Promise<{ data: Respuesta<T> }>): Promise<T> => (await p).data.data

// Tasa del día
export const obtenerTasa = () => datos<{ tasa: number; origen: string }>(apiClient.get('/inventario/tasa'))

// Categorías
export const obtenerCategorias = () => datos<CategoriaInventario[]>(apiClient.get('/inventario/categorias'))
export const crearCategoria = (d: { codigo: string; descripcion: string }) =>
  datos<CategoriaInventario>(apiClient.post('/inventario/categorias', d))
export const actualizarCategoria = (id: number, d: { codigo: string; descripcion: string }) =>
  datos<CategoriaInventario>(apiClient.put(`/inventario/categorias/${id}`, d))
export const eliminarCategoria = (id: number) => datos<{ id: number }>(apiClient.delete(`/inventario/categorias/${id}`))

// Artículos
export interface ArticuloForm {
  codigo: string
  descripcion: string
  precio_venta_usd: number
  categoria_id: number
}
export const obtenerArticulos = (params?: { q?: string; categoria_id?: number; inactivos?: boolean }) =>
  datos<ArticuloInventario[]>(
    apiClient.get('/inventario/articulos', {
      params: { q: params?.q || undefined, categoria_id: params?.categoria_id || undefined, inactivos: params?.inactivos ? 1 : undefined },
    })
  )
export const crearArticulo = (d: ArticuloForm) => datos<ArticuloInventario>(apiClient.post('/inventario/articulos', d))
export const actualizarArticulo = (id: number, d: ArticuloForm) =>
  datos<ArticuloInventario>(apiClient.put(`/inventario/articulos/${id}`, d))
export const eliminarArticulo = (id: number) =>
  datos<{ id: number; desactivado: boolean }>(apiClient.delete(`/inventario/articulos/${id}`))

// Proveedores
export interface ProveedorForm {
  rif: string
  razon_social: string
  direccion: string | null
  telefono: string | null
}
export const obtenerProveedores = (q?: string) =>
  datos<ProveedorInventario[]>(apiClient.get('/inventario/proveedores', { params: { q: q || undefined } }))
export const crearProveedor = (d: ProveedorForm) => datos<ProveedorInventario>(apiClient.post('/inventario/proveedores', d))
export const actualizarProveedor = (id: number, d: ProveedorForm) =>
  datos<ProveedorInventario>(apiClient.put(`/inventario/proveedores/${id}`, d))
export const eliminarProveedor = (id: number) => datos<{ id: number }>(apiClient.delete(`/inventario/proveedores/${id}`))

// Compras
export interface CompraForm {
  numero_factura: string
  fecha: string
  proveedor_id: number
  tipo_compra: TipoCompra
  tasa_cambio: number
  observacion: string | null
  items: { articulo_id: number; cantidad: number; precio_usd: number; precio_bs: number }[]
}
export const obtenerCompras = (params?: { q?: string; desde?: string; hasta?: string }) =>
  datos<CompraInventario[]>(
    apiClient.get('/inventario/compras', {
      params: { q: params?.q || undefined, desde: params?.desde || undefined, hasta: params?.hasta || undefined },
    })
  )
export const obtenerCompra = (id: number) => datos<CompraInventario>(apiClient.get(`/inventario/compras/${id}`))
export const crearCompra = (d: CompraForm) => datos<CompraInventario>(apiClient.post('/inventario/compras', d))
export const actualizarCompra = (id: number, d: CompraForm) =>
  datos<CompraInventario>(apiClient.put(`/inventario/compras/${id}`, d))
export const eliminarCompra = (id: number) => datos<{ id: number }>(apiClient.delete(`/inventario/compras/${id}`))

// Notas de entrega
export interface EntregaForm {
  socio_id: number
  fecha: string
  tipo: TipoEntrega
  descripcion: string | null
  observacion: string | null
  items: { articulo_id: number; cantidad: number }[]
}
export const obtenerEntregas = (params?: { q?: string; desde?: string; hasta?: string }) =>
  datos<EntregaInventario[]>(
    apiClient.get('/inventario/entregas', {
      params: { q: params?.q || undefined, desde: params?.desde || undefined, hasta: params?.hasta || undefined },
    })
  )
export const crearEntrega = (d: EntregaForm) => datos<EntregaInventario>(apiClient.post('/inventario/entregas', d))
export const actualizarEntrega = (id: number, d: EntregaForm) =>
  datos<EntregaInventario>(apiClient.put(`/inventario/entregas/${id}`, d))
export const eliminarEntrega = (id: number) => datos<{ id: number }>(apiClient.delete(`/inventario/entregas/${id}`))

// Reportes
export const obtenerReporteInventario = (desde: string, hasta: string, categoriaId?: number) =>
  datos<ReporteInventario>(
    apiClient.get('/inventario/reportes/inventario', { params: { desde, hasta, categoria_id: categoriaId || undefined } })
  )
export const obtenerReportePrecios = (categoriaId?: number) =>
  datos<ReportePrecios>(apiClient.get('/inventario/reportes/precios', { params: { categoria_id: categoriaId || undefined } }))
