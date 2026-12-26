import type { ReactNode } from 'react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X } from 'lucide-react';
import { nombreEnMayusculas } from '../../utils/formatters';
import { EncabezadoImpresion } from './EncabezadoImpresion';

interface FiltroResumen {
  label: string;
  value: string;
}

interface ResumenImpresion {
  label: string;
  value: string;
}

/**
 * Filas por parte. Chrome no logra imprimir documentos de más de ~1.000 hojas
 * (falla y sale la hoja en blanco): el listado completo de socios, 18.206
 * filas, son ~1.250 hojas. 12.000 filas (820 hojas) todavía salen; con 5.000
 * por parte cada una imprime en segundos y la vista previa abre rápido (12/12).
 */
export const FILAS_POR_PARTE = 5000;

/** El listado se imprime por partes: la página no debe cerrar la vista previa al terminar de imprimir */
export const seImprimePorPartes = (cantidadFilas: number) => cantidadFilas > FILAS_POR_PARTE;

/** Con más columnas que estas la hoja va acostada: de pie se cortaban las últimas */
const COLUMNAS_DE_PIE = 7;

/** Ancho útil de una hoja carta en px, ya sin márgenes: acostada y de pie */
const ANCHO_UTIL = { horizontal: 930, vertical: 688 };

/** "1.234,50", "-100,00", "$5,00": a la derecha y sin partirse en dos renglones */
const esMonto = (celda: string) => /^-?(Bs )?\$?[\d.]+,\d{2}$/.test(celda);

interface PrintableListadoProps {
  titulo: string;
  subtitulo: string;
  filtros: FiltroResumen[];
  /** Título del bloque de filtros; en un comprobante son los datos, no filtros */
  tituloFiltros?: string;
  columnas: string[];
  filas: string[][];
  resumenes?: ResumenImpresion[];
  /** Renglón de totales al pie de la tabla, una celda por columna */
  totales?: string[];
  /** La etiqueta del renglón de totales (p. ej. "Total:") va pegada a la derecha, junto a los montos */
  etiquetaTotalDerecha?: boolean;
  /** Columnas con nombres de socios/beneficiarios: sus celdas se imprimen en MAYUSCULAS. */
  columnasMayusculas?: string[];
  nota?: string;
  children?: ReactNode;
  /**
   * Muestra en pantalla la hoja tal como va a salir, con Imprimir y Cerrar.
   * La cooperativa pidio ver los reportes antes de mandarlos a la impresora
   * (observacion del 07/11); antes el boton imprimia directo.
   */
  vistaPrevia?: boolean;
  onCerrarVistaPrevia?: () => void;
}

export const PrintableListado = ({
  titulo,
  subtitulo,
  filtros,
  tituloFiltros = 'Filtros aplicados',
  columnas,
  filas,
  resumenes = [],
  totales,
  etiquetaTotalDerecha = false,
  columnasMayusculas = [],
  nota,
  children,
  vistaPrevia = false,
  onCerrarVistaPrevia,
}: PrintableListadoProps) => {
  // Listados muy largos: se imprimen por partes (ver FILAS_POR_PARTE)
  const partes = Math.max(1, Math.ceil(filas.length / FILAS_POR_PARTE));
  const porParte = Math.ceil(filas.length / partes);
  const [parte, setParte] = useState(0);
  useEffect(() => {
    setParte(0);
  }, [filas.length, vistaPrevia]);
  const parteActual = Math.min(parte, partes - 1);
  // Al terminar de imprimir una parte se deja lista la siguiente
  useEffect(() => {
    if (!vistaPrevia || partes < 2) return;
    const siguiente = () => setParte((p) => Math.min(p + 1, partes - 1));
    window.addEventListener('afterprint', siguiente);
    return () => window.removeEventListener('afterprint', siguiente);
  }, [vistaPrevia, partes]);
  const desde = parteActual * porParte;
  const filasParte = partes > 1 ? filas.slice(desde, desde + porParte) : filas;
  const numero = (n: number) => n.toLocaleString('es-VE');
  const rangoParte = `Parte ${parteActual + 1} de ${partes}: registros ${numero(desde + 1)} a ${numero(
    desde + filasParte.length
  )} de ${numero(filas.length)}`;

  const horizontal = columnas.length > COLUMNAS_DE_PIE;

  // Si aun así la tabla no cabe se achica: en papel no hay barra para correrla,
  // y lo que se perdía era la última columna, la de los montos (20/12)
  const tabla = useRef<HTMLTableElement>(null);
  useLayoutEffect(() => {
    const t = tabla.current;
    if (!vistaPrevia || !t) return;
    t.style.setProperty('zoom', '1');
    t.style.width = 'min-content';
    const minimo = t.offsetWidth;
    t.style.width = '';
    const util = ANCHO_UTIL[horizontal ? 'horizontal' : 'vertical'];
    if (minimo > util) t.style.setProperty('zoom', String(Math.floor((util / minimo) * 100) / 100));
  }, [vistaPrevia, horizontal, columnas, filas, parteActual]);

  // Esc cierra la vista previa
  useEffect(() => {
    if (!vistaPrevia || !onCerrarVistaPrevia) return;
    const alPresionar = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCerrarVistaPrevia();
    };
    window.addEventListener('keydown', alPresionar);
    return () => window.removeEventListener('keydown', alPresionar);
  }, [vistaPrevia, onCerrarVistaPrevia]);

  // Con la vista previa abierta sale sólo esa hoja y la página se quita del
  // todo. Antes quedaba invisible pero ocupando su sitio, y detrás del listado
  // salían hojas en blanco (20/12).
  useEffect(() => {
    if (!vistaPrevia) return;
    document.body.classList.add('print-portal-active');
    return () => document.body.classList.remove('print-portal-active');
  }, [vistaPrevia]);

  return (
    <>
      <style>{`
        @media screen {
          .cooperativa-print-root {
            display: none;
          }
        }

        @media print {
          /*
           * Oculta el resto de la página SOLO si hay un listado en la pestaña
           * que se está viendo y no se está imprimiendo otro documento (ficha,
           * recibo, libreta: esos activan print-portal-active). Con las
           * pestañas de trabajo, las páginas de las pestañas ocultas siguen
           * montadas y este estilo es global: un "body * { visibility: hidden }"
           * sin condición dejaba en blanco la ficha de Funeraria, el listado
           * de Salud o el recibo si la pestaña de Socios estaba abierta (12/12).
           */
          /* :where() deja la especificidad en 0, como el "body *" de antes, para
             que la regla de abajo vuelva a mostrar el listado */
          :where(body:not(.print-portal-active):has(.cooperativa-print-root:not([aria-hidden="true"] *))) * {
            visibility: hidden;
          }

          .cooperativa-print-root,
          .cooperativa-print-root * {
            visibility: visible;
          }

          .cooperativa-print-root {
            display: block;
            position: absolute;
            inset: 0;
            width: 100%;
            padding: 24px;
            color: #111827;
            background: #ffffff;
          }

        }

        /* Aspecto de la hoja: el mismo en la impresion y en la vista previa */
        .cooperativa-print-root .cooperativa-print-no-break,
        .cooperativa-preview .cooperativa-print-no-break {
            break-inside: avoid;
            page-break-inside: avoid;
          }
        .cooperativa-print-root .cooperativa-print-table,
        .cooperativa-preview .cooperativa-print-table {
            width: 100%;
            border-collapse: collapse;
          }
        .cooperativa-print-root .cooperativa-print-table th,
        .cooperativa-print-root .cooperativa-print-table td,
        .cooperativa-preview .cooperativa-print-table th,
        .cooperativa-preview .cooperativa-print-table td {
            border: 1px solid #d1d5db;
            padding: 8px 10px;
            font-size: 11px;
            vertical-align: top;
          }
        .cooperativa-print-root .cooperativa-print-table th,
        .cooperativa-preview .cooperativa-print-table th {
            background: #f3f4f6;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 0.04em;
          }
        .cooperativa-print-table.angosta th,
        .cooperativa-print-table.angosta td {
            padding: 5px 6px !important;
            font-size: 10px !important;
            letter-spacing: 0 !important;
          }
        .cooperativa-print-table .monto {
            text-align: right;
            white-space: nowrap;
          }
        .cooperativa-print-root .cooperativa-print-totales td,
        .cooperativa-preview .cooperativa-print-totales td {
            background: #f3f4f6;
            font-weight: 700;
            break-inside: avoid;
          }
        .cooperativa-print-root .cooperativa-print-header,
        .cooperativa-preview .cooperativa-print-header {
            border-bottom: 2px solid #d1d5db;
            padding-bottom: 14px;
            margin-bottom: 16px;
          }
        .cooperativa-print-root .cooperativa-print-filters,
        .cooperativa-preview .cooperativa-print-filters {
            display: grid;
            gap: 8px;
            grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
          }
        .cooperativa-print-root .cooperativa-print-chip,
        .cooperativa-preview .cooperativa-print-chip {
            border: 1px solid #d1d5db;
            border-radius: 10px;
            padding: 8px 10px;
            background: #f9fafb;
          }
      `}</style>

      {/* Sin vista previa: lo que sale si imprimen desde el menú del navegador */}
      {!vistaPrevia && <div className="cooperativa-print-root">{contenido()}</div>}

      {vistaPrevia &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Vista previa: ${titulo}`}
            className="listado-print-host fixed inset-0 z-[300] flex flex-col bg-neutral-900/60 print:static print:block print:bg-white"
          >
            <style>{`
              @media print {
                @page { size: letter ${horizontal ? 'landscape' : 'portrait'}; margin: 10mm; }
                body > *:not(.listado-print-host) { display: none !important; }
              }
            `}</style>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 bg-white px-4 py-3 shadow-sm print:hidden">
              <div>
                <p className="text-sm font-semibold text-neutral-900">Vista previa de impresión</p>
                <p className="text-xs text-neutral-500">
                  {titulo} · {filas.length} registro{filas.length === 1 ? '' : 's'}
                </p>
              </div>
              {partes > 1 && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-900">
                  <span>Es muy largo para imprimirlo de una vez. Imprima cada parte (al terminar una, pasa sola a la siguiente):</span>
                  <select
                    value={parteActual}
                    onChange={(e) => setParte(Number(e.target.value))}
                    className="rounded-md border border-amber-300 bg-white px-2 py-1 text-xs text-neutral-900"
                    aria-label="Parte a imprimir"
                  >
                    {Array.from({ length: partes }, (_, i) => (
                      <option key={i} value={i}>
                        Parte {i + 1} de {partes} ({numero(i * porParte + 1)} a{' '}
                        {numero(Math.min((i + 1) * porParte, filas.length))})
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="flex gap-2">
                <button
                  onClick={onCerrarVistaPrevia}
                  className="inline-flex items-center gap-2 rounded-lg border border-neutral-200 bg-white px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50"
                >
                  <X className="h-4 w-4" />
                  Cerrar
                </button>
                <button
                  onClick={() => window.print()}
                  autoFocus
                  className="inline-flex items-center gap-2 rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-700"
                >
                  <Printer className="h-4 w-4" />
                  Imprimir
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto px-4 py-6 print:overflow-visible print:p-0">
              {/* Ancho de una hoja carta: lo que se ve es lo que sale */}
              <div
                className={`cooperativa-preview mx-auto w-full ${
                  horizontal ? 'max-w-[279mm]' : 'max-w-[216mm]'
                } bg-white p-6 text-neutral-900 shadow-xl sm:p-10 print:max-w-none print:p-6 print:shadow-none`}
              >
                {contenido()}
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );

  function contenido() {
    return (
      <>
        <div className="cooperativa-print-header">
          <EncabezadoImpresion titulo={titulo} subtitulo={subtitulo} />

          <div className="mt-4">
            <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-neutral-500">
              {tituloFiltros}
            </div>
            <div className="cooperativa-print-filters">
              {filtros.length > 0 ? (
                filtros.map((filtro) => (
                  <div key={`${filtro.label}-${filtro.value}`} className="cooperativa-print-chip">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
                      {filtro.label}
                    </div>
                    <div className="mt-1 text-sm font-medium text-neutral-900">{filtro.value}</div>
                  </div>
                ))
              ) : (
                <div className="cooperativa-print-chip text-sm text-neutral-600">
                  Sin filtros activos
                </div>
              )}
            </div>
          </div>
        </div>

        {resumenes.length > 0 && (
          <div
            className={`cooperativa-print-no-break mb-4 grid ${
              horizontal ? 'grid-cols-4 gap-2' : 'gap-3 sm:grid-cols-2 lg:grid-cols-4'
            }`}
          >
            {resumenes.map((resumen) => (
              <div key={resumen.label} className="rounded-xl border border-neutral-200 bg-neutral-50 p-3">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
                  {resumen.label}
                </div>
                <div className={`mt-1 font-bold text-neutral-900 ${horizontal ? 'text-sm' : 'text-lg'}`}>{resumen.value}</div>
              </div>
            ))}
          </div>
        )}

        {partes > 1 && (
          <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-neutral-600">{rangoParte}</div>
        )}

        <div className="overflow-hidden rounded-2xl border border-neutral-200">
          <table ref={tabla} className={`cooperativa-print-table ${horizontal ? 'angosta' : ''}`}>
            <thead>
              <tr>
                {columnas.map((columna) => (
                  <th key={columna}>{columna}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filasParte.length > 0 ? (
                filasParte.map((fila, index) => (
                  <tr key={`${desde + index}-${fila.join('-')}`}>
                    {fila.map((celda, celdaIndex) => (
                      <td key={`${index}-${celdaIndex}`} className={esMonto(celda) ? 'monto' : undefined}>
                        {columnasMayusculas.includes(columnas[celdaIndex] ?? '') ? nombreEnMayusculas(celda) : celda}
                      </td>
                    ))}
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={columnas.length} className="text-center text-neutral-500">
                    No hay registros para imprimir.
                  </td>
                </tr>
              )}
              {/* Fila normal y no <tfoot>: el navegador repite el tfoot en cada hoja */}
              {totales && filas.length > 0 && parteActual === partes - 1 && (
                <tr className="cooperativa-print-totales">
                  {totales.map((celda, i) => (
                    <td key={i} className={esMonto(celda) || (etiquetaTotalDerecha && celda.endsWith(':')) ? 'monto' : undefined}>
                      {celda}
                    </td>
                  ))}
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {nota && (
          <div className="mt-4 rounded-xl border border-neutral-200 bg-neutral-50 p-3 text-sm text-neutral-600">
            {nota}
          </div>
        )}

        {children}
      </>
    );
  }
};