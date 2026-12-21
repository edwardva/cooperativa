// ============================================
// COOPERATIVA EL TRIUNFO - SERVICIO
// Listado de trabajadores: los de feria y los de El Triunfo
// ============================================
//
// Son dos cosas distintas: el de feria tiene su expediente de trabajador, y el
// de El Triunfo es un socio con la marca `es_trabajador_triunfo` que se pone en
// Socios. El listado sólo leía los primeros, así que a quien se marcaba en
// Socios no se le veía nunca en Trabajadores (observación del 20/12).
//
// Se unen al leer y no se copia nada: la marca vive en un solo sitio y las dos
// pantallas dicen siempre lo mismo. Crearle un expediente de feria tampoco
// sirve: le daría salud por una feria en la que no trabaja.

export interface ClaveFeria {
  id: number;
  persona_id: number;
  estado: string;
  nombre: string;
}

export interface ClaveTriunfo {
  id: number;
  persona_id: number | null;
  cedula: string;
  estado: string;
  nombre: string;
}

export interface ClaveListado {
  origen: 'feria' | 'triunfo';
  id: number;
  nombre: string;
}

const comparar = new Intl.Collator('es', { sensitivity: 'base' }).compare;

/**
 * Una sola lista por apellido. Quien es las dos cosas sale una vez, con su
 * expediente de feria; si ese expediente está retirado no lo tapa, porque en El
 * Triunfo sigue trabajando. Dos expedientes de socio marcados de la misma
 * persona también son un solo trabajador: manda el activo.
 */
export const unirTrabajadores = (feria: ClaveFeria[], triunfo: ClaveTriunfo[]): ClaveListado[] => {
  const enFeria = new Set(feria.filter((f) => f.estado !== 'retirado').map((f) => f.persona_id));
  const porPersona = new Map<string, ClaveTriunfo>();
  for (const t of triunfo) {
    if (t.persona_id !== null && enFeria.has(t.persona_id)) continue;
    const persona = t.persona_id !== null ? `p${t.persona_id}` : `c${t.cedula}`;
    const previo = porPersona.get(persona);
    if (!previo || (previo.estado !== 'activo' && t.estado === 'activo')) porPersona.set(persona, t);
  }
  return [
    ...feria.map((f): ClaveListado => ({ origen: 'feria', id: f.id, nombre: f.nombre })),
    ...[...porPersona.values()].map((t): ClaveListado => ({ origen: 'triunfo', id: t.id, nombre: t.nombre })),
  ].sort((a, b) => comparar(a.nombre, b.nombre) || a.origen.localeCompare(b.origen) || a.id - b.id);
};
