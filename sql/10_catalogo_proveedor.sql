-- Catálogo de productos y precios por proveedor. Ejecutar DESPUÉS de 09_finanzas_fase3.sql.
CREATE OR REPLACE FUNCTION public.demo_fin4_configurar(p_id uuid)
RETURNS void LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE v_sc text;
BEGIN
  PERFORM public.demo_fin3_configurar(p_id);
  PERFORM pg_advisory_xact_lock(hashtextextended('finanzas4-' || p_id::text, 0));
  SELECT esquema INTO v_sc FROM public.demo_sesiones WHERE id_sesion=p_id;
  EXECUTE format($q$CREATE TABLE IF NOT EXISTS %I.catalogo_proveedor (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), id_proveedor uuid NOT NULL REFERENCES %I.proveedores(id),
    producto text NOT NULL, precio_unitario numeric(12,2) NOT NULL CHECK (precio_unitario>0),
    creado_en timestamptz NOT NULL DEFAULT now())$q$,v_sc,v_sc);
END;
$$;
REVOKE ALL ON FUNCTION public.demo_fin4_configurar(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.demo_fin4_configurar(uuid) TO postgres;
SELECT 'Catálogo de proveedores instalado' AS estado;
