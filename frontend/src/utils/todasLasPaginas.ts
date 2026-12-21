/**
 * Todas las páginas de un listado paginado, para la hoja impresa: en papel
 * tiene que salir lo mismo que se buscó, no sólo la página que está en pantalla.
 */
export const todasLasPaginas = async <T>(
  pedir: (pagina: number) => Promise<{ data: T[]; meta?: { totalPages?: number } }>
): Promise<T[]> => {
  const filas: T[] = []
  for (let pagina = 1, total = 1; pagina <= total; pagina++) {
    const r = await pedir(pagina)
    filas.push(...r.data)
    total = r.meta?.totalPages ?? 1
  }
  return filas
}
