// ============================================
// COOPERATIVA EL TRIUNFO - SERVICIO
// Los nombres de una cédula son los del CNE
// ============================================
//
// Observación del 04/12: al editar un socio se podía poner otra cédula y dejar
// los nombres de antes, o cambiar nombres y apellidos de una cédula: quedaba
// una cédula con el nombre de otra persona. Los datos del CNE no se modifican.
//
// Si el CNE tiene la cédula, los nombres tienen que ser los de allí. Se compara
// con el mismo criterio que une expedientes en una persona: todas las palabras
// del nombre más corto están en el más largo, sin acentos. Así "MARIA PEREZ"
// pasa contra "MARIA JOSE PEREZ DIAZ", pero "PEDRO GOMEZ" no.
//
// Si el CNE no responde, no tiene la cédula (menores, extranjeros) o no está
// configurado, no se bloquea: el operador escribe los datos, como siempre.

import { consultarCne } from './cneService';
import { pareceLaMismaPersona } from '../utils/personas';
import { validarCedula } from '../utils/cedula';

/** Devuelve el motivo si los nombres no son los de la cédula en el CNE */
export const nombresNoCoincidenConCne = async (
  cedula: string,
  nombre: string,
  apellido: string
): Promise<string | null> => {
  const revision = validarCedula(cedula);
  if (!revision.valida) return null;
  const cne = await consultarCne(revision.nacionalidad ?? 'V', revision.cedula);
  if (!cne) return null;
  if (pareceLaMismaPersona({ nombre, apellido }, { nombre: cne.nombres, apellido: cne.apellidos })) return null;
  return (
    `La cédula ${revision.cedula} es de ${cne.nombres} ${cne.apellidos} según el CNE, ` +
    `y se están guardando los nombres ${nombre} ${apellido}. Los datos del CNE no se pueden cambiar.`
  );
};
