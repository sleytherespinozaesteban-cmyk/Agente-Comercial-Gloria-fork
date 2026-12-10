-- AGENTE DE FINANZAS · Fase 3 (FIN-10 cuentas por pagar, FIN-11 pagos, FIN-13 contabilización y cierre, FIN-15 gastos;
-- FIN-14 y los egresos de FIN-12 se calculan sobre estas tablas). Ejecutar DESPUÉS de 08_finanzas_fase2.sql.
-- Solo crea funciones en public; cada simulación crea sus tablas en SU esquema la primera vez que se usa
-- (idempotente; nunca reinicia lo registrado). Datos sintéticos.

CREATE OR REPLACE FUNCTION public.demo_fin3_configurar(p_id uuid)
RETURNS void LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE
  v_sc text;
BEGIN
  PERFORM public.demo_fin2_configurar(p_id);
  PERFORM pg_advisory_xact_lock(hashtextextended('finanzas3-' || p_id::text, 0));
  SELECT esquema INTO v_sc FROM public.demo_sesiones WHERE id_sesion=p_id;
  IF v_sc IS NULL OR v_sc <> 'demo_' || replace(p_id::text,'-','') THEN
    RAISE EXCEPTION 'La sesión de demostración no está inicializada';
  END IF;
  -- Marcador de instalación completa: la última tabla agregada.
  IF to_regclass(format('%I.cierres_periodo',v_sc)) IS NOT NULL THEN RETURN; END IF;

  -- FIN-10: proveedores. Un proveedor nuevo o con cuenta bancaria sin verificar exige a la Jefatura en su primer pago (FIN-11).
  EXECUTE format($q$CREATE TABLE IF NOT EXISTS %I.proveedores (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ruc text NOT NULL UNIQUE, razon_social text NOT NULL,
    cuenta_bancaria text NOT NULL, cuenta_verificada boolean NOT NULL DEFAULT false,
    estado text NOT NULL DEFAULT 'ACTIVO' CHECK (estado IN ('ACTIVO','BLOQUEADO')),
    creado_en timestamptz NOT NULL DEFAULT now())$q$,v_sc);
  -- FIN-10 / FIN-15: órdenes de compra (de Planeamiento, de Mantenimiento o de un gasto aprobado).
  EXECUTE format($q$CREATE TABLE IF NOT EXISTS %I.ordenes_compra (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), numero text NOT NULL UNIQUE, id_proveedor uuid NOT NULL,
    origen text NOT NULL CHECK (origen IN ('PLANEAMIENTO','MANTENIMIENTO','GASTO')), descripcion text NOT NULL,
    cantidad numeric(12,2) NOT NULL CHECK (cantidad>0), precio_unitario numeric(14,4) NOT NULL CHECK (precio_unitario>0),
    subtotal numeric(14,2) NOT NULL, estado text NOT NULL DEFAULT 'EMITIDA' CHECK (estado IN ('EMITIDA','CERRADA','CANCELADA')),
    solicitado_por text NOT NULL, fecha date NOT NULL, creado_en timestamptz NOT NULL DEFAULT now())$q$,v_sc);
  -- FIN-10: recepciones aceptadas por Almacén (RECEPCION_ACEPTADA).
  EXECUTE format($q$CREATE TABLE IF NOT EXISTS %I.recepciones_compra (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), numero text NOT NULL UNIQUE, id_oc uuid NOT NULL,
    cantidad numeric(12,2) NOT NULL CHECK (cantidad>0), fecha date NOT NULL, recibido_por text NOT NULL,
    creado_en timestamptz NOT NULL DEFAULT now())$q$,v_sc);
  -- FIN-10: facturas de proveedor y resultado del cotejo a tres vías. Nunca se borran: una corrección reemplaza a la anterior.
  EXECUTE format($q$CREATE TABLE IF NOT EXISTS %I.facturas_proveedor (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), numero text NOT NULL, id_proveedor uuid NOT NULL, id_oc uuid NOT NULL, reemplaza uuid,
    cantidad numeric(12,2) NOT NULL CHECK (cantidad>0), precio_unitario numeric(14,4) NOT NULL CHECK (precio_unitario>0),
    subtotal numeric(14,2) NOT NULL, igv numeric(14,2) NOT NULL, total numeric(14,2) NOT NULL,
    fecha date NOT NULL, vencimiento date NOT NULL,
    estado text NOT NULL DEFAULT 'REGISTRADA' CHECK (estado IN ('REGISTRADA','APROBADA','INCIDENCIA','REEMPLAZADA','ANULADA')),
    cotejo jsonb, creado_en timestamptz NOT NULL DEFAULT now(), UNIQUE (id_proveedor,numero))$q$,v_sc);
  EXECUTE format($q$CREATE TABLE IF NOT EXISTS %I.cuentas_por_pagar (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), id_factura_prov uuid NOT NULL UNIQUE, id_proveedor uuid NOT NULL, numero text NOT NULL,
    monto numeric(14,2) NOT NULL CHECK (monto>0), saldo numeric(14,2) NOT NULL CHECK (saldo>=0), vencimiento date NOT NULL,
    estado text NOT NULL DEFAULT 'PENDIENTE' CHECK (estado IN ('PENDIENTE','PARCIAL','PAGADA')),
    creado_en timestamptz NOT NULL DEFAULT now())$q$,v_sc);
  -- FIN-11: lotes de pago (propuesta, autorización dentro del tope y ejecución) y los pagos aplicados.
  EXECUTE format($q$CREATE TABLE IF NOT EXISTS %I.lotes_pago (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), numero text NOT NULL UNIQUE, fecha date NOT NULL, total numeric(14,2) NOT NULL,
    estado text NOT NULL DEFAULT 'AUTORIZADO' CHECK (estado IN ('AUTORIZADO','EJECUTADO','ANULADO')),
    items jsonb NOT NULL, autorizado_por text NOT NULL, regla text, creado_en timestamptz NOT NULL DEFAULT now())$q$,v_sc);
  EXECUTE format($q$CREATE TABLE IF NOT EXISTS %I.pagos_proveedor (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), numero text NOT NULL UNIQUE, id_lote uuid NOT NULL, id_cxp uuid NOT NULL, id_proveedor uuid NOT NULL,
    monto numeric(14,2) NOT NULL CHECK (monto>0), fecha date NOT NULL, referencia_banco text,
    creado_en timestamptz NOT NULL DEFAULT now())$q$,v_sc);
  -- FIN-15: solicitudes de gasto (p. ej. repuestos de Mantenimiento) y su decisión.
  EXECUTE format($q$CREATE TABLE IF NOT EXISTS %I.solicitudes_gasto (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), solicitante text NOT NULL, concepto text NOT NULL, monto numeric(14,2) NOT NULL CHECK (monto>0),
    id_proveedor uuid NOT NULL, estado text NOT NULL CHECK (estado IN ('APROBADA','ESCALADA','RECHAZADA')), id_oc uuid,
    regla text, nivel text, decidido_por text, creado_en timestamptz NOT NULL DEFAULT now())$q$,v_sc);
  -- FIN-13: asientos por evento (uno por documento) y cierres de periodo.
  EXECUTE format($q$CREATE TABLE IF NOT EXISTS %I.asientos (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tipo text NOT NULL, id_documento text NOT NULL, fecha date NOT NULL, periodo text NOT NULL,
    glosa text NOT NULL, lineas jsonb NOT NULL, creado_en timestamptz NOT NULL DEFAULT now(), UNIQUE (tipo,id_documento))$q$,v_sc);
  EXECUTE format($q$CREATE TABLE IF NOT EXISTS %I.cierres_periodo (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), periodo text NOT NULL,
    estado text NOT NULL CHECK (estado IN ('PREPARADO','CERRADO')), resultado jsonb NOT NULL,
    preparado_por text NOT NULL, firmado_por text, firmado_en timestamptz, creado_en timestamptz NOT NULL DEFAULT now())$q$,v_sc);
  EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS ux_cierre_cerrado ON %I.cierres_periodo (periodo) WHERE estado=''CERRADO''',v_sc);
  EXECUTE format('CREATE INDEX IF NOT EXISTS ix_oc_proveedor ON %I.ordenes_compra (id_proveedor)',v_sc);
  EXECUTE format('CREATE INDEX IF NOT EXISTS ix_fp_oc ON %I.facturas_proveedor (id_oc)',v_sc);
  EXECUTE format('CREATE INDEX IF NOT EXISTS ix_cxp_venc ON %I.cuentas_por_pagar (vencimiento)',v_sc);
  EXECUTE format('CREATE INDEX IF NOT EXISTS ix_asientos_periodo ON %I.asientos (periodo)',v_sc);
END;
$$;
REVOKE ALL ON FUNCTION public.demo_fin3_configurar(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.demo_fin3_configurar(uuid) TO postgres;

SELECT 'Agente de Finanzas fase 3 instalado: public.demo_fin3_configurar(uuid)' AS estado;
