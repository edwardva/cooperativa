/**
 * Contratos de salud de los socios de las ferias, desde el sistema actual (15/12)
 *
 * Para que el pago masivo por ubicación tenga a quién pagar: en QA los socios
 * de las ferias (50-00, 51-00, 52-00, 01-06) no tienen ningún acuerdo de salud,
 * y en el sistema actual hay 548 contratos activos de ellos.
 *
 * Dos pasos:
 *
 *   1. EXTRAER (sólo lectura del sistema actual):
 *        LEGACY_USER=… LEGACY_PASS=… npx tsx 23-import-salud-ferias.ts --extraer
 *      (o con --ferias=expedientes.csv, líneas "expediente,ubicacion")
 *      Lee la lista de contratos de salud (salud/get.php) y, por cada socio
 *      de feria con contrato vigente, hasta qué semana está pagado
 *      (colecta_global/repositorio/get_salud.php). Lo guarda en
 *      data/salud/ferias-salud-AAAA-MM-DD.json. No llama a nada que grabe.
 *
 *   2. IMPORTAR a la base de DATABASE_URL:
 *        npx tsx 23-import-salud-ferias.ts --archivo=data/salud/ferias-salud-….json
 *      Sin --aplicar sólo muestra qué haría. Con --aplicar escribe, un socio
 *      por transacción.
 *
 * Qué crea por contrato: un AcuerdoSalud con numero_acuerdo = contrato, del
 * titular (la fila "titular" del socio; se crea si no existe), con la
 * cobertura pagada del sistema actual (semana/año "hasta"), el atraso y la
 * fecha de ingreso. Un contrato que ya está (mismo número en el mismo socio)
 * se salta: el script se puede correr dos veces.
 *
 * No trae: familiares del contrato (en las ferias es sólo el titular) ni el
 * historial de pagos.
 */

import { PrismaClient } from '../../backend/node_modules/@prisma/client';
import * as fs from 'fs';
import * as path from 'path';

const BASE = 'https://cooptriunfo.org/sistemas/administrativo';
const UBICACIONES_FERIA = ['50-00', '51-00', '52-00', '01-06'];

const args = process.argv.slice(2);
const arg = (n: string) => args.find((a) => a.startsWith(`--${n}=`))?.split('=').slice(1).join('=');
const flag = (n: string) => args.includes(`--${n}`);

interface ContratoLegacy {
  contrato: string;
  expediente: string;
  cedula: string;
  nombres: string;
  apellidos: string;
  fecha_ing: string | null;
  fecha_nac: string | null;
  telefono: string | null;
  // De get_salud.php
  ano: number | null;
  sem: number | null;
  atraso: number;
  suspendido: boolean;
}

// ------------------------------------------------------------------
// 1. Extraer
// ------------------------------------------------------------------

async function login(): Promise<string> {
  const usuario = process.env.LEGACY_USER;
  const clave = process.env.LEGACY_PASS;
  if (!usuario || !clave) throw new Error('Defina LEGACY_USER y LEGACY_PASS');
  const inicio = await fetch(`${BASE}/index.php`);
  const cookie = (inicio.headers.get('set-cookie') ?? '').split(';')[0];
  const r = await fetch(`${BASE}/checklogin.php`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie },
    body: new URLSearchParams({ username: usuario, password: clave }).toString(),
    redirect: 'manual',
  });
  const nueva = (r.headers.get('set-cookie') ?? '').split(';')[0];
  return nueva || cookie;
}

async function getJson(cookie: string, url: string, body?: Record<string, string>): Promise<any> {
  for (let intento = 1; ; intento++) {
    try {
      const r = await fetch(url, {
        method: body ? 'POST' : 'GET',
        headers: { Cookie: cookie, ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
        body: body ? new URLSearchParams(body).toString() : undefined,
        signal: AbortSignal.timeout(90_000),
      });
      return JSON.parse(await r.text());
    } catch (e) {
      if (intento >= 3) throw e;
      await new Promise((ok) => setTimeout(ok, 3000 * intento));
    }
  }
}

async function extraer(): Promise<void> {
  const cookie = await login();
  // Quiénes son de feria: de un CSV "expediente,ubicacion" (--ferias=) o de
  // la base (socios ya migrados con su ubicación)
  let deFeria: Set<string>;
  const csvFerias = arg('ferias');
  if (csvFerias) {
    deFeria = new Set(
      fs
        .readFileSync(path.resolve(csvFerias), 'utf8')
        .split(/\r?\n/)
        .map((l) => l.split(','))
        .filter(([, u]) => u && UBICACIONES_FERIA.includes(u.trim()))
        .map(([e]) => e!.trim())
    );
  } else {
    const prisma = new PrismaClient();
    const socios = await prisma.socio.findMany({
      where: { ubicacion: { codigo: { in: UBICACIONES_FERIA } } },
      select: { codigo_socio: true },
    });
    await prisma.$disconnect();
    deFeria = new Set(socios.map((s) => s.codigo_socio.trim()));
  }
  console.log(`Socios de feria: ${deFeria.size}`);

  const lista = await getJson(cookie, `${BASE}/salud/get.php`, { page: '1', rows: '50000' });
  const vigentes = (lista.rows as any[]).filter((r) => r.retirado === 'No' && deFeria.has(String(r.expediente).trim()));
  console.log(`Contratos de salud en el sistema actual: ${lista.rows.length}; vigentes de feria: ${vigentes.length}`);

  const salida: ContratoLegacy[] = [];
  for (const [i, r] of vigentes.entries()) {
    const expediente = String(r.expediente).trim();
    const cuenta = await getJson(cookie, `${BASE}/colecta_global/repositorio/get_salud.php?expediente=${encodeURIComponent(expediente)}`);
    const contrato = String(r.contrato).trim();
    const fila = (cuenta.rows ?? []).find((c: any) => String(c.contrato).trim() === contrato) ?? null;
    salida.push({
      contrato,
      expediente,
      cedula: String(r.cedula ?? '').trim(),
      nombres: String(r.nombres ?? '').trim(),
      apellidos: String(r.apellidos ?? '').trim(),
      fecha_ing: r.fecha_ing ?? null,
      fecha_nac: r.fecha_nac ?? null,
      telefono: r.telefono ? String(r.telefono).trim() : null,
      ano: fila ? parseInt(fila.ano, 10) || null : null,
      sem: fila ? parseInt(fila.sem, 10) || null : null,
      atraso: fila ? parseInt(fila.atraso, 10) || 0 : 0,
      suspendido: fila ? Number(fila.suspendido) === 1 : false,
    });
    if ((i + 1) % 50 === 0) console.log(`  ${i + 1}/${vigentes.length}`);
  }

  const archivo = path.join(__dirname, 'data', 'salud', `ferias-salud-${new Date().toISOString().slice(0, 10)}.json`);
  fs.mkdirSync(path.dirname(archivo), { recursive: true });
  fs.writeFileSync(archivo, JSON.stringify(salida, null, 1));
  console.log(`\nGuardado: ${archivo}`);
  console.log(`Sin semana pagada en el sistema actual: ${salida.filter((c) => !c.ano || !c.sem).length}`);
}

// ------------------------------------------------------------------
// 2. Importar
// ------------------------------------------------------------------

const fecha = (texto: string | null): Date | null => {
  const m = texto?.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  return m ? new Date(Date.UTC(+m[3]!, +m[2]! - 1, +m[1]!)) : null;
};

async function importar(): Promise<void> {
  const archivo = arg('archivo');
  if (!archivo) throw new Error('Indique --archivo=data/salud/ferias-salud-….json');
  const aplicar = flag('aplicar');
  const contratos: ContratoLegacy[] = JSON.parse(fs.readFileSync(path.resolve(__dirname, archivo), 'utf8'));
  const prisma = new PrismaClient();

  // El plan de salud: el indicado, o el único activo. No se toca su precio.
  const codigoTipo = arg('tipo');
  const tipos = await prisma.tipoAcuerdoSalud.findMany({ where: codigoTipo ? { codigo: codigoTipo } : { estado: true } });
  if (tipos.length !== 1) {
    throw new Error(`Hay ${tipos.length} planes de salud${codigoTipo ? ` con código ${codigoTipo}` : ' activos'}: indique --tipo=CODIGO`);
  }
  const tipo = tipos[0]!;

  const stats = { creados: 0, ya_estaban: 0, socio_no_encontrado: 0, titular_creado: 0, sin_cobertura: 0, suspendidos: 0, errores: 0 };
  const noEncontrados: string[] = [];

  for (const c of contratos) {
    try {
      const socio = await prisma.socio.findFirst({ where: { codigo_socio: c.expediente } });
      if (!socio) {
        stats.socio_no_encontrado++;
        noEncontrados.push(`${c.expediente} ${c.apellidos} ${c.nombres}`);
        continue;
      }
      const existente = await prisma.acuerdoSalud.findFirst({
        where: { numero_acuerdo: c.contrato, beneficiario: { socio_id: socio.id } },
      });
      if (existente) {
        stats.ya_estaban++;
        continue;
      }
      const conCobertura = !!(c.ano && c.sem);
      if (!conCobertura) stats.sin_cobertura++;
      if (c.suspendido) stats.suspendidos++;

      if (!aplicar) {
        stats.creados++;
        continue;
      }
      await prisma.$transaction(async (tx) => {
        let titular = await tx.beneficiario.findFirst({
          where: { socio_id: socio.id, parentesco: 'titular' },
        });
        if (!titular) {
          titular = await tx.beneficiario.create({
            data: {
              socio_id: socio.id,
              cedula: socio.cedula,
              nombre: socio.nombre.slice(0, 100),
              apellido: socio.apellido.slice(0, 100),
              fecha_nacimiento: fecha(c.fecha_nac),
              parentesco: 'titular',
              telefono: c.telefono?.slice(0, 100) || null,
            },
          });
          stats.titular_creado++;
        }
        await tx.acuerdoSalud.create({
          data: {
            beneficiario_id: titular.id,
            tipo_acuerdo_id: tipo.id,
            numero_acuerdo: c.contrato.slice(0, 20),
            estado: c.suspendido ? 'suspendido' : 'activo',
            fecha_suspension: c.suspendido ? new Date() : null,
            semanas_sin_pago: c.atraso,
            ano_pagado_hasta: conCobertura ? c.ano : null,
            semana_pagada_hasta: conCobertura ? c.sem : null,
            fecha_inicio: fecha(c.fecha_ing) ?? new Date(),
          },
        });
      });
      stats.creados++;
    } catch (e) {
      stats.errores++;
      console.error(`  Error en contrato ${c.contrato}:`, (e as Error).message);
    }
  }
  await prisma.$disconnect();

  console.log(`\n${aplicar ? 'IMPORTADO' : 'SIMULACIÓN (nada se escribió; use --aplicar)'} · plan ${tipo.codigo} ${tipo.nombre}`);
  console.log(`  Contratos en el archivo:  ${contratos.length}`);
  console.log(`  ${aplicar ? 'Creados' : 'Se crearían'}:            ${stats.creados}`);
  console.log(`  Ya estaban:               ${stats.ya_estaban}`);
  console.log(`  Socio no encontrado:      ${stats.socio_no_encontrado}`);
  console.log(`  Suspendidos:              ${stats.suspendidos}`);
  console.log(`  Sin semana pagada (queda por atraso): ${stats.sin_cobertura}`);
  if (aplicar) console.log(`  Fila titular creada:      ${stats.titular_creado}`);
  console.log(`  Errores:                  ${stats.errores}`);
  if (noEncontrados.length) console.log(`\nSocios no encontrados:\n  ${noEncontrados.slice(0, 30).join('\n  ')}`);
}

(flag('extraer') ? extraer() : importar()).catch((e) => {
  console.error(e);
  process.exit(1);
});
