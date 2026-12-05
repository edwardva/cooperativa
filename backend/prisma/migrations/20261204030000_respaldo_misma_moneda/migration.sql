-- Respuesta de la cooperativa (04/12): un préstamo se respalda siempre en su
-- misma moneda, nunca mezclando bolívares y divisas. Los préstamos en divisas
-- (línea blanca incluida) sólo con cuentas en divisas; los de bolívares, sólo
-- con cuentas en bolívares.
UPDATE "tipos_prestamo" SET "respaldo_divisas" = ("moneda" = 'USD');
