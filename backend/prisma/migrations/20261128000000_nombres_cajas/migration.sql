-- Nombres de las cajas segun lo que se hace en cada una, pedido por la
-- cooperativa el 28/11: "caja 1 - Ahorro y credito", "caja 2 - Colector".
-- Solo cambia el texto que se ve al entrar; el codigo y el id siguen iguales,
-- asi que lo ya registrado con cada caja no se mueve.
UPDATE "cajas" SET "nombre" = 'Caja 1 - Ahorro y crédito' WHERE "codigo" = 'caja1';
UPDATE "cajas" SET "nombre" = 'Caja 2 - Colector'         WHERE "codigo" = 'caja2';
