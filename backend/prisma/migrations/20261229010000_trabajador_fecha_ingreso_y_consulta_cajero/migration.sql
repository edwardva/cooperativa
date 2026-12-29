-- Fecha de ingreso del trabajador de El Triunfo (respuesta del 29/12): desde
-- cuándo trabaja en la cooperativa. Se anota en Socios; no es la fecha de
-- inscripción como socio.
ALTER TABLE "socios" ADD COLUMN "fecha_ingreso_trabajo" DATE;

-- La consulta de salud y funeraria (titular, beneficiarios y semanas pagadas)
-- la hace quien esté en caja: son unos 20 que rotan, así que va con el rol
-- cajero en lugar de crearle un usuario consultor a cada uno.
UPDATE "roles"
SET "permisos" = "permisos"::jsonb || '{"consulta_servicios": ["read"]}'::jsonb
WHERE "nombre" = 'cajero';
