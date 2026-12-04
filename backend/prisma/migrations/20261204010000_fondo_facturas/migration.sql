-- Fondo de trabajadores (04/12): un aporte puede cubrir varias facturas.
-- Se guardan [{ "numero": "...", "monto_bs": 0 }]; el gasto total es su suma.
ALTER TABLE "fondo_movimientos" ADD COLUMN "facturas" JSONB;
