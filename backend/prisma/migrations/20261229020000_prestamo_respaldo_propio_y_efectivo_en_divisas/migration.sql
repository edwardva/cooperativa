-- Cada préstamo guarda con qué ahorro se respalda (divisas o bolívares), que
-- hasta ahora se leía del tipo. Hace falta porque el tipo puede cambiar con
-- préstamos abiertos: al saldarlos hay que liberar la misma cuenta que se
-- bloqueó. Los existentes toman lo que su tipo dice hoy, antes del cambio.
ALTER TABLE "prestamos" ADD COLUMN "respaldo_divisas" BOOLEAN NOT NULL DEFAULT false;

UPDATE "prestamos" p
SET "respaldo_divisas" = t."respaldo_divisas"
FROM "tipos_prestamo" t
WHERE t."id" = p."tipo_prestamo_id";

-- Pedido del 29/12: el préstamo de Efectivo se entrega en bolívares pero se
-- avala con el ahorro en DIVISAS, no con el de bolívares. Vale para los nuevos;
-- los ya dados siguen con el ahorro en bolívares que tienen bloqueado.
UPDATE "tipos_prestamo" SET "respaldo_divisas" = true WHERE "codigo" = '05';
