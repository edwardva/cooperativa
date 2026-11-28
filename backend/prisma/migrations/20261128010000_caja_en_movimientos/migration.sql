-- Caja y cajero en los movimientos de ahorro y los abonos de prestamo.
--
-- Pedido de la cooperativa el 28/11: durante el dia quieren ver cuanto lleva
-- cada caja (caja 1 - Ahorro y credito, caja 2 - Colector) para mover gente de
-- una a otra, y poder ubicar quien hizo un pago y desde que caja para
-- corregirlo. Es lo que hacen hoy con "Cierre caja oficina" y "Consolidada"
-- en el sistema viejo.
--
-- Los cobros de la colecta ya llevan su caja en "colecta". Faltaban los
-- depositos y retiros que se hacen desde Ahorro y los abonos sueltos desde
-- Prestamos: no guardaban ni la caja ni el usuario.
--
-- Nacen NULAS: de lo ya registrado no consta desde que caja salio.

ALTER TABLE "movimientos_ahorro" ADD COLUMN "usuario_id" INTEGER;
ALTER TABLE "movimientos_ahorro" ADD COLUMN "caja_id"    INTEGER;
ALTER TABLE "abonos_prestamo"    ADD COLUMN "usuario_id" INTEGER;
ALTER TABLE "abonos_prestamo"    ADD COLUMN "caja_id"    INTEGER;

CREATE INDEX "movimientos_ahorro_caja_id_idx" ON "movimientos_ahorro"("caja_id");
CREATE INDEX "abonos_prestamo_caja_id_idx"    ON "abonos_prestamo"("caja_id");

ALTER TABLE "movimientos_ahorro" ADD CONSTRAINT "movimientos_ahorro_usuario_id_fkey"
  FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "movimientos_ahorro" ADD CONSTRAINT "movimientos_ahorro_caja_id_fkey"
  FOREIGN KEY ("caja_id") REFERENCES "cajas"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "abonos_prestamo" ADD CONSTRAINT "abonos_prestamo_usuario_id_fkey"
  FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "abonos_prestamo" ADD CONSTRAINT "abonos_prestamo_caja_id_fkey"
  FOREIGN KEY ("caja_id") REFERENCES "cajas"("id") ON DELETE SET NULL ON UPDATE CASCADE;
