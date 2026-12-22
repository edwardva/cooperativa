// ============================================
// COOPERATIVA EL TRIUNFO - SERVICIO
// Historial de pagos masivos de salud y ferias por pagar
// ============================================
//
// Lo usan la pantalla de pago masivo y los reportes. Antes el "Historial de
// pagos" y los reportes leían los pagos por trabajadores, que ya no se usan, y
// los masivos recién hechos no aparecían (observación del 20/12).

import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { BadRequestError, NotFoundError } from '../middleware/errorHandler';
import { fechaDia, textoDia } from '../utils/fechaDia';
import { formatearPeriodo, normalizarPeriodo, rangoDeSemana, semanaActual, semanasEnAno } from '../utils/calendarioSemanal';
import { redondear } from './cobroSemanalService';
import { etiquetaFeria } from './trabajadoresService';
import { montoBsDePrevia, previaPagoMasivo } from './pagoMasivoFeriaService';
import { obtenerTarifas } from './tarifasService';
import { resolverTasaSemanal } from './tasaCambioService';

type Filtros = Record<string, string | undefined>;

const ESTADOS = ['', 'vigente', 'reversado', 'sin_referencia', 'por_cobrar'];

const condiciones = (f: Filtros): Prisma.PagoMasivoFeriaWhereInput => {
  const and: Prisma.PagoMasivoFeriaWhereInput[] = [];
  const ubicacion = f.ubicacion_id ? Number(f.ubicacion_id) : null;
  if (ubicacion !== null) {
    if (!Number.isInteger(ubicacion) || ubicacion <= 0) throw new BadRequestError('Feria inválida');
    and.push({ ubicacion_id: ubicacion });
  }
  // Por el día en que se registró, en hora de Venezuela
  if (f.desde) {
    fechaDia(f.desde, 'Desde');
    and.push({ created_at: { gte: new Date(`${f.desde}T00:00:00`) } });
  }
  if (f.hasta) {
    fechaDia(f.hasta, 'Hasta');
    and.push({ created_at: { lte: new Date(`${f.hasta}T23:59:59.999`) } });
  }
  if (f.desde && f.hasta && f.desde > f.hasta) {
    throw new BadRequestError('La fecha desde no puede ser posterior a la fecha hasta');
  }
  const estado = f.estado ?? '';
  if (!ESTADOS.includes(estado)) throw new BadRequestError('Estado inválido');
  // Reversado del todo: de una vez, o cobro por cobro desde Colecta
  const conVigentes: Prisma.PagoMasivoFeriaWhereInput = { colectas: { some: { reversada: false } } };
  if (estado === 'reversado') and.push({ NOT: conVigentes });
  else if (estado) and.push(conVigentes);
  if (estado === 'sin_referencia') and.push({ documento: null, por_cobrar: false });
  if (estado === 'por_cobrar') and.push({ por_cobrar: true });

  const busqueda = (f.busqueda ?? '').trim();
  if (busqueda) {
    const contiene = { contains: busqueda, mode: Prisma.QueryMode.insensitive };
    and.push({
      OR: [
        { documento: contiene },
        { observaciones: contiene },
        // El socio también: "¿en qué pago vino este expediente?"
        {
          colectas: {
            some: { socio: { OR: [{ codigo_socio: busqueda }, { cedula: busqueda }, { apellido: contiene }, { nombre: contiene }] } },
          },
        },
      ],
    });
  }
  return { AND: and };
};

type PagoBD = Prisma.PagoMasivoFeriaGetPayload<object>;

/** Pone nombre a la feria y a los usuarios, y suma lo que sigue vigente */
const formatear = async (pagos: PagoBD[]) => {
  const [ubicaciones, usuarios, cobros] = await Promise.all([
    prisma.ubicacion.findMany({
      where: { id: { in: [...new Set(pagos.map((p) => p.ubicacion_id))] } },
      select: { id: true, codigo: true, nombre: true, direccion: true },
    }),
    prisma.usuario.findMany({
      where: { id: { in: [...new Set(pagos.flatMap((p) => [p.usuario_id, p.reversado_por ?? p.usuario_id, p.cobrado_por ?? p.usuario_id]))] } },
      select: { id: true, username: true, nombre_completo: true },
    }),
    prisma.colecta.groupBy({
      by: ['pago_masivo_id', 'reversada'],
      where: { pago_masivo_id: { in: pagos.map((p) => p.id) } },
      _count: { _all: true },
      _sum: { monto_total_bs: true, monto_total_usd: true },
    }),
  ]);
  const nombre = (id: number | null) => {
    const u = usuarios.find((x) => x.id === id);
    return u ? u.nombre_completo || u.username : '';
  };
  return pagos.map((p) => {
    const u = ubicaciones.find((x) => x.id === p.ubicacion_id);
    const vigentes = cobros.find((c) => c.pago_masivo_id === p.id && !c.reversada);
    const reversadas = cobros.find((c) => c.pago_masivo_id === p.id && c.reversada);
    return {
      ...p,
      fecha_pago: textoDia(p.fecha_pago),
      monto_recibido_bs: Number(p.monto_recibido_bs),
      monto_calculado_usd: Number(p.monto_calculado_usd),
      monto_calculado_bs: Number(p.monto_calculado_bs),
      tasa_cambio: Number(p.tasa_cambio),
      ubicacion: u ? `${u.codigo} · ${etiquetaFeria(u)}` : String(p.ubicacion_id),
      feria: u ? etiquetaFeria(u) : String(p.ubicacion_id),
      hasta_fecha: rangoDeSemana({ ano: p.ano, semana: p.semana }).fin,
      usuario: nombre(p.usuario_id),
      reversado_por: nombre(p.reversado_por),
      cobrado_por: nombre(p.cobrado_por),
      reversado: !vigentes,
      colectas_reversadas: reversadas?._count._all ?? 0,
      vigente_bs: Number(vigentes?._sum.monto_total_bs ?? 0),
      vigente_usd: Number(vigentes?._sum.monto_total_usd ?? 0),
    };
  });
};

export const listarPagosMasivos = async (f: Filtros, { page, limit }: { page: number; limit: number }) => {
  const where = condiciones(f);
  const [total, pagos, vigente, recibido, porCobrar] = await Promise.all([
    prisma.pagoMasivoFeria.count({ where }),
    prisma.pagoMasivoFeria.findMany({
      where,
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.colecta.aggregate({
      where: { reversada: false, pago_masivo: { is: where } },
      _count: { _all: true },
      _sum: { monto_total_bs: true, monto_total_usd: true },
    }),
    prisma.pagoMasivoFeria.aggregate({
      where: { AND: [where, { colectas: { some: { reversada: false } } }] },
      _count: { _all: true },
      _sum: { monto_recibido_bs: true },
    }),
    prisma.colecta.aggregate({
      where: { reversada: false, pago_masivo: { is: { AND: [where, { por_cobrar: true }] } } },
      _sum: { monto_total_bs: true, monto_total_usd: true },
    }),
  ]);
  return {
    total,
    pagos: await formatear(pagos),
    // De todo el filtro, no sólo de la página; lo reversado no suma
    totales: {
      pagos: recibido._count._all,
      socios: vigente._count._all,
      calculado_bs: Number(vigente._sum.monto_total_bs ?? 0),
      calculado_usd: Number(vigente._sum.monto_total_usd ?? 0),
      recibido_bs: Number(recibido._sum.monto_recibido_bs ?? 0),
      por_cobrar_bs: Number(porCobrar._sum.monto_total_bs ?? 0),
      por_cobrar_usd: Number(porCobrar._sum.monto_total_usd ?? 0),
    },
  };
};

export type PagoMasivoListado = Awaited<ReturnType<typeof listarPagosMasivos>>['pagos'][number];

export const detallePagoMasivo = async (id: number) => {
  const pago = await prisma.pagoMasivoFeria.findUnique({ where: { id } });
  if (!pago) throw new NotFoundError('Pago masivo no encontrado');
  const [[formateado], colectas] = await Promise.all([
    formatear([pago]),
    prisma.colecta.findMany({
      where: { pago_masivo_id: id },
      include: { detalles: { orderBy: { id: 'asc' } }, socio: { select: { codigo_socio: true, cedula: true, nombre: true, apellido: true } } },
      orderBy: [{ socio: { apellido: 'asc' } }, { socio: { nombre: 'asc' } }, { id: 'asc' }],
    }),
  ]);
  const acuerdos = new Map(
    (
      await prisma.acuerdoSalud.findMany({
        where: { id: { in: colectas.flatMap((c) => c.detalles.flatMap((d) => (d.referencia_id ? [d.referencia_id] : []))) } },
        select: { id: true, numero_acuerdo: true },
      })
    ).map((a) => [a.id, a.numero_acuerdo])
  );
  return {
    ...formateado!,
    renglones: colectas.flatMap((c) =>
      c.detalles.map((d) => ({
        id: d.id,
        codigo_socio: c.socio.codigo_socio,
        cedula: c.socio.cedula,
        socio: `${c.socio.apellido} ${c.socio.nombre}`.trim(),
        acuerdo: acuerdos.get(d.referencia_id ?? 0) ?? String(d.referencia_id ?? ''),
        pagado_hasta:
          d.cobertura_ano_despues !== null && d.cobertura_semana_despues !== null
            ? rangoDeSemana({ ano: d.cobertura_ano_despues, semana: d.cobertura_semana_despues }).fin
            : null,
        semanas: d.semanas ?? 0,
        monto_usd: Number(d.monto_usd),
        monto_bs: Number(d.monto_bs),
        reversado: c.reversada,
      }))
    ),
  };
};

/** Cuánto debe cada feria activa hasta la semana pedida (por defecto, la que corre) */
export const feriasPorPagar = async (f: Filtros) => {
  const actual = semanaActual();
  const ano = f.ano ? Number(f.ano) : actual.ano;
  const semana = f.semana ? Number(f.semana) : actual.semana;
  if (!Number.isInteger(ano) || ano < 2000 || ano > 2100) throw new BadRequestError('Año inválido');
  if (!Number.isInteger(semana) || semana < 1 || semana > semanasEnAno(ano)) {
    throw new BadRequestError(`El año ${ano} tiene ${semanasEnAno(ano)} semanas`);
  }
  const hasta = normalizarPeriodo({ ano, semana });
  const [ferias, { tasa }, tarifas] = await Promise.all([
    prisma.ubicacion.findMany({ where: { tipo: 'feria', estado: true }, orderBy: { codigo: 'asc' } }),
    resolverTasaSemanal(),
    obtenerTarifas(),
  ]);
  const filas = [];
  for (const u of ferias) {
    const [previa, ultimo, debe] = await Promise.all([
      previaPagoMasivo(prisma, { ubicacionId: u.id, hasta, tarifas, actual }),
      prisma.pagoMasivoFeria.findFirst({
        where: { ubicacion_id: u.id, colectas: { some: { reversada: false } } },
        orderBy: { created_at: 'desc' },
        select: { created_at: true },
      }),
      // Pagos ya registrados que salud no ha pagado todavía
      prisma.colecta.aggregate({
        where: { reversada: false, pago_masivo: { is: { ubicacion_id: u.id, por_cobrar: true } } },
        _sum: { monto_total_bs: true },
      }),
    ]);
    filas.push({
      ubicacion_id: u.id,
      codigo: u.codigo,
      feria: etiquetaFeria(u),
      responsable: u.responsable,
      telefono: u.telefono,
      socios: previa.socios.length,
      al_dia: previa.socios.length - previa.resumen.socios,
      deben: previa.resumen.socios,
      semanas: previa.resumen.semanas,
      monto_usd: previa.resumen.monto_usd,
      monto_bs: montoBsDePrevia(previa, tasa),
      ultimo_pago: ultimo?.created_at ?? null,
      por_cobrar_bs: Number(debe._sum.monto_total_bs ?? 0),
    });
  }
  return {
    hasta,
    hasta_texto: formatearPeriodo(hasta),
    hasta_fecha: rangoDeSemana(hasta).fin,
    tasa,
    ferias: filas,
    totales: {
      ferias_con_deuda: filas.filter((x) => x.deben > 0).length,
      deben: filas.reduce((t, x) => t + x.deben, 0),
      monto_usd: redondear(filas.reduce((t, x) => t + x.monto_usd, 0)),
      monto_bs: redondear(filas.reduce((t, x) => t + x.monto_bs, 0)),
      por_cobrar_bs: redondear(filas.reduce((t, x) => t + x.por_cobrar_bs, 0)),
    },
  };
};
