-- Préstamos (29/12): la cooperativa escribe cuánto bloquear del ahorro del
-- socio (si no, se calcula como antes) y cuántos bolívares entrega
-- contabilidad, que se imprimen en el pagaré.
ALTER TABLE "prestamos" ADD COLUMN "bloqueo_pedido_usd" DECIMAL(12,2);
ALTER TABLE "prestamos" ADD COLUMN "monto_entrega_bs" DECIMAL(14,2);
