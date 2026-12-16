-- Recursos propios por encima de la inicial (pedido del 04/12, reiterado el 15/12)
--
-- El socio puede poner de su bolsillo MÁS que la inicial: se descuenta del
-- préstamo y se financia la diferencia. El código ya lo calculaba, pero esta
-- restricción exigía ahorro + recursos propios <= inicial, y al entregar el
-- préstamo la base lo rechazaba.
--
-- Queda: con ahorro, a lo sumo la inicial (lo de ahorro sólo se bloquea, no se
-- descuenta); con recursos propios, a lo sumo el monto del préstamo.
-- Prisma no expresa CHECK: si se regenera esta migración, volver a agregarlo.
ALTER TABLE "prestamos" DROP CONSTRAINT IF EXISTS "prestamos_inicial_check";
ALTER TABLE "prestamos"
  ADD CONSTRAINT "prestamos_inicial_check" CHECK (
    "inicial_usd" >= 0 AND "inicial_ahorro_usd" >= 0 AND "inicial_efectivo_usd" >= 0
    AND "inicial_ahorro_usd" <= "inicial_usd" + 0.01
    AND "inicial_efectivo_usd" <= "monto_original_usd" + 0.01
  );
