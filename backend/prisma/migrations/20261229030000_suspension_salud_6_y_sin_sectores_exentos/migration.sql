-- (29/12) La suspensión del socio va en 2 etapas, 6 y 11 semanas, y la
-- primera alcanza a salud y funeraria. Salud tenía 11 en Parámetros y 6 por
-- defecto en el código: queda en 6, igual que funeraria.
UPDATE "parametros_sistema" SET "valor" = '6' WHERE "clave" = 'SEMANAS_SUSPENSION_SALUD';

-- Los trabajadores de El Triunfo no están exentos de nada (confirmado 29/12).
-- Este parámetro no lo leía ningún cálculo, pero en Parámetros decía lo
-- contrario.
DELETE FROM "parametros_sistema" WHERE "clave" = 'SECTORES_SIN_AHORRO_OBLIGATORIO';
