-- Fondo de trabajadores (04/12): un aporte es un listado de ítems, cada uno con
-- su concepto, su porcentaje y su factura. Cada ítem es un movimiento; los del
-- mismo aporte comparten grupo_id (el id del primero). Reemplaza a la lista de
-- facturas de un solo concepto, que no llegó a usarse.
ALTER TABLE "fondo_movimientos" ADD COLUMN "grupo_id" INTEGER;
ALTER TABLE "fondo_movimientos" ADD COLUMN "factura_numero" VARCHAR(50);
ALTER TABLE "fondo_movimientos" DROP COLUMN "facturas";
CREATE INDEX "fondo_movimientos_grupo_id_idx" ON "fondo_movimientos"("grupo_id");
