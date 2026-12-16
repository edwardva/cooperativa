// ============================================
// Qué puede inscribir un socio (Funeraria y Salud)
// ============================================
// Misma regla que el servidor (backend/src/utils/socioHabilitado.ts): solo el
// socio activo puede crear acuerdos. El retirado no (si vuelve entra con
// número nuevo), y el suspendido tampoco mientras lo esté. En pantalla se
// usa para inhabilitar "Confirmar" antes de que el servidor lo rechace.

/** Motivo por el que el socio no puede crear el acuerdo, o null si puede */
export const motivoNoPuedeCrearAcuerdo = (
  socio: { estado: string; codigo_socio?: string },
  servicio: 'funeraria' | 'salud'
): string | null => {
  if (socio.estado === 'activo') return null
  const quien = socio.codigo_socio ? `El socio ${socio.codigo_socio}` : 'El socio'
  const accion = `crear un acuerdo de ${servicio}`
  if (socio.estado === 'suspendido') {
    return `${quien} está suspendido: mientras lo esté no puede ${accion}.`
  }
  return `${quien} está ${socio.estado} y no puede ${accion}.`
}
