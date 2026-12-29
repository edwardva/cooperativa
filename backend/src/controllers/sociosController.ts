import type { Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import { z } from 'zod';
import { logger } from '../utils/logger';
import { datosDeRetiro } from '../utils/datosRetiro';
import { revisarCedula } from '../utils/personas';
import { registrarAuditoria } from '../services/auditoriaService';
import { propagarSocioAPersona, vincularPersonaDeSocio } from '../services/personasService';
import { nombresNoCoincidenConCne } from '../services/nombresCedulaService';
import { avalRetiroDeSocio } from '../services/avalRetiroService';
import { etiquetaFeria } from '../services/trabajadoresService';
import { motivoNoHabilitado, RESPUESTA_NO_HABILITADO } from '../utils/socioHabilitado';
import { idsSociosPorTexto } from '../services/busquedaSociosService';
import { tipoEfectivo, verificarCupoPorCedula } from '../services/sectorFeriaService';
import type { TipoUbicacion } from '@prisma/client';
import { responderError } from '../utils/responderError';
import { cedulaParaGuardar, esPedidoDeMenor } from '../utils/cedulaMenor';
import { anosAdeudados, cobrarMulta, montoMultaVigente } from '../services/multasService';
import {
  MAX_BENEFICIARIOS_FUNERARIA,
  agregarAlAcuerdo,
  contarActivosEnAcuerdo,
  esParentescoTitular,
  membresiaVigente,
  membresiasVigentesDe,
  motivoEdadBeneficiarioFuneraria,
} from '../utils/miembrosFuneraria';
import { MAX_BENEFICIARIOS_SALUD, contarActivosEnAcuerdoSalud, mensajeLimiteSalud } from '../utils/miembrosSalud';

// ============================================
// SCHEMAS DE VALIDACIÓN
// ============================================

/**
 * La pantalla manda cadena vacía donde el socio no tiene el dato (sexo, fecha de
 * nacimiento, correo...). Se guarda como NULO: antes el alta y la edición
 * fallaban, la de sexo con "Datos inválidos" y la de fecha con un error 500.
 */
const vacioANulo = <T extends z.ZodTypeAny>(esquema: T) => z.preprocess((v) => (v === '' ? null : v), esquema);

const crearSocioSchema = z.object({
  codigo_socio: z.string().min(1, 'Código de socio requerido').max(20),
  // El formato lo valida revisarCedula(): acepta 'V-12.345.678' y normaliza a dígitos
  cedula: z.string().min(1, 'Cédula requerida').max(20),
  nombre: z.string().min(2, 'Nombre debe tener al menos 2 caracteres').max(100),
  apellido: z.string().min(2, 'Apellido debe tener al menos 2 caracteres').max(100),
  sexo: vacioANulo(z.enum(['M', 'F']).optional().nullable()),
  fecha_nacimiento: vacioANulo(z.string().optional().nullable()),
  direccion: vacioANulo(z.string().max(500).optional().nullable()),
  // 100, como la columna: media cooperativa tiene dos numeros en el campo
  telefono: vacioANulo(z.string().max(100).optional().nullable()),
  email: vacioANulo(z.string().email('Email inválido').max(100).optional().nullable()),
  fecha_inscripcion: z.string(),
  // Sector si es particular, feria si viene de una feria
  ubicacion_id: z.number({ required_error: 'Seleccione el sector o la feria' }).int().positive(),
  autorizado_nombre: vacioANulo(z.string().max(100).optional().nullable()),
  autorizado_cedula: vacioANulo(z.string().max(11).regex(/^\d*$/, 'Cédula solo debe contener números').optional().nullable()),
  notas: vacioANulo(z.string().optional().nullable()),
  foto_url: vacioANulo(z.string().max(255).optional().nullable()),
  foto: z.string().optional(), // Base64 de la foto
  es_delegado: z.boolean().optional(),
  es_trabajador_triunfo: z.boolean().optional(),
  // Desde cuándo trabaja en El Triunfo (29/12); sólo si es trabajador
  fecha_ingreso_trabajo: vacioANulo(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha de ingreso inválida').optional().nullable()),
});

const actualizarSocioSchema = z.object({
  codigo_socio: z.string().min(1).max(20).optional(),
  cedula: z.string().min(1).max(20).optional(),
  nombre: z.string().min(2).max(100).optional(),
  apellido: z.string().min(2).max(100).optional(),
  sexo: vacioANulo(z.enum(['M', 'F']).optional().nullable()),
  fecha_nacimiento: vacioANulo(z.string().optional().nullable()),
  direccion: vacioANulo(z.string().max(500).optional().nullable()),
  // 100, como la columna: media cooperativa tiene dos numeros en el campo
  telefono: vacioANulo(z.string().max(100).optional().nullable()),
  // El formato se revisa en el handler y solo si cambia (ver más abajo)
  email: vacioANulo(z.string().max(100).optional().nullable()),
  fecha_inscripcion: z.string().optional(),
  ubicacion_id: z.number().int().positive().optional().nullable(),
  autorizado_nombre: vacioANulo(z.string().max(100).optional().nullable()),
  autorizado_cedula: vacioANulo(z.string().max(11).regex(/^\d*$/, 'Cédula solo debe contener números').optional().nullable()),
  notas: vacioANulo(z.string().optional().nullable()),
  foto_url: vacioANulo(z.string().max(255).optional().nullable()),
  foto: z.string().optional(), // Base64 de la foto
  es_delegado: z.boolean().optional(),
  es_trabajador_triunfo: z.boolean().optional(),
  // Desde cuándo trabaja en El Triunfo (29/12); sólo si es trabajador
  fecha_ingreso_trabajo: vacioANulo(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha de ingreso inválida').optional().nullable()),
  estado: z.enum(['activo', 'suspendido', 'retirado', 'invalido']).optional(),
  // Aval de retiro: lo carga la oficina con lo que informa contabilidad (04/12)
  aval_retiro_usd: z.number().min(0).max(10_000_000).optional(),
});

const actualizarCodigoSocialSchema = z.object({
  codigo_social: z.string().max(30).nullable().or(z.literal('')),
});

const PARENTESCOS_BENEFICIARIO = [
  'No tiene',
  'Esposo',
  'Esposa',
  'Hijo',
  'Hija',
  'Padre',
  'Madre',
  'Abuelo',
  'Abuela',
  'Hermano',
  'Hermana',
  'Nieto',
  'Nieta',
  'Bisnieto',
  'Cuñado',
  'Cuñada',
  'Suegro',
  'Suegra',
  'Sobrino',
  'Tio',
  'Tia',
  'Primo',
  'Prima',
  'Yerno',
  'Yerna',
  'Ahijado',
  'Otro',
  // Parentescos que la pantalla de Funeraria ofrece (PARENTESCOS_FUNERARIA en
  // el frontend) y que faltaban aquí: elegirlos hacía fallar el guardado con
  // "Datos inválidos". Ver la lista del frontend antes de quitar alguno.
  'Hijo de crianza',
  'Hija de crianza',
  'Padrastro',
  'Madrastra',
  'Sobrina',
] as const;

const agregarBeneficiarioSchema = z.object({
  // Números, letras y guión: los menores sin cédula propia se registran con
  // identificaciones como "12345678-1" o "M-12345678" (confirmado el 30/10)
  cedula: z
    .string()
    .trim()
    .toUpperCase()
    .min(3, 'La cédula debe tener al menos 3 caracteres')
    .max(20, 'La cédula admite hasta 20 caracteres')
    .regex(/^[A-Z0-9-]+$/, 'La cédula solo admite números, letras y guión (-)'),
  nombre: z.string().min(2).max(100),
  apellido: z.string().min(2).max(100),
  fecha_nacimiento: z.string().min(1, 'La fecha de nacimiento es requerida'),
  fecha_ingreso: z.string().min(1, 'La fecha de ingreso es requerida'),
  parentesco: z.enum(PARENTESCOS_BENEFICIARIO, { errorMap: () => ({ message: 'Selecciona un parentesco válido' }) }),
  telefono: z.string().max(20).optional().nullable(),
  // Acuerdo de funeraria al que se agrega (el tope de 8 se cuenta por acuerdo)
  acuerdo_funeraria_id: z.number().int().positive().optional(),
});

const actualizarBeneficiarioSchema = agregarBeneficiarioSchema.omit({ acuerdo_funeraria_id: true }).extend({
  estado: z.enum(['activo', 'inactivo', 'retirado', 'fallecido']).optional(),
  fecha_fallecimiento: z.string().optional().nullable(),
}).partial();

const retiroSocioSchema = z.object({
  fecha_retiro: z.string().min(1, 'Fecha de retiro requerida'),
  // 'Inasistencia a asambleas': motivo propio, separado de Pasividad (confirmado el 23/10)
  motivo_retiro: z.enum(['Fallecimiento', 'Renuncia', 'Pasividad', 'Inasistencia a asambleas']),
  /** Sólo por inasistencia: descontar del ahorro la multa que deba (por defecto sí) */
  descontar_multa: z.boolean().optional().default(true),
});

// ============================================
// HELPERS
// ============================================

/**
 * Convertir base64 a Buffer para almacenar en DB
 */
const convertirBase64ABuffer = (base64String: string): Buffer | null => {
  if (!base64String) {
    return null;
  }
  
  try {
    // Remover el prefijo data:image/...;base64, si existe
    const base64Data = base64String.replace(/^data:image\/\w+;base64,/, '');
    return Buffer.from(base64Data, 'base64');
  } catch (error) {
    logger.error('Error convirtiendo base64 a Buffer:', error);
    return null;
  }
};

/**
 * Convertir Buffer a base64 para enviar al frontend
 */
const convertirBufferABase64 = (buffer: Buffer | null): string | null => {
  if (!buffer) {
    return null;
  }
  
  try {
    return `data:image/jpeg;base64,${buffer.toString('base64')}`;
  } catch (error) {
    logger.error('Error convirtiendo Buffer a base64:', error);
    return null;
  }
};

/**
 * Preparar un socio para respuesta API (convertir foto Buffer a base64)
 */
const prepararSocioParaRespuesta = (socio: any) => {
  return {
    ...socio,
    foto: socio.foto ? convertirBufferABase64(socio.foto) : null,
  };
};

// ============================================
// CONTROLADORES - SOCIOS
// ============================================

/**
 * Obtener todos los socios con paginación y búsqueda optimizada
 * Query params: page, limit, search, estado, ubicacion_id
 * Búsqueda por: codigo_socio, cedula, nombre, apellido, telefono
 */
export const obtenerSocios = async (req: Request, res: Response): Promise<void> => {
  try {
    // Para imprimir se traen todos los del filtro, no sólo la página en pantalla
    const paraImprimir = req.query.impresion === '1' || req.query.impresion === 'true';
    const page = paraImprimir ? 1 : parseInt(req.query.page as string, 10) || 1;
    const limit = paraImprimir ? 20000 : Math.min(parseInt(req.query.limit as string, 10) || 20, 500);
    const search = (req.query.search as string) || '';
    const estado = req.query.estado as string | undefined;
    const ubicacionId = req.query.ubicacion_id ? parseInt(req.query.ubicacion_id as string, 10) : undefined;
    const soloDelegados = req.query.es_delegado === '1' || req.query.es_delegado === 'true';
    const soloTrabajadoresTriunfo =
      req.query.es_trabajador_triunfo === '1' || req.query.es_trabajador_triunfo === 'true';

    const skip = (page - 1) * limit;

    // Construir filtros dinámicamente
    const where: any = {};

    // Búsqueda por expediente, cédula, nombre o apellido. Se resuelve aparte
    // porque ignora los acentos, que Prisma no sabe comparar (ver
    // `busquedaSociosService`).
    if (search) {
      where.id = { in: await idsSociosPorTexto(prisma, search) };
    }

    // Filtro por estado
    if (estado) {
      where.estado = estado;
    }

    // Filtro por ubicación
    if (ubicacionId) {
      where.ubicacion_id = ubicacionId;
    }

    if (soloDelegados) {
      where.es_delegado = true;
    }

    if (soloTrabajadoresTriunfo) {
      where.es_trabajador_triunfo = true;
    }

    // El listado impreso sólo lleva datos de texto: sin la foto, miles de
    // socios caben en una respuesta liviana
    if (paraImprimir) {
      const socios = await prisma.socio.findMany({
        where,
        select: {
          id: true,
          codigo_socio: true,
          cedula: true,
          nombre: true,
          apellido: true,
          telefono: true,
          fecha_inscripcion: true,
          estado: true,
          es_delegado: true,
          es_trabajador_triunfo: true,
          suspendido_desde: true,
          suspendido_hasta: true,
          ubicacion_id: true,
          ubicacion: { select: { id: true, codigo: true, nombre: true, direccion: true } },
        },
        orderBy: [{ apellido: 'asc' }, { nombre: 'asc' }],
      });
      res.json({
        success: true,
        data: socios,
        meta: { page: 1, limit: socios.length, total: socios.length, totalPages: 1 },
      });
      return;
    }

    // Obtener socios y conteo total
    const [socios, total] = await Promise.all([
      prisma.socio.findMany({
        where,
        skip,
        take: limit,
        include: {
          ubicacion: {
            select: {
              id: true,
              codigo: true,
              nombre: true,
              direccion: true,
            },
          },
          // Expediente de trabajador vigente de la misma persona (fase 2)
          persona: {
            select: {
              trabajadores: {
                where: { estado: { not: 'retirado' } },
                take: 1,
                select: {
                  codigo_trabajador: true,
                  ferias: { where: { fecha_fin: null }, select: { feria: { select: { codigo: true, nombre: true, direccion: true } } } },
                },
              },
            },
          },
          _count: {
            select: {
              beneficiarios: true,
              cuentas_ahorro: true,
              prestamos: true,
            },
          },
        },
        orderBy: [
          { estado: 'asc' }, // activo primero
          { apellido: 'asc' },
          { nombre: 'asc' },
        ],
      }),
      prisma.socio.count({ where }),
    ]);

    const totalPages = Math.ceil(total / limit);

    res.json({
      success: true,
      data: socios.map(({ persona, ...socio }) => {
        const trabajador = persona?.trabajadores[0];
        return {
          ...prepararSocioParaRespuesta(socio),
          // Si también es trabajador de feria: sale del expediente, no de `es_trabajador`
          trabajador: trabajador
            ? {
                codigo: trabajador.codigo_trabajador,
                feria: trabajador.ferias[0] ? etiquetaFeria(trabajador.ferias[0].feria) : null,
              }
            : null,
        };
      }),
      meta: {
        page,
        limit,
        total,
        totalPages,
      },
    });
  } catch (error) {
    logger.error('Error al obtener socios:', error);
    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Error al obtener socios',
      },
    });
  }
};

/**
 * Obtener un socio por ID
 */
export const obtenerSocioPorId = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;

    if (!id) {
      res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_ID',
          message: 'ID inválido',
        },
      });
      return;
    }

    const socioId = parseInt(id, 10);

    const socio = await prisma.socio.findUnique({
      where: { id: socioId },
      include: {
        ubicacion: true,
        beneficiarios: {
          where: { estado: { not: 'retirado' } },
          orderBy: { created_at: 'asc' },
        },
        cuentas_ahorro: {
          include: {
            tipo_cuenta: true,
          },
        },
        _count: {
          select: {
            prestamos: true,
            prestamos_como_fiador: true,
          },
        },
      },
    });

    if (!socio) {
      res.status(404).json({
        success: false,
        error: {
          code: 'SOCIO_NOT_FOUND',
          message: 'Socio no encontrado',
        },
      });
      return;
    }

    // Pedido del 15/10: los beneficiarios de funeraria y los de salud no son
    // los mismos. Confirmado el 23/10: mostrarlos clasificados por servicio y
    // por estado del acuerdo (activo / suspendido); los retirados no van aquí.
    const conAcuerdos = await prisma.beneficiario.findMany({
      where: { socio_id: socioId, estado: { not: 'retirado' } },
      orderBy: [{ apellido: 'asc' }, { nombre: 'asc' }],
      select: {
        id: true,
        cedula: true,
        nombre: true,
        apellido: true,
        parentesco: true,
        acuerdos_funeraria: { where: { estado: { not: 'retirado' } }, select: { estado: true } },
        acuerdos_salud: { where: { estado: { not: 'retirado' } }, select: { estado: true } },
        // En funeraria los beneficiarios están en el acuerdo por su renglón en
        // acuerdo_funeraria_beneficiarios (pueden ser varios acuerdos);
        // `acuerdos_funeraria` es solo el del titular (observación del 07/11)
        membresias_funeraria: {
          where: { fecha_retiro: null, acuerdo: { estado: { not: 'retirado' } } },
          select: { acuerdo: { select: { estado: true } } },
        },
      },
    });
    /** Estados de los acuerdos en que figura la persona, por servicio */
    const acuerdosDe = (b: (typeof conAcuerdos)[number], servicio: 'funeraria' | 'salud') => {
      if (servicio === 'salud') return b.acuerdos_salud.map((a) => a.estado);
      return [...b.acuerdos_funeraria.map((a) => a.estado), ...b.membresias_funeraria.map((m) => m.acuerdo.estado)];
    };
    const agrupar = (servicio: 'funeraria' | 'salud') => {
      const lista = conAcuerdos
        .filter((b) => acuerdosDe(b, servicio).length > 0)
        .map((b) => ({
          id: b.id,
          cedula: b.cedula,
          nombre: `${b.apellido}, ${b.nombre}`,
          parentesco: b.parentesco,
          // Con un acuerdo activo ya tiene el servicio
          estado: acuerdosDe(b, servicio).some((e) => e === 'activo') ? 'activo' : 'suspendido',
        }));
      return {
        total: lista.length,
        activos: lista.filter((b) => b.estado === 'activo').length,
        suspendidos: lista.filter((b) => b.estado === 'suspendido').length,
        lista,
      };
    };

    // Retirado: fecha y motivo para la ficha (16/11). Del historial, o de lo
    // que la migracion dejo en las notas si vino retirado del sistema viejo
    const retiro =
      socio.estado === 'retirado'
        ? datosDeRetiro(
            await prisma.historialEstadoSocio.findFirst({
              where: { socio_id: socioId, estado_nuevo: 'retirado' },
              orderBy: { fecha: 'desc' },
              select: { motivo: true, fecha: true },
            }),
            socio.notas
          )
        : null;

    res.json({
      success: true,
      data: {
        ...prepararSocioParaRespuesta(socio),
        beneficiarios_por_servicio: { funeraria: agrupar('funeraria'), salud: agrupar('salud') },
        retiro,
      },
    });
  } catch (error) {
    logger.error('Error al obtener socio:', error);
    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Error al obtener socio',
      },
    });
  }
};

/**
 * Buscar socio(s) por cédula
 * GET /api/socios/buscar/:cedula
 * NOTA: Retorna array porque una cédula puede tener múltiples expedientes
 */
export const buscarSocioPorCedula = async (req: Request, res: Response): Promise<void> => {
  try {
    const { cedula } = req.params;

    if (!cedula) {
      res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_CEDULA',
          message: 'Cédula inválida',
        },
      });
      return;
    }

    // Buscar TODOS los socios con esta cédula (pueden haber múltiples expedientes)
    const socios = await prisma.socio.findMany({
      where: { cedula },
      orderBy: [
        { estado: 'asc' }, // Activos primero
        { codigo_socio: 'asc' }, // Luego por expediente
      ],
      include: {
        ubicacion: {
          select: {
            codigo: true,
            nombre: true,
            direccion: true,
          },
        },
        cuentas_ahorro: {
          where: { estado: true },
          include: {
            tipo_cuenta: {
              select: {
                nombre: true,
              },
            },
          },
        },
      },
    });

    if (socios.length === 0) {
      res.status(404).json({
        success: false,
        error: {
          code: 'SOCIO_NOT_FOUND',
          message: 'Socio no encontrado',
        },
      });
      return;
    }

    // Retornar todos los socios encontrados
    // El frontend decidirá qué hacer si hay múltiples expedientes
    res.status(200).json({
      success: true,
      data: socios,
      meta: {
        total: socios.length,
        multipleExpedientes: socios.length > 1,
      },
    });
  } catch (error) {
    logger.error('Error al buscar socio por cédula:', error);
    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Error al buscar socio',
      },
    });
  }
};

/**
 * Crear un nuevo socio
 */
export const crearSocio = async (req: Request, res: Response): Promise<void> => {
  try {
    const validacion = crearSocioSchema.safeParse(req.body);

    if (!validacion.success) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Datos inválidos',
          details: validacion.error.errors,
        },
      });
      return;
    }

    const datos = validacion.data;

    // Validar y normalizar la cédula antes de cualquier consulta
    const { cedula, error: errorCedula } = revisarCedula(datos.cedula);
    if (errorCedula) {
      res.status(400).json({
        success: false,
        error: { code: 'CEDULA_INVALIDA', message: errorCedula },
      });
      return;
    }
    datos.cedula = cedula;

    // Los nombres tienen que ser los de la cédula en el CNE (04/12)
    const nombresMalos = await nombresNoCoincidenConCne(cedula, datos.nombre, datos.apellido);
    if (nombresMalos) {
      res.status(400).json({ success: false, error: { code: 'NOMBRES_NO_SON_DEL_CNE', message: nombresMalos } });
      return;
    }

    // Validar código de socio único
    const codigoExistente = await prisma.socio.findUnique({
      where: { codigo_socio: datos.codigo_socio },
    });

    if (codigoExistente) {
      // El nuevo socio sale en una ventana con este texto: se dice de quién
      // es, para que la oficina sepa si es la misma persona o un error (20/11)
      res.status(400).json({
        success: false,
        error: {
          code: 'CODIGO_DUPLICADO',
          message:
            `El expediente ${datos.codigo_socio} ya está registrado a nombre de ` +
            `${codigoExistente.apellido}, ${codigoExistente.nombre} ` +
            `(C.I. ${codigoExistente.cedula}, ${codigoExistente.estado}).`,
        },
      });
      return;
    }

    // El sector del particular o la feria del socio de feria
    const ubicacion = await prisma.ubicacion.findUnique({
      where: { id: datos.ubicacion_id },
    });

    if (!ubicacion) {
      res.status(400).json({
        success: false,
        error: {
          code: 'UBICACION_NOT_FOUND',
          message: 'Ubicación no encontrada',
        },
      });
      return;
    }

    // Convertir foto de base64 a Buffer si se proporciona
    const fotoBuffer = datos.foto ? convertirBase64ABuffer(datos.foto) : null;

    // Socio y persona en la misma transacción (fase 2). La persona se busca por
    // cédula y se reutiliza; si esa cédula es de alguien con otro nombre no se
    // vincula y se avisa en la respuesta
    const { socio, vinculo } = await prisma.$transaction(async (tx) => {
      // Varios expedientes por cédula, pero uno solo en un sector y uno solo en una feria
      await verificarCupoPorCedula(tx, { cedula, tipo: ubicacion.tipo });

      const creado = await tx.socio.create({
        data: {
          codigo_socio: datos.codigo_socio,
          cedula: datos.cedula,
          nombre: datos.nombre,
          apellido: datos.apellido,
          sexo: datos.sexo,
          fecha_nacimiento: datos.fecha_nacimiento ? new Date(datos.fecha_nacimiento) : null,
          direccion: datos.direccion,
          telefono: datos.telefono,
          email: datos.email || null,
          fecha_inscripcion: new Date(datos.fecha_inscripcion),
          ubicacion_id: datos.ubicacion_id,
          autorizado_nombre: datos.autorizado_nombre,
          autorizado_cedula: datos.autorizado_cedula || null,
          notas: datos.notas,
          foto_url: datos.foto_url,
          foto: fotoBuffer,
          es_delegado: datos.es_delegado || false,
          es_trabajador_triunfo: datos.es_trabajador_triunfo || false,
          fecha_ingreso_trabajo:
            datos.es_trabajador_triunfo && datos.fecha_ingreso_trabajo ? new Date(datos.fecha_ingreso_trabajo) : null,
        },
        include: {
          ubicacion: true,
        },
      });

      const vinculo = await vincularPersonaDeSocio(tx, creado, req.user?.userId);
      const socio = { ...creado, persona_id: vinculo.persona_id };

      await registrarAuditoria(tx, {
        req,
        accion: 'CREAR',
        modulo: 'socios',
        registro_id: socio.id,
        despues: socio,
      });

      return { socio, vinculo };
    });

    // Se avisa, no se bloquea: la cédula ya es de otra persona
    const advertencias = vinculo.conflicto ? [vinculo.conflicto] : [];

    logger.info(`Socio creado: ${socio.codigo_socio} - ${socio.nombre} ${socio.apellido}`);

    res.status(201).json({
      success: true,
      data: prepararSocioParaRespuesta(socio),
      ...(advertencias.length > 0 ? { advertencias } : {}),
    });
  } catch (error) {
    responderError(res, error, 'Error al crear socio');
  }
};

/**
 * Actualizar un socio
 */
export const actualizarSocio = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;

    if (!id) {
      res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_ID',
          message: 'ID inválido',
        },
      });
      return;
    }

    const socioId = parseInt(id, 10);

    const validacion = actualizarSocioSchema.safeParse(req.body);

    if (!validacion.success) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Datos inválidos',
          details: validacion.error.errors,
        },
      });
      return;
    }

    const datos = validacion.data;

    // Verificar que el socio existe
    const socioExistente = await prisma.socio.findUnique({
      where: { id: socioId },
    });

    if (!socioExistente) {
      res.status(404).json({
        success: false,
        error: {
          code: 'SOCIO_NOT_FOUND',
          message: 'Socio no encontrado',
        },
      });
      return;
    }

    // La cédula solo se valida SI CAMBIA. Hay 215 registros heredados de la
    // migración con cédulas inválidas (placeholders TEMP######, valores fuera de
    // rango); exigirles formato válido impediría editarles el teléfono o la feria.
    if (datos.cedula !== undefined) {
      // Se compara el valor CRUDO contra el guardado: si el formulario devuelve
      // el mismo texto que cargó, no hay edición de cédula aunque el valor
      // almacenado no supere la validación actual.
      const cambia = datos.cedula !== socioExistente.cedula;

      if (cambia) {
        const { cedula, error: errorCedula } = revisarCedula(datos.cedula);

        if (errorCedula) {
          res.status(400).json({
            success: false,
            error: { code: 'CEDULA_INVALIDA', message: errorCedula },
          });
          return;
        }

        datos.cedula = cedula;
      } else {
        // Sin cambio real: se conserva el valor existente tal cual está guardado
        datos.cedula = socioExistente.cedula;
      }
    }

    // Con otra cédula, o con otros nombres, los nombres tienen que ser los de
    // la cédula en el CNE (04/12). Si no cambia nada de eso no se consulta:
    // los registros migrados se siguen pudiendo editar (teléfono, feria...).
    const cedulaFinal = datos.cedula ?? socioExistente.cedula;
    const nombreFinal = datos.nombre ?? socioExistente.nombre;
    const apellidoFinal = datos.apellido ?? socioExistente.apellido;
    if (
      cedulaFinal !== socioExistente.cedula ||
      nombreFinal !== socioExistente.nombre ||
      apellidoFinal !== socioExistente.apellido
    ) {
      const nombresMalos = await nombresNoCoincidenConCne(cedulaFinal, nombreFinal, apellidoFinal);
      if (nombresMalos) {
        res.status(400).json({ success: false, error: { code: 'NOMBRES_NO_SON_DEL_CNE', message: nombresMalos } });
        return;
      }
    }

    // El email se valida SOLO SI CAMBIA, por lo mismo que la cedula: hay 68
    // correos heredados de la migracion con formato invalido, y exigirselos
    // impedia editarle el telefono o la feria a esos socios.
    if (datos.email && datos.email !== socioExistente.email) {
      const formatoEmail = z.string().email().safeParse(datos.email);
      if (!formatoEmail.success) {
        res.status(400).json({
          success: false,
          error: { code: 'EMAIL_INVALIDO', message: 'Email inválido' },
        });
        return;
      }
    }

    // Validar código de socio único si se está cambiando
    if (datos.codigo_socio && datos.codigo_socio !== socioExistente.codigo_socio) {
      const codigoExistente = await prisma.socio.findUnique({
        where: { codigo_socio: datos.codigo_socio },
      });

      if (codigoExistente) {
        res.status(400).json({
          success: false,
          error: {
            code: 'CODIGO_DUPLICADO',
            message:
              `El expediente ${datos.codigo_socio} ya está registrado a nombre de ` +
              `${codigoExistente.apellido}, ${codigoExistente.nombre} ` +
              `(C.I. ${codigoExistente.cedula}, ${codigoExistente.estado}).`,
          },
        });
        return;
      }
    }

    // Validar ubicación si se proporciona
    let nuevaUbicacion: { tipo: TipoUbicacion } | null = null;
    if (datos.ubicacion_id) {
      nuevaUbicacion = await prisma.ubicacion.findUnique({
        where: { id: datos.ubicacion_id },
      });

      if (!nuevaUbicacion) {
        res.status(400).json({
          success: false,
          error: {
            code: 'UBICACION_NOT_FOUND',
            message: 'Ubicación no encontrada',
          },
        });
        return;
      }
    }

    // Pasar a una feria le quita el ahorro: si tiene una cuenta abierta, primero se cierra
    const ubicacionAnterior = socioExistente.ubicacion_id
      ? await prisma.ubicacion.findUnique({ where: { id: socioExistente.ubicacion_id }, select: { tipo: true } })
      : null;
    const cambiaUbicacion = nuevaUbicacion !== null && datos.ubicacion_id !== socioExistente.ubicacion_id;
    if (cambiaUbicacion && nuevaUbicacion!.tipo === 'feria' && tipoEfectivo(ubicacionAnterior) !== 'feria') {
      const cuentas = await prisma.cuentaAhorro.count({ where: { socio_id: socioId, estado: true } });
      if (cuentas > 0) {
        res.status(400).json({
          success: false,
          error: {
            code: 'TIENE_AHORRO',
            message:
              'El socio tiene cuenta de ahorro abierta y el de feria sólo tiene salud. ' +
              'Cierre la cuenta antes de pasarlo a una feria, o déjelo en un sector.',
          },
        });
        return;
      }
    }

    // Preparar datos de actualización
    const datosActualizacion: any = { ...datos };
    // El aval de retiro es sólo de los trabajadores del Triunfo, y se anota
    // cuándo se actualizó por última vez (04/12)
    if (datos.aval_retiro_usd !== undefined) {
      const trabajador = datos.es_trabajador_triunfo ?? socioExistente.es_trabajador_triunfo;
      if (!trabajador && datos.aval_retiro_usd > 0) {
        res.status(400).json({
          success: false,
          error: { code: 'NO_ES_TRABAJADOR', message: 'El aval de retiro es sólo de los trabajadores del Triunfo' },
        });
        return;
      }
      if (datos.aval_retiro_usd !== Number(socioExistente.aval_retiro_usd)) {
        datosActualizacion.aval_retiro_actualizado_at = new Date();
      } else {
        delete datosActualizacion.aval_retiro_usd;
      }
    }
    if (datos.fecha_nacimiento) {
      datosActualizacion.fecha_nacimiento = new Date(datos.fecha_nacimiento);
    }
    if (datos.fecha_inscripcion) {
      datosActualizacion.fecha_inscripcion = new Date(datos.fecha_inscripcion);
    }
    // La fecha de ingreso al trabajo es sólo del trabajador de El Triunfo: al
    // quitarle la marca se borra con ella
    const sigueTrabajador = datos.es_trabajador_triunfo ?? socioExistente.es_trabajador_triunfo;
    if (!sigueTrabajador) {
      datosActualizacion.fecha_ingreso_trabajo = null;
    } else if (datos.fecha_ingreso_trabajo !== undefined) {
      datosActualizacion.fecha_ingreso_trabajo = datos.fecha_ingreso_trabajo ? new Date(datos.fecha_ingreso_trabajo) : null;
    }
    if (datos.email === '') {
      datosActualizacion.email = null;
    }
    if (datos.autorizado_cedula === '') {
      datosActualizacion.autorizado_cedula = null;
    }
    // Convertir foto de base64 a Buffer si se proporciona
    if (datos.foto) {
      datosActualizacion.foto = convertirBase64ABuffer(datos.foto);
    }

    // Socio y persona en la misma transacción: los datos personales editados
    // pasan a la persona y a sus otros expedientes ahorristas
    const { socio, conflicto, familiaresFondoBaja } = await prisma.$transaction(async (tx) => {
      // Con otra cédula u otra ubicación puede quedar dos veces en un sector o en una feria
      const cambiaCedula = datos.cedula !== undefined && datos.cedula !== socioExistente.cedula;
      if (cambiaUbicacion || cambiaCedula) {
        await verificarCupoPorCedula(tx, {
          cedula: cambiaCedula ? datos.cedula! : socioExistente.cedula,
          tipo: nuevaUbicacion ? nuevaUbicacion.tipo : tipoEfectivo(ubicacionAnterior),
          // Con cédula nueva la persona vinculada deja de ser la que era
          personaId: cambiaCedula ? null : socioExistente.persona_id,
          excluirSocioId: socioId,
        });
      }

      const actualizado = await tx.socio.update({
        where: { id: socioId },
        data: datosActualizacion,
        include: {
          ubicacion: true,
        },
      });

      let personaId = actualizado.persona_id;
      let conflicto: string | null = null;
      if (actualizado.cedula !== socioExistente.cedula || personaId === null) {
        // Cédula corregida, o socio anterior a la fase 2: se vincula por cédula
        const vinculo = await vincularPersonaDeSocio(tx, actualizado, req.user?.userId);
        personaId = vinculo.persona_id;
        conflicto = vinculo.conflicto;
      } else {
        await propagarSocioAPersona(tx, actualizado);
      }

      const socio = { ...actualizado, persona_id: personaId };
      await registrarAuditoria(tx, {
        req,
        accion: 'ACTUALIZAR',
        modulo: 'socios',
        registro_id: socio.id,
        antes: socioExistente,
        despues: socio,
      });

      // Deja de ser trabajador de El Triunfo: sale del fondo completo, él y
      // los familiares que tenía cargados ahí. Antes salía el titular y la
      // lista de familiares quedaba en el fondo (observación del 20/11). Se
      // dan de baja como en el módulo del fondo, sin borrarlos, porque pueden
      // tener ayudas registradas. Sólo el fondo: funeraria y salud no cambian.
      let familiaresFondoBaja = 0;
      if (socioExistente.es_trabajador_triunfo && !actualizado.es_trabajador_triunfo) {
        const familiares = await tx.fondoBeneficiario.findMany({ where: { socio_id: socioId, activo: true } });
        if (familiares.length) {
          await tx.fondoBeneficiario.updateMany({
            where: { id: { in: familiares.map((f) => f.id) } },
            data: { activo: false },
          });
          for (const familiar of familiares) {
            await registrarAuditoria(tx, {
              req,
              accion: 'ELIMINAR',
              modulo: 'fondo_beneficiarios',
              registro_id: familiar.id,
              antes: familiar,
            });
          }
        }
        familiaresFondoBaja = familiares.length;
      }

      return { socio, conflicto, familiaresFondoBaja };
    });

    logger.info(`Socio actualizado: ${socio.codigo_socio} - ${socio.nombre} ${socio.apellido}`);

    res.json({
      success: true,
      data: prepararSocioParaRespuesta(socio),
      ...(conflicto ? { advertencias: [conflicto] } : {}),
      familiares_fondo_baja: familiaresFondoBaja,
    });
  } catch (error) {
    responderError(res, error, 'Error al actualizar socio');
  }
};

/**
 * Actualizar únicamente el código de programas sociales de un socio.
 * Endpoint dedicado y acotado a este único campo (usado desde el botón
 * "Sociales" del listado de Funeraria).
 * PATCH /api/socios/:id/codigo-social
 */
export const actualizarCodigoSocial = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;

    if (!id) {
      res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_ID',
          message: 'ID de socio inválido',
        },
      });
      return;
    }

    const socioId = parseInt(id, 10);
    const validacion = actualizarCodigoSocialSchema.safeParse(req.body);

    if (!validacion.success) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Datos inválidos',
          details: validacion.error.errors,
        },
      });
      return;
    }

    const socioExistente = await prisma.socio.findUnique({ where: { id: socioId } });

    if (!socioExistente) {
      res.status(404).json({
        success: false,
        error: {
          code: 'SOCIO_NOT_FOUND',
          message: 'Socio no encontrado',
        },
      });
      return;
    }

    const codigoSocial = validacion.data.codigo_social || null;

    const socio = await prisma.$transaction(async (tx) => {
      const socio = await tx.socio.update({
        where: { id: socioId },
        data: { codigo_social: codigoSocial },
      });

      await registrarAuditoria(tx, {
        req,
        accion: 'ACTUALIZAR_COD_SOCIAL',
        modulo: 'socios',
        registro_id: socio.id,
        antes: { codigo_social: socioExistente.codigo_social },
        despues: { codigo_social: socio.codigo_social },
      });

      return socio;
    });

    logger.info(`Código social actualizado: ${socio.codigo_socio} - ${socio.nombre} ${socio.apellido}`);

    res.json({
      success: true,
      data: socio,
    });
  } catch (error) {
    logger.error('Error al actualizar código social:', error);
    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Error al actualizar código social',
      },
    });
  }
};

/**
 * Marcar a un socio como trabajador de El Triunfo.
 * Acuerdo con la cooperativa (29/12/2026): cualquier cajero puede marcarlo;
 * quitar la marca y cargar los montos del trabajador queda para el admin.
 * Idempotente: si ya estaba marcado devuelve el socio sin cambios.
 * PATCH /api/socios/:id/trabajador-triunfo
 */
export const marcarTrabajadorTriunfo = async (req: Request, res: Response): Promise<void> => {
  try {
    const socioId = parseInt(req.params.id ?? '', 10);

    if (!Number.isInteger(socioId) || socioId <= 0) {
      res.status(400).json({
        success: false,
        error: { code: 'INVALID_ID', message: 'ID de socio inválido' },
      });
      return;
    }

    const socioExistente = await prisma.socio.findUnique({ where: { id: socioId } });

    if (!socioExistente) {
      res.status(404).json({
        success: false,
        error: { code: 'SOCIO_NOT_FOUND', message: 'Socio no encontrado' },
      });
      return;
    }

    if (socioExistente.estado === 'retirado') {
      res.status(400).json({
        success: false,
        error: {
          code: 'SOCIO_RETIRADO',
          message: 'No se puede marcar como trabajador a un socio retirado',
        },
      });
      return;
    }

    if (socioExistente.es_trabajador_triunfo) {
      res.json({ success: true, data: socioExistente });
      return;
    }

    const socio = await prisma.$transaction(async (tx) => {
      const socio = await tx.socio.update({
        where: { id: socioId },
        data: { es_trabajador_triunfo: true },
      });

      await registrarAuditoria(tx, {
        req,
        accion: 'MARCAR_TRABAJADOR',
        modulo: 'socios',
        registro_id: socio.id,
        antes: { es_trabajador_triunfo: false },
        despues: { es_trabajador_triunfo: true },
      });

      return socio;
    });

    logger.info(`Socio marcado como trabajador de El Triunfo: ${socio.codigo_socio} - ${socio.nombre} ${socio.apellido}`);

    res.json({ success: true, data: socio });
  } catch (error) {
    logger.error('Error al marcar socio como trabajador:', error);
    res.status(500).json({
      success: false,
      error: { code: 'INTERNAL_ERROR', message: 'Error al marcar socio como trabajador' },
    });
  }
};

/**
 * Retirar un socio con fecha y motivo
 */
export const retirarSocio = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;

    if (!id) {
      res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_ID',
          message: 'ID inválido',
        },
      });
      return;
    }

    const socioId = parseInt(id, 10);
    const datos = retiroSocioSchema.parse(req.body);

    const socio = await prisma.socio.findUnique({ where: { id: socioId } });

    if (!socio) {
      res.status(404).json({
        success: false,
        error: {
          code: 'SOCIO_NOT_FOUND',
          message: 'Socio no encontrado',
        },
      });
      return;
    }

    if (socio.estado === 'retirado') {
      res.status(400).json({
        success: false,
        error: {
          code: 'SOCIO_YA_RETIRADO',
          message: 'El socio ya está retirado',
        },
      });
      return;
    }

    const prestamosActivos = await prisma.prestamo.count({
      where: {
        socio_id: socioId,
        estado: { in: ['activo', 'moroso'] },
      },
    });

    if (prestamosActivos > 0) {
      res.status(400).json({
        success: false,
        error: {
          code: 'TIENE_PRESTAMOS_ACTIVOS',
          message: `El socio tiene ${prestamosActivos} préstamo(s) activo(s)`,
        },
      });
      return;
    }

    const porInasistencia = datos.motivo_retiro === 'Inasistencia a asambleas';

    const cuentasConSaldo = await prisma.cuentaAhorro.count({
      where: {
        socio_id: socioId,
        OR: [{ saldo_bs: { gt: 0 } }, { saldo_usd: { gt: 0 } }],
      },
    });

    // Por inasistencia se retira igual: se le descuenta la multa y el resto del
    // ahorro se le devuelve después (confirmado el 23/10)
    if (cuentasConSaldo > 0 && !porInasistencia) {
      res.status(400).json({
        success: false,
        error: {
          code: 'TIENE_SALDO',
          message: `El socio tiene ${cuentasConSaldo} cuenta(s) con saldo`,
        },
      });
      return;
    }

    // El retiro queda en el historial de estados, no en las notas del socio:
    // la cooperativa pidio que Notas lleve solo lo que escribe la oficina (07/11)

    const multasDescontadas: { ano: number; cuenta: string }[] = [];
    const multasPendientes: number[] = [];

    const socioActualizado = await prisma.$transaction(async (tx) => {
      // La multa que deba se paga con su ahorro antes de retirarlo, si alcanza
      if (porInasistencia && datos.descontar_multa) {
        for (const ano of await anosAdeudados(tx, socioId)) {
          const monto = await montoMultaVigente();
          const cuentas = await tx.cuentaAhorro.findMany({
            where: { socio_id: socioId, estado: true },
            orderBy: { saldo_usd: 'desc' },
            select: { id: true, numero_cuenta: true, saldo_usd: true, monto_bloqueado_usd: true },
          });
          const cuenta = cuentas.find((c) => Number(c.saldo_usd) - Number(c.monto_bloqueado_usd) >= monto);
          if (monto > 0 && cuenta) {
            await cobrarMulta(tx, {
              socioId,
              ano,
              formaPago: 'ahorro',
              cuentaAhorroId: cuenta.id,
              usuarioId: req.user!.userId,
              observacion: 'Descontada del ahorro al retirarlo por inasistencia',
            });
            multasDescontadas.push({ ano, cuenta: cuenta.numero_cuenta });
          } else {
            multasPendientes.push(ano);
          }
        }
      }

      const socioActualizado = await tx.socio.update({
        where: { id: socioId },
        data: {
          estado: 'retirado',
        },
      });

      // En el historial queda el motivo: reactivarlo después depende de él
      await tx.historialEstadoSocio.create({
        data: {
          socio_id: socio.id,
          estado_anterior: socio.estado,
          estado_nuevo: 'retirado',
          motivo: `Retiro: ${datos.motivo_retiro} (fecha ${datos.fecha_retiro})`,
          origen: 'manual',
          usuario_id: req.user!.userId,
        },
      });

      await registrarAuditoria(tx, {
        req,
        accion: 'RETIRAR',
        modulo: 'socios',
        registro_id: socio.id,
        antes: socio,
        despues: socioActualizado,
      });

      return socioActualizado;
    });

    logger.info(`Socio retirado: ${socio.codigo_socio} - ${socio.nombre} ${socio.apellido}`);

    const advertencias = [
      ...multasDescontadas.map((m) => `Se descontó la multa de ${m.ano} de la cuenta ${m.cuenta}.`),
      ...(multasPendientes.length > 0
        ? [`Queda pendiente la multa de ${multasPendientes.join(', ')}: el ahorro no alcanzó o el monto no está configurado.`]
        : []),
      ...(porInasistencia && cuentasConSaldo > 0 ? ['Tiene ahorro por devolver.'] : []),
    ];

    res.json({
      success: true,
      data: prepararSocioParaRespuesta(socioActualizado),
      ...(advertencias.length > 0 ? { advertencias } : {}),
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: error.errors[0]?.message ?? 'Datos inválidos' },
      });
      return;
    }
    responderError(res, error, 'Error al retirar socio');
  }
};

const reactivarRetiradoSchema = z.object({
  motivo: z.string().trim().min(10, 'Explique por qué se reactiva (al menos 10 caracteres)').max(1000),
});

/**
 * POST /api/socios/:id/reactivar-retirado
 *
 * Pedido de la cooperativa el 15/10: el socio que falta dos años seguidos a la
 * asamblea se puede retirar, pero a veces llega con motivos y quiere seguir.
 * Quien esté en la oficina evalúa y, si lo convence, lo reactiva. Por la
 * seguridad de los datos lo hace sólo el administrador (`reactivar_retirado`).
 *
 * No se reactiva a un fallecido, y el socio vuelve a ocupar su sector o feria:
 * si mientras tanto la cédula quedó en otro expediente del mismo tipo, se avisa.
 */
export const reactivarSocioRetirado = async (req: Request, res: Response): Promise<void> => {
  try {
    const socioId = parseInt(String(req.params.id), 10);
    if (isNaN(socioId)) {
      res.status(400).json({ success: false, error: { code: 'INVALID_ID', message: 'ID inválido' } });
      return;
    }
    const { motivo } = reactivarRetiradoSchema.parse(req.body);

    const socio = await prisma.socio.findUnique({
      where: { id: socioId },
      include: { ubicacion: { select: { tipo: true } } },
    });
    if (!socio) {
      res.status(404).json({ success: false, error: { code: 'SOCIO_NOT_FOUND', message: 'Socio no encontrado' } });
      return;
    }
    if (socio.estado !== 'retirado') {
      res.status(400).json({
        success: false,
        error: { code: 'NO_RETIRADO', message: `El socio ${socio.codigo_socio} está ${socio.estado}, no retirado` },
      });
      return;
    }

    const ultimoRetiro = await prisma.historialEstadoSocio.findFirst({
      where: { socio_id: socioId, estado_nuevo: 'retirado' },
      orderBy: { fecha: 'desc' },
      select: { motivo: true },
    });
    const textoRetiro = `${ultimoRetiro?.motivo ?? ''} ${socio.notas ?? ''}`;
    if (/fallecimiento/i.test(textoRetiro)) {
      res.status(400).json({
        success: false,
        error: { code: 'FALLECIDO', message: 'El socio fue retirado por fallecimiento y no se reactiva' },
      });
      return;
    }

    // Confirmado el 23/10: antes de volver paga la multa del año que no asistió.
    // Las semanas atrasadas no se exigen: se le da holgura para ponerse al día.
    const multasPendientes = await anosAdeudados(prisma, socioId);
    if (multasPendientes.length > 0) {
      res.status(400).json({
        success: false,
        error: {
          code: 'MULTA_PENDIENTE',
          message:
            `Antes de reactivarlo debe pagar la multa por inasistencia de ${multasPendientes.join(', ')}. ` +
            'Se cobra en Multas.',
        },
      });
      return;
    }

    const actualizado = await prisma.$transaction(async (tx) => {
      // Vuelve a su sector o feria: no puede quedar dos veces en el mismo tipo
      await verificarCupoPorCedula(tx, {
        cedula: socio.cedula,
        tipo: tipoEfectivo(socio.ubicacion),
        personaId: socio.persona_id,
        excluirSocioId: socio.id,
      });

      const guardado = await tx.socio.update({
        where: { id: socioId },
        data: {
          estado: 'activo',
          suspendido_desde: null,
          suspendido_hasta: null,
          // La reactivacion queda en el historial de estados, no en las notas
        },
      });

      await tx.historialEstadoSocio.create({
        data: {
          socio_id: socioId,
          estado_anterior: 'retirado',
          estado_nuevo: 'activo',
          motivo: `Reactivado por la oficina: ${motivo}`,
          origen: 'manual',
          usuario_id: req.user!.userId,
        },
      });

      await registrarAuditoria(tx, {
        req,
        accion: 'reactivar_retirado',
        modulo: 'socios',
        registro_id: socioId,
        antes: { estado: 'retirado', retiro: ultimoRetiro?.motivo ?? null },
        despues: { estado: 'activo', motivo },
      });

      return guardado;
    });

    logger.info(`Socio reactivado desde retirado: ${socio.codigo_socio}`);
    res.json({ success: true, data: prepararSocioParaRespuesta(actualizado) });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: error.errors[0]?.message ?? 'Datos inválidos' },
      });
      return;
    }
    responderError(res, error, 'Error al reactivar el socio');
  }
};

/**
 * Buscar socio por número de expediente (código de socio) exacto
 * GET /api/socios/expediente/:codigo
 */
export const buscarSocioPorExpediente = async (req: Request, res: Response): Promise<void> => {
  try {
    const { codigo } = req.params;

    if (!codigo) {
      res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_EXPEDIENTE',
          message: 'Número de expediente inválido',
        },
      });
      return;
    }

    const socio = await prisma.socio.findUnique({
      where: { codigo_socio: codigo },
      include: {
        ubicacion: { select: { codigo: true, nombre: true, direccion: true } },
      },
    });

    if (!socio) {
      res.status(404).json({
        success: false,
        error: {
          code: 'SOCIO_NOT_FOUND',
          message: `No se encontró ningún socio con el expediente ${codigo}`,
        },
      });
      return;
    }

    res.json({
      success: true,
      data: socio,
    });
  } catch (error) {
    logger.error('Error al buscar socio por expediente:', error);
    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Error al buscar socio por expediente',
      },
    });
  }
};

// ============================================
// CONTROLADORES - BENEFICIARIOS
// ============================================

/**
 * Obtener beneficiarios de un socio
 */
export const obtenerBeneficiarios = async (req: Request, res: Response): Promise<void> => {
  try {
    const { socioId } = req.params;

    if (!socioId) {
      res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_ID',
          message: 'ID de socio inválido',
        },
      });
      return;
    }

    const id = parseInt(socioId, 10);
    const incluirRetirados = req.query.incluirRetirados === 'true';

    const beneficiarios = await prisma.beneficiario.findMany({
      where: {
        socio_id: id,
        ...(incluirRetirados ? {} : { estado: { not: 'retirado' } }),
      },
      orderBy: {
        created_at: 'asc',
      },
      include: {
        // Acuerdos de funeraria en que figura (una persona puede estar en
        // varios); los retirados también, para el historial del acuerdo
        membresias_funeraria: {
          select: { id: true, acuerdo_id: true, fecha_ingreso: true, fecha_retiro: true },
          orderBy: { id: 'asc' },
        },
      },
    });

    res.json({
      success: true,
      // acuerdo_funeraria_id / fecha_retiro_funeraria son obsoletos: no se envían
      data: beneficiarios.map(({ acuerdo_funeraria_id: _a, fecha_retiro_funeraria: _f, ...b }) => b),
    });
  } catch (error) {
    logger.error('Error al obtener beneficiarios:', error);
    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Error al obtener beneficiarios',
      },
    });
  }
};

/**
 * Agregar beneficiario a un socio
 */
export const agregarBeneficiario = async (req: Request, res: Response): Promise<void> => {
  try {
    const { socioId } = req.params;

    if (!socioId) {
      res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_ID',
          message: 'ID de socio inválido',
        },
      });
      return;
    }

    const id = parseInt(socioId, 10);

    const validacion = agregarBeneficiarioSchema.safeParse(req.body);

    if (!validacion.success) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Datos inválidos',
          details: validacion.error.errors,
        },
      });
      return;
    }

    const datos = validacion.data;

    // Verificar que el socio existe
    const socio = await prisma.socio.findUnique({
      where: { id },
      include: {
        _count: {
          select: {
            beneficiarios: true,
          },
        },
      },
    });

    if (!socio) {
      res.status(404).json({
        success: false,
        error: {
          code: 'SOCIO_NOT_FOUND',
          message: 'Socio no encontrado',
        },
      });
      return;
    }

    const noHabilitado = motivoNoHabilitado(socio, 'inscribir beneficiarios');
    if (noHabilitado) {
      res.status(400).json(RESPUESTA_NO_HABILITADO(noHabilitado));
      return;
    }

    // Acuerdo de funeraria al que se agrega: tiene que ser de este socio y estar vigente
    const acuerdoId = datos.acuerdo_funeraria_id ?? null;
    if (acuerdoId) {
      const acuerdo = await prisma.acuerdoFuneraria.findFirst({
        where: { id: acuerdoId, beneficiario: { socio_id: id } },
      });

      if (!acuerdo) {
        res.status(404).json({
          success: false,
          error: {
            code: 'ACUERDO_NOT_FOUND',
            message: 'El acuerdo de funeraria no existe o no pertenece a este socio',
          },
        });
        return;
      }
      if (acuerdo.estado === 'retirado') {
        res.status(400).json({
          success: false,
          error: { code: 'ACUERDO_RETIRADO', message: 'El acuerdo de funeraria está retirado: no se le pueden agregar beneficiarios' },
        });
        return;
      }
    }

    // El titular ya es el dueño del acuerdo: no puede ser su propio beneficiario
    if (!esPedidoDeMenor(datos.cedula) && datos.cedula === socio.cedula) {
      res.status(409).json({
        success: false,
        error: { code: 'TITULAR_COMO_BENEFICIARIO', message: 'Esa cédula es la del socio titular: ya forma parte del acuerdo como titular' },
      });
      return;
    }

    // La cédula es única POR EXPEDIENTE (no en toda la cooperativa): la misma
    // persona puede ser beneficiaria de otro socio. Antes se buscaba en todas
    // las fichas, incluso las retiradas, y por eso quien ya había estado
    // registrado alguna vez no se podía volver a registrar (pedido del 10/11).
    // "MENOR" no se busca: siempre es un menor nuevo que recibe su MENOR-N.
    const fichaExistente = esPedidoDeMenor(datos.cedula)
      ? null
      : await prisma.beneficiario.findUnique({ where: { socio_id_cedula: { socio_id: id, cedula: datos.cedula } } });

    if (fichaExistente) {
      if (esParentescoTitular(fichaExistente.parentesco)) {
        res.status(409).json({
          success: false,
          error: { code: 'TITULAR_COMO_BENEFICIARIO', message: 'Esa cédula es la del socio titular: ya forma parte del acuerdo como titular' },
        });
        return;
      }
      if (fichaExistente.estado === 'fallecido') {
        res.status(409).json({
          success: false,
          error: {
            code: 'BENEFICIARIO_FALLECIDO',
            message: `${fichaExistente.nombre} ${fichaExistente.apellido} (cédula ${fichaExistente.cedula}) está registrado como fallecido. Si fue un error, reviértalo desde el detalle del acuerdo.`,
          },
        });
        return;
      }
    }

    const yaVigenteAqui = fichaExistente && acuerdoId ? await membresiaVigente(prisma, acuerdoId, fichaExistente.id) : null;
    // Ya está en este acuerdo y activa: no hay nada que registrar
    if (fichaExistente && fichaExistente.estado === 'activo' && (acuerdoId ? yaVigenteAqui : true)) {
      res.status(409).json({
        success: false,
        error: {
          code: 'BENEFICIARIO_YA_EN_ACUERDO',
          message: acuerdoId
            ? `${fichaExistente.nombre} ${fichaExistente.apellido} ya es beneficiario de este acuerdo de funeraria`
            : `La cédula ${datos.cedula} ya está registrada como beneficiario de este socio`,
        },
      });
      return;
    }

    // Funeraria: el beneficiario debe tener hasta 75 años a su fecha de ingreso
    if (acuerdoId) {
      const fueraDeEdad = await motivoEdadBeneficiarioFuneraria(
        { nombre: datos.nombre, apellido: datos.apellido, fecha_nacimiento: new Date(datos.fecha_nacimiento) },
        new Date(datos.fecha_ingreso)
      );
      if (fueraDeEdad) {
        res.status(400).json({ success: false, error: { code: 'EDAD_BENEFICIARIO_EXCEDIDA', message: fueraDeEdad } });
        return;
      }
    }

    // Tope de 8 beneficiarios activos por acuerdo (9 personas con el titular).
    // Quien falleció o fue retirado libera su cupo; la fila "titular" no cuenta.
    if (acuerdoId && (await contarActivosEnAcuerdo(prisma, acuerdoId)) >= MAX_BENEFICIARIOS_FUNERARIA) {
      res.status(400).json({
        success: false,
        error: {
          code: 'LIMITE_BENEFICIARIOS',
          message: 'Un acuerdo no puede tener más de 8 beneficiarios activos (9 personas en total, incluyendo al titular)',
        },
      });
      return;
    }

    // Si la persona vuelve a quedar activa, ocupa cupo también en los otros
    // acuerdos en que siga figurando: ninguno puede pasarse del tope
    if (fichaExistente && fichaExistente.estado !== 'activo') {
      for (const m of await membresiasVigentesDe(prisma, fichaExistente.id)) {
        if (m.acuerdo_id === acuerdoId) continue;
        if ((await contarActivosEnAcuerdo(prisma, m.acuerdo_id)) >= MAX_BENEFICIARIOS_FUNERARIA) {
          res.status(400).json({
            success: false,
            error: {
              code: 'LIMITE_BENEFICIARIOS',
              message: `No se puede volver a registrar: también figura en el acuerdo de funeraria ${m.acuerdo.numero_acuerdo || `#${m.acuerdo_id}`}, que ya tiene 8 beneficiarios activos. Retírelo de ese acuerdo primero.`,
            },
          });
          return;
        }
      }
    }

    const fechaIngreso = new Date(datos.fecha_ingreso);
    const datosPersona = {
      nombre: datos.nombre,
      apellido: datos.apellido,
      fecha_nacimiento: new Date(datos.fecha_nacimiento),
      fecha_ingreso: fechaIngreso,
      parentesco: datos.parentesco,
      telefono: datos.telefono,
    };

    const { beneficiario, reingreso } = await prisma.$transaction(async (tx) => {
      // Quien ya estuvo registrado vuelve con la misma ficha (se conservan su
      // historial y sus acuerdos de salud) y los datos que se escribieron ahora
      const beneficiario = fichaExistente
        ? await tx.beneficiario.update({
            where: { id: fichaExistente.id },
            data: { ...datosPersona, estado: 'activo' },
          })
        : await tx.beneficiario.create({
            data: { socio_id: id, cedula: await cedulaParaGuardar(tx, id, datos.cedula), ...datosPersona },
          });

      if (acuerdoId) {
        await agregarAlAcuerdo(tx, acuerdoId, [beneficiario.id], fechaIngreso);
      }

      await registrarAuditoria(tx, {
        req,
        accion: fichaExistente ? 'ACTUALIZAR' : 'CREAR',
        modulo: 'beneficiarios',
        registro_id: beneficiario.id,
        antes: fichaExistente ?? undefined,
        despues: {
          ...beneficiario,
          ...(acuerdoId ? { acuerdo_funeraria_id: acuerdoId } : {}),
          ...(fichaExistente ? { motivo: 'Beneficiario registrado de nuevo (ya había estado registrado)' } : {}),
        },
      });

      return { beneficiario, reingreso: !!fichaExistente };
    });

    logger.info(
      `Beneficiario ${reingreso ? 'registrado de nuevo' : 'agregado'}: ${beneficiario.nombre} ${beneficiario.apellido} al socio ${socio.codigo_socio}` +
        (acuerdoId ? ` (acuerdo de funeraria ${acuerdoId})` : '')
    );

    res.status(201).json({
      success: true,
      data: { ...beneficiario, reingreso },
    });
  } catch (error) {
    logger.error('Error al agregar beneficiario:', error);
    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Error al agregar beneficiario',
      },
    });
  }
};

/**
 * Actualizar beneficiario
 */
export const actualizarBeneficiario = async (req: Request, res: Response): Promise<void> => {
  try {
    const { socioId, beneficiarioId } = req.params;

    if (!socioId || !beneficiarioId) {
      res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_ID',
          message: 'IDs inválidos',
        },
      });
      return;
    }

    const validacion = actualizarBeneficiarioSchema.safeParse(req.body);

    if (!validacion.success) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Datos inválidos',
          details: validacion.error.errors,
        },
      });
      return;
    }

    const datos = validacion.data;
    const id = parseInt(beneficiarioId, 10);

    // Verificar que el beneficiario existe y pertenece al socio
    const beneficiarioExistente = await prisma.beneficiario.findFirst({
      where: {
        id,
        socio_id: parseInt(socioId, 10),
      },
    });

    if (!beneficiarioExistente) {
      res.status(404).json({
        success: false,
        error: {
          code: 'BENEFICIARIO_NOT_FOUND',
          message: 'Beneficiario no encontrado',
        },
      });
      return;
    }

    // Los datos personales del socio titular (su fila "titular") se modifican
    // solo en el módulo de Socios, nunca desde Salud o Funeraria. Sí se permite
    // cambiar su estado (fallecido / revertir), que es de la persona.
    const esTitularFila = beneficiarioExistente.parentesco?.trim().toLowerCase() === 'titular';
    const camposPersonales = ['cedula', 'nombre', 'apellido', 'fecha_nacimiento', 'fecha_ingreso', 'parentesco', 'telefono'] as const;
    if (esTitularFila && camposPersonales.some((campo) => datos[campo] !== undefined)) {
      res.status(400).json({
        success: false,
        error: {
          code: 'TITULAR_NO_EDITABLE',
          message: 'Los datos del socio titular no se modifican aquí. Hazlo desde el módulo de Socios.',
        },
      });
      return;
    }

    // Cédula única dentro del expediente, igual que la base de datos ("MENOR"
    // recibe un MENOR-N propio). Otro expediente puede tener a la misma persona.
    if (datos.cedula && datos.cedula !== beneficiarioExistente.cedula && !esPedidoDeMenor(datos.cedula)) {
      const cedulaExistente = await prisma.beneficiario.findFirst({
        where: { socio_id: beneficiarioExistente.socio_id, cedula: datos.cedula, NOT: { id: beneficiarioExistente.id } },
      });

      if (cedulaExistente) {
        res.status(400).json({
          success: false,
          error: {
            code: 'CEDULA_DUPLICADA',
            message: `La cédula ${datos.cedula} ya está registrada como beneficiario de este socio`,
          },
        });
        return;
      }
    }

    // Reactivar (p. ej. revertir un "fallecido" marcado por error) vuelve a
    // ocupar cupo en CADA acuerdo de funeraria en que figura: ninguno puede
    // pasar de 8 activos. Si no está en funeraria (solo Salud), no se limita.
    const reactivando =
      datos.estado === 'activo' &&
      beneficiarioExistente.estado !== 'activo' &&
      !esParentescoTitular(beneficiarioExistente.parentesco);

    if (reactivando) {
      for (const m of await membresiasVigentesDe(prisma, beneficiarioExistente.id)) {
        if ((await contarActivosEnAcuerdo(prisma, m.acuerdo_id)) >= MAX_BENEFICIARIOS_FUNERARIA) {
          res.status(400).json({
            success: false,
            error: {
              code: 'LIMITE_BENEFICIARIOS',
              message: `No se puede reactivar: el acuerdo de funeraria ${m.acuerdo.numero_acuerdo || `#${m.acuerdo_id}`} ya tiene 8 beneficiarios activos (9 personas en total, incluyendo al titular)`,
              detalles: { acuerdo_id: m.acuerdo_id },
            },
          });
          return;
        }
      }

      // Salud también tiene tope de 8 por acuerdo (02/12). Código propio: el de
      // funeraria abre en pantalla la opción de crear otro acuerdo de funeraria
      const filasSalud = await prisma.acuerdoSalud.findMany({
        where: { beneficiario_id: beneficiarioExistente.id, estado: { not: 'retirado' }, numero_acuerdo: { not: null } },
        select: { numero_acuerdo: true },
      });
      for (const { numero_acuerdo } of filasSalud) {
        const activos = await contarActivosEnAcuerdoSalud(prisma, numero_acuerdo!);
        if (activos >= MAX_BENEFICIARIOS_SALUD) {
          res.status(400).json({
            success: false,
            error: { code: 'LIMITE_BENEFICIARIOS_SALUD', message: `No se puede reactivar. ${mensajeLimiteSalud(numero_acuerdo!, activos)}` },
          });
          return;
        }
      }
    }

    // Preparar datos de actualización
    const datosActualizacion: any = { ...datos };
    if (datos.fecha_nacimiento) {
      datosActualizacion.fecha_nacimiento = new Date(datos.fecha_nacimiento);
    }
    if (datos.fecha_ingreso) {
      datosActualizacion.fecha_ingreso = new Date(datos.fecha_ingreso);
    }
    if (datos.fecha_fallecimiento) {
      datosActualizacion.fecha_fallecimiento = new Date(datos.fecha_fallecimiento);
    }

    // Actualizar beneficiario
    const beneficiario = await prisma.$transaction(async (tx) => {
      if (esPedidoDeMenor(datos.cedula)) {
        // Si ya era un MENOR-N conserva su número; si no, recibe el siguiente
        datosActualizacion.cedula = /^MENOR-\d+$/.test(beneficiarioExistente.cedula)
          ? beneficiarioExistente.cedula
          : await cedulaParaGuardar(tx, beneficiarioExistente.socio_id, datos.cedula!);
      }

      const beneficiario = await tx.beneficiario.update({
        where: { id },
        data: datosActualizacion,
      });

      // Audit log
      await registrarAuditoria(tx, {
        req,
        accion: 'ACTUALIZAR',
        modulo: 'beneficiarios',
        registro_id: beneficiario.id,
        antes: beneficiarioExistente,
        despues: beneficiario,
      });

      return beneficiario;
    });

    logger.info(`Beneficiario actualizado: ${beneficiario.nombre} ${beneficiario.apellido}`);

    res.json({
      success: true,
      data: beneficiario,
    });
  } catch (error) {
    logger.error('Error al actualizar beneficiario:', error);
    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Error al actualizar beneficiario',
      },
    });
  }
};

/**
 * Eliminar beneficiario (soft delete)
 */
export const eliminarBeneficiario = async (req: Request, res: Response): Promise<void> => {
  try {
    const { socioId, beneficiarioId } = req.params;

    if (!socioId || !beneficiarioId) {
      res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_ID',
          message: 'IDs inválidos',
        },
      });
      return;
    }

    const id = parseInt(beneficiarioId, 10);

    // Verificar que el beneficiario existe y pertenece al socio
    const beneficiario = await prisma.beneficiario.findFirst({
      where: {
        id,
        socio_id: parseInt(socioId, 10),
      },
    });

    if (!beneficiario) {
      res.status(404).json({
        success: false,
        error: {
          code: 'BENEFICIARIO_NOT_FOUND',
          message: 'Beneficiario no encontrado',
        },
      });
      return;
    }

    // Validar que no tenga acuerdos activos
    const [acuerdosFunerariaActivos, acuerdosSaludActivos] = await Promise.all([
      prisma.acuerdoFuneraria.count({
        where: {
          beneficiario_id: id,
          estado: { in: ['activo', 'suspendido'] },
        },
      }),
      prisma.acuerdoSalud.count({
        where: {
          beneficiario_id: id,
          estado: { in: ['activo', 'suspendido'] },
        },
      }),
    ]);

    if (acuerdosFunerariaActivos > 0 || acuerdosSaludActivos > 0) {
      res.status(400).json({
        success: false,
        error: {
          code: 'TIENE_ACUERDOS_ACTIVOS',
          message: `El beneficiario tiene acuerdos activos (Funeraria: ${acuerdosFunerariaActivos}, Salud: ${acuerdosSaludActivos})`,
        },
      });
      return;
    }

    // Soft delete
    const beneficiarioActualizado = await prisma.$transaction(async (tx) => {
      const beneficiarioActualizado = await tx.beneficiario.update({
        where: { id },
        data: {
          estado: 'retirado',
        },
      });

      // Audit log
      await registrarAuditoria(tx, {
        req,
        accion: 'ELIMINAR',
        modulo: 'beneficiarios',
        registro_id: beneficiario.id,
        antes: beneficiario,
        despues: beneficiarioActualizado,
      });

      return beneficiarioActualizado;
    });

    logger.info(`Beneficiario eliminado (soft delete): ${beneficiario.nombre} ${beneficiario.apellido}`);

    res.json({
      success: true,
      data: beneficiarioActualizado,
    });
  } catch (error) {
    logger.error('Error al eliminar beneficiario:', error);
    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Error al eliminar beneficiario',
      },
    });
  }
};

// ============================================
// REPORTES Y ESTADÍSTICAS
// ============================================

/**
 * Obtener estadísticas generales de socios
 */
export const obtenerEstadisticasSocios = async (_req: Request, res: Response): Promise<void> => {
  try {
    const [
      totalSocios,
      sociosActivos,
      sociosRetirados,
      sociosPorUbicacion,
      totalBeneficiarios,
    ] = await Promise.all([
      prisma.socio.count(),
      prisma.socio.count({ where: { estado: 'activo' } }),
      prisma.socio.count({ where: { estado: 'retirado' } }),
      prisma.socio.groupBy({
        by: ['ubicacion_id'],
        _count: true,
      }),
      prisma.beneficiario.count({ where: { estado: 'activo' } }),
    ]);

    res.json({
      success: true,
      data: {
        totalSocios,
        sociosActivos,
        sociosRetirados,
        sociosPorUbicacion,
        totalBeneficiarios,
      },
    });
  } catch (error) {
    logger.error('Error al obtener estadísticas de socios:', error);
    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Error al obtener estadísticas',
      },
    });
  }
};

/**
 * GET /api/socios/:id/aval-retiro
 *
 * El aval de retiro del trabajador (04/12): lo acumulado que cargó la oficina,
 * lo bloqueado por sus préstamos abiertos y lo disponible.
 */
export const obtenerAvalRetiro = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (isNaN(id)) {
      res.status(400).json({ success: false, error: { code: 'INVALID_ID', message: 'ID inválido' } });
      return;
    }
    res.json({ success: true, data: await avalRetiroDeSocio(prisma, id) });
  } catch (error) {
    responderError(res, error, 'Error al consultar el aval de retiro');
  }
};
