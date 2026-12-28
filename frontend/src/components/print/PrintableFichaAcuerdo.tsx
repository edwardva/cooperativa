import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { MarcoVistaPrevia } from './MarcoVistaPrevia';
import { nombreEnMayusculas } from '../../utils/formatters';
import { EncabezadoImpresion } from './EncabezadoImpresion';

export interface BeneficiarioFichaImpresion {
  numero: number;
  nombre: string;
  cedula: string;
  parentesco: string;
  fecha_ingreso: string | null;
  fecha_nacimiento?: string | null;
  edad?: number | null;
  estado?: string;
}

export interface PrintableFichaAcuerdoProps {
  servicio: 'SALUD' | 'FUNERARIA';
  numero_acuerdo: string;
  numero_contrato?: string | null;
  /** Código sociales del acuerdo (solo Funeraria): cada acuerdo tiene el suyo. */
  codigo_social?: string | null;
  fecha_inicio: string | null;
  /** Estado del acuerdo (activo/suspendido/retirado): se resalta cuando no está activo. */
  estado?: string | null;
  socio: {
    codigo: string;
    cedula: string;
    nombre: string;
    direccion?: string | null;
    telefono?: string | null;
  };
  beneficiarios: BeneficiarioFichaImpresion[];
  /** Muestra la hoja en pantalla con Imprimir y Cerrar antes de imprimir (16/11) */
  vistaPrevia?: boolean;
  onCerrarVistaPrevia?: () => void;
}

const formatearFecha = (fecha: string | null | undefined): string => {
  if (!fecha) return 'N/D';
  const valor = new Date(fecha);
  if (Number.isNaN(valor.getTime())) return 'N/D';
  return valor.toLocaleDateString('es-VE', { day: '2-digit', month: '2-digit', year: 'numeric' });
};

/**
 * Ficha imprimible de un acuerdo de beneficios (Salud o Funeraria): titular +
 * beneficiarios con derecho al servicio, lista para imprimir o guardar como
 * PDF. Se monta en un React Portal directo a document.body (hermano de
 * #root, no descendiente) y mientras está montado agrega la clase
 * "print-portal-active" a <body>, que en globals.css oculta #root por
 * completo durante la impresión. Antes se ocultaba el resto de la app con
 * "visibility: hidden" dentro del propio árbol de la página, pero eso sigue
 * ocupando espacio en el flujo del documento y el motor de paginación del
 * navegador terminaba generando una página adicional casi en blanco al
 * final (con el título del documento y la fecha como encabezado/pie nativos
 * del navegador). Al no tener ya ningún otro contenido "invisible pero con
 * espacio reservado" alrededor, no hace falta position:absolute ni el
 * truco de visibility: el root simplemente fluye normal en la página.
 */
export const PrintableFichaAcuerdo = ({
  servicio,
  numero_acuerdo,
  numero_contrato,
  codigo_social,
  fecha_inicio,
  estado,
  socio,
  beneficiarios,
  vistaPrevia = false,
  onCerrarVistaPrevia,
}: PrintableFichaAcuerdoProps) => {
  const estadoNormalizado = (estado || 'activo').toLowerCase();
  useEffect(() => {
    document.body.classList.add('print-portal-active');
    return () => document.body.classList.remove('print-portal-active');
  }, []);

  return createPortal(
    <>
      <style>{`
        @media screen {
          .ficha-print-root:not(.en-vista-previa) {
            display: none;
          }
        }

        @media print {
          @page {
            margin: 14mm 12mm 16mm 12mm;
          }

          .ficha-print-root {
            display: block;
            width: 100%;
            padding: 0;
            color: #111827;
            background: #ffffff;
          }

          .ficha-print-no-break {
            break-inside: avoid;
            page-break-inside: avoid;
          }
        }

        /* Línea para firmar encima del texto, igual en la vista previa y en papel */
        .ficha-print-firma {
          border-top: 1px solid #111827;
          padding-top: 6px;
          width: 65%;
          margin: 48px auto 0;
        }

        /* La tabla lleva el mismo estilo en la vista previa y en la hoja impresa
           (02/12): antes solo tenía estilo al imprimir y en pantalla las columnas
           salían pegadas. Espacio moderado entre columnas; los datos cortos no
           se parten para que cada beneficiario quede en un solo renglón. */
        .ficha-print-table {
          width: 100%;
          border-collapse: collapse;
        }

        .ficha-print-table th,
        .ficha-print-table td {
          border: 1px solid #d1d5db;
          padding: 6px 12px;
          font-size: 10.5px;
          line-height: 1.35;
          vertical-align: middle;
        }

        .ficha-print-table th {
          background: #f3f4f6;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.03em;
          text-align: left;
          white-space: nowrap;
        }

        .ficha-print-table .ficha-col-centro {
          text-align: center;
        }

        .ficha-print-table .ficha-col-corta {
          white-space: nowrap;
        }
      `}</style>

      <MarcoVistaPrevia activa={vistaPrevia} titulo={`Ficha de acuerdo ${numero_acuerdo}`} onCerrar={onCerrarVistaPrevia}>
      <div className={`ficha-print-root${vistaPrevia ? ' en-vista-previa' : ''}`}>
        <EncabezadoImpresion titulo={`Ficha de Acuerdo de ${servicio === 'SALUD' ? 'Salud' : 'Funeraria'}`} />

        <div className="ficha-print-no-break mt-4">
          <div className="mb-1 text-xs font-bold uppercase tracking-wider text-neutral-500">
            Datos del acuerdo
          </div>
          <div className="grid grid-cols-3 gap-2 text-sm">
            <div>
              <span className="font-semibold">Acuerdo No: </span>
              {numero_acuerdo}
            </div>
            {numero_contrato && (
              <div>
                <span className="font-semibold">N° Contrato: </span>
                {numero_contrato}
              </div>
            )}
            <div>
              <span className="font-semibold">Fecha Ingreso: </span>
              {formatearFecha(fecha_inicio)}
            </div>
            {codigo_social !== undefined && (
              <div>
                <span className="font-semibold">Cód. Sociales: </span>
                {codigo_social || 'Sin código'}
              </div>
            )}
            {estadoNormalizado !== 'activo' && (
              <div>
                <span className="font-semibold">Estado del Acuerdo: </span>
                <span className="font-bold uppercase text-rose-700">{estadoNormalizado}</span>
              </div>
            )}
          </div>
        </div>

        <div className="ficha-print-no-break mt-4">
          <div className="mb-1 text-xs font-bold uppercase tracking-wider text-neutral-500">
            Datos del asociado
          </div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
            <div>
              <span className="font-semibold">Expediente: </span>
              {socio.codigo}
            </div>
            <div>
              <span className="font-semibold">Cédula: </span>
              {socio.cedula}
            </div>
            <div className="col-span-2">
              <span className="font-semibold">Apellidos y Nombres: </span>
              {nombreEnMayusculas(socio.nombre)}
            </div>
            {socio.direccion && (
              <div className="col-span-2">
                <span className="font-semibold">Dirección: </span>
                {socio.direccion}
              </div>
            )}
            {socio.telefono && (
              <div>
                <span className="font-semibold">Teléfono: </span>
                {socio.telefono}
              </div>
            )}
          </div>
        </div>

        <div className="mt-4">
          <div className="mb-1 text-xs font-bold uppercase tracking-wider text-neutral-500">
            Beneficiarios con derecho al servicio
          </div>
          <table className="ficha-print-table">
            <thead>
              {/* Orden pedido el 02/12; de Parentesco a Estado, centrados */}
              <tr>
                <th className="ficha-col-corta">N°</th>
                <th>Cédula</th>
                <th>Nombres y Apellidos</th>
                <th className="ficha-col-centro">Parentesco</th>
                <th className="ficha-col-centro">F. Nacimiento</th>
                <th className="ficha-col-centro">F. Ingreso</th>
                <th className="ficha-col-centro">Edad</th>
                <th className="ficha-col-centro">Estado</th>
              </tr>
            </thead>
            <tbody>
              {beneficiarios.length > 0 ? (
                beneficiarios.map((b) => (
                  <tr key={b.numero}>
                    <td className="ficha-col-corta">{String(b.numero).padStart(3, '0')}</td>
                    <td className="ficha-col-corta">{b.cedula}</td>
                    <td>{nombreEnMayusculas(b.nombre)}</td>
                    <td className="ficha-col-centro ficha-col-corta">{b.parentesco}</td>
                    <td className="ficha-col-centro ficha-col-corta">{formatearFecha(b.fecha_nacimiento)}</td>
                    <td className="ficha-col-centro ficha-col-corta">{formatearFecha(b.fecha_ingreso)}</td>
                    <td className="ficha-col-centro ficha-col-corta">{b.edad ?? 'N/D'}</td>
                    <td className="ficha-col-centro ficha-col-corta">
                      {b.estado && b.estado !== 'activo' ? b.estado.toUpperCase() : 'Activo'}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={8} className="text-center text-neutral-500">
                    Sin beneficiarios registrados.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="ficha-print-no-break mt-16 grid grid-cols-2 gap-10 text-sm">
          <div>
            <div className="ficha-print-firma text-center">Firma del Asociado</div>
            <div className="mt-2 text-center">C.I.:</div>
          </div>
          <div>
            <div className="ficha-print-firma text-center">Sello y Firma Autorizado</div>
          </div>
        </div>
      </div>
      </MarcoVistaPrevia>
    </>,
    document.body
  );
};
