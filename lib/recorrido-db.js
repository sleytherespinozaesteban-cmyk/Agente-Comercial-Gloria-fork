// Repositorio PostgreSQL del recorrido posterior al pedido (las tablas se crean con sql/06). Capa delgada: sin reglas de negocio.
// Las fechas se leen como texto (::text) para que no cambien de día por la zona horaria; los numeric se devuelven como Number.
import {db} from './db.js';
import {falla} from './http.js';

const COLS={
  promesas_entrega:'id,id_pedido,version,tipo,lineas,vigente,motivo,creado_en',
  preparaciones:'id,id_pedido,lineas,registrada_por,creado_en',
  solicitudes_cambio_entrega:'id,id_pedido,propuesta,motivo,estado,aceptada_cliente,comentario,responsable,creado_en,decidido_en',
  guias_remision:'id,id_pedido,numero,fecha::text AS fecha,lineas,estado,transporte,creado_en',
  recepciones:'id,id_pedido,id_guia,fecha::text AS fecha,lineas,constancia,creado_en',
  facturas:'id,id_pedido,numero,fecha::text AS fecha,lineas,subtotal,igv,total,estado,creado_en',
  cuentas_por_cobrar:'id,id_pedido,id_factura,monto,vencimiento::text AS vencimiento,saldo,estado,creado_en',
  cobros:'id,id_pedido,id_cxc,monto,fecha::text AS fecha,medio,creado_en',
  conciliaciones:'id,id_pedido,estado,detalle,creado_en',
  bitacora_eventos:'id,id_pedido,agente,rol,actor,accion,detalle,fecha_sim::text AS fecha_sim,creado_en,evento,id_documento',
  liberaciones_calidad:'id,id_pedido,id_plan,id_producto,cajas,fecha::text AS fecha,responsable,creado_en',
  // Agente de Finanzas (sql/07_finanzas.sql)
  notas_credito:'id,id_pedido,id_factura,numero,fecha::text AS fecha,motivo,lineas,monto,reduce_cxc,saldo_a_favor,estado,autorizado_por,creado_en',
  casos_finanzas:'id,id_pedido,id_documento,tipo,motivo,estado,responsable,nivel,ruta,evidencia,expediente,decision,escalado_por,decidido_por,creado_en,resuelto_en',
  abonos:'id,id_pedido,id_cxc,monto,fecha::text AS fecha,referencia,titular,estado,creado_en',
  condiciones_facturacion:'id,id_pedido,modo,autorizado_por,creado_en',
  // Fase 2 (sql/08_finanzas_fase2.sql)
  promesas_pago:'id,id_pedido,id_cxc,fecha_promesa::text AS fecha_promesa,monto,registrada_por,creado_en',
  prorrogas:'id,id_pedido,id_cxc,dias,vencimiento_anterior::text AS vencimiento_anterior,vencimiento_nuevo::text AS vencimiento_nuevo,autorizado_por,creado_en',
  extractos_bancarios:'id,referencia,fecha_desde::text AS fecha_desde,fecha_hasta::text AS fecha_hasta,saldo_inicial,saldo_final,lineas,resultado,cargado_por,creado_en',
  proyecciones_caja:'id,fecha::text AS fecha,saldo_inicial,movimientos,resultado,creado_en',
  // Fase 3 (sql/09_finanzas_fase3.sql)
  proveedores:'id,ruc,razon_social,cuenta_bancaria,cuenta_verificada,estado,creado_en',
  catalogo_proveedor:'id,id_proveedor,producto,precio_unitario,creado_en',
  ordenes_compra:'id,numero,id_proveedor,origen,descripcion,cantidad,precio_unitario,subtotal,estado,solicitado_por,fecha::text AS fecha,creado_en',
  recepciones_compra:'id,numero,id_oc,cantidad,fecha::text AS fecha,recibido_por,creado_en',
  facturas_proveedor:'id,numero,id_proveedor,id_oc,reemplaza,cantidad,precio_unitario,subtotal,igv,total,fecha::text AS fecha,vencimiento::text AS vencimiento,estado,cotejo,creado_en',
  cuentas_por_pagar:'id,id_factura_prov,id_proveedor,numero,monto,saldo,vencimiento::text AS vencimiento,estado,creado_en',
  lotes_pago:'id,numero,fecha::text AS fecha,total,estado,items,autorizado_por,regla,creado_en',
  pagos_proveedor:'id,numero,id_lote,id_cxp,id_proveedor,monto,fecha::text AS fecha,referencia_banco,creado_en',
  solicitudes_gasto:'id,solicitante,concepto,monto,id_proveedor,estado,id_oc,regla,nivel,decidido_por,creado_en',
  asientos:'id,tipo,id_documento,fecha::text AS fecha,periodo,glosa,lineas,creado_en',
  cierres_periodo:'id,periodo,estado,resultado,preparado_por,firmado_por,firmado_en,creado_en'
};
const NUMERICAS=['subtotal','igv','total','monto','saldo','reduce_cxc','saldo_a_favor','monto_solicitado','monto_ofrecido','linea_credito','deuda_vigente','saldo_inicial','saldo_final','cantidad','precio_unitario'];
// Filtros de listar(): solo estas columnas, siempre con parámetros.
const FILTROS=new Set(['id','id_pedido','estado','responsable','tipo','evento','id_oc','id_proveedor','periodo']);
const COLUMNA=/^[a-z_]+$/;
const tabla=t=>{if(!Object.hasOwn(COLS,t))throw new Error('Tabla no permitida.');return t;};
const esJson=v=>v!==null&&typeof v==='object'&&!(v instanceof Date);
function normalizar(fila){
  if(!fila)return fila;
  const f={...fila};
  for(const k of NUMERICAS)if(f[k]!==undefined&&f[k]!==null)f[k]=Number(f[k]);
  for(const k of Object.keys(f))if(f[k] instanceof Date)f[k]=f[k].toISOString();
  return f;
}

export function repoPg(cn,{bloquear=true}={}){
  const q=async(sql,vals=[])=>(await cn.query(sql,vals)).rows;
  return {
    async pedido(id){
      const [p]=await q(`SELECT p.id_pedido,p.id_cotizacion,p.id_cliente,p.estado,p.total,p.entregas,p.forma_pago,c.plazo_credito_dias
        FROM pedidos p JOIN clientes c ON c.id_cliente=p.id_cliente WHERE p.id_pedido=$1 ${bloquear?'FOR UPDATE OF p':''}`,[id]);
      if(!p)return null;
      const lineas=(await q(`SELECT d.id_producto,d.cantidad AS cajas,d.precio_unitario,d.descuento_pct FROM cotizacion_detalle d WHERE d.id_cotizacion=$1 ORDER BY d.id_detalle`,[p.id_cotizacion]))
        .map(l=>({id_producto:l.id_producto,cajas:Number(l.cajas),precio_unitario:Number(l.precio_unitario),descuento_pct:Number(l.descuento_pct)}));
      // Datos del cliente y de la dirección de entrega: salen en la guía de remisión y en la factura.
      const [cl]=await q(`SELECT c.razon_social,c.ruc,d.direccion,d.distrito FROM clientes c
        LEFT JOIN cotizaciones z ON z.id_cotizacion=$2 LEFT JOIN direcciones_entrega d ON d.id_direccion=z.id_direccion WHERE c.id_cliente=$1`,[p.id_cliente,p.id_cotizacion]);
      return {...p,total:Number(p.total),plazo_credito_dias:Number(p.plazo_credito_dias||0),entregas:p.entregas||[],lineas,cliente:cl||null};
    },
    async datos(id){
      const leer=async t=>(await q(`SELECT ${COLS[tabla(t)]} FROM ${t} WHERE id_pedido=$1 ORDER BY creado_en,id`,[id])).map(normalizar);
      const [promesas,preparaciones,solicitudes,guias,recepciones,facturas,cxc,cobros,conciliaciones,bitacora,liberaciones,notas_credito,casos,abonos,condiciones,pagos]=await Promise.all([
        leer('promesas_entrega'),leer('preparaciones'),leer('solicitudes_cambio_entrega'),leer('guias_remision'),leer('recepciones'),
        leer('facturas'),leer('cuentas_por_cobrar'),leer('cobros'),leer('conciliaciones'),leer('bitacora_eventos'),leer('liberaciones_calidad'),
        leer('notas_credito'),leer('casos_finanzas'),leer('abonos'),leer('condiciones_facturacion'),
        q(`SELECT id_pago AS id,id_pedido,tipo,monto,fecha_vencimiento::text AS fecha_vencimiento,estado FROM pagos WHERE id_pedido=$1 ORDER BY fecha_vencimiento,tipo`,[id]).then(r=>r.map(normalizar))]);
      promesas.sort((a,b)=>a.version-b.version);
      return {promesas,preparaciones,solicitudes,guias,recepciones,facturas,cxc,cobros,conciliaciones,bitacora,liberaciones,notas_credito,casos,abonos,condicion:condiciones[0]||null,pagos};
    },
    async insertar(t,fila){
      const cols=Object.keys(fila);
      if(!cols.every(c=>COLUMNA.test(c)))throw new Error('Columna no permitida.');
      const ph=cols.map((c,i)=>esJson(fila[c])?`$${i+1}::jsonb`:`$${i+1}`);
      const vals=cols.map(c=>esJson(fila[c])?JSON.stringify(fila[c]):fila[c]);
      const [r]=await q(`INSERT INTO ${tabla(t)}(${cols.join(',')}) VALUES (${ph.join(',')}) RETURNING ${COLS[t]}`,vals);
      return normalizar(r);
    },
    async actualizar(t,id,cambios){
      const cols=Object.keys(cambios);
      if(!cols.length||!cols.every(c=>COLUMNA.test(c)))throw new Error('Columna no permitida.');
      const set=cols.map((c,i)=>esJson(cambios[c])?`${c}=$${i+1}::jsonb`:`${c}=$${i+1}`);
      const vals=cols.map(c=>esJson(cambios[c])?JSON.stringify(cambios[c]):cambios[c]);
      const [r]=await q(`UPDATE ${tabla(t)} SET ${set.join(',')} WHERE id=$${cols.length+1} RETURNING ${COLS[t]}`,[...vals,id]);
      return normalizar(r);
    },
    // ---------- Agente de Finanzas ----------
    async listar(t,filtro={}){
      const cols=Object.keys(filtro);
      if(!cols.every(c=>FILTROS.has(c)))throw new Error('Filtro no permitido.');
      return (await q(`SELECT ${COLS[tabla(t)]} FROM ${t} ${cols.length?'WHERE '+cols.map((c,i)=>`${c}=$${i+1}`).join(' AND '):''} ORDER BY creado_en DESC LIMIT 500`,cols.map(c=>filtro[c]))).map(normalizar).reverse();
    },
    async parametros(){return Object.fromEntries((await q('SELECT clave,valor FROM parametros_finanzas')).map(r=>[r.clave,r.valor]));},
    async guardarParametro(clave,valor,actor){await q(`INSERT INTO parametros_finanzas(clave,valor,actualizado_por) VALUES($1,$2::jsonb,$3)
      ON CONFLICT (clave) DO UPDATE SET valor=EXCLUDED.valor,actualizado_por=EXCLUDED.actualizado_por,actualizado_en=now()`,[clave,JSON.stringify(valor),actor]);},
    async insertarPago(p){const [r]=await q(`INSERT INTO pagos(id_pedido,tipo,monto,fecha_vencimiento) VALUES($1,$2,$3,$4) RETURNING id_pago AS id`,[p.id_pedido,p.tipo,p.monto,p.fecha_vencimiento]);return r;},
    async actualizarPago(id,c){
      const cols=Object.keys(c).filter(k=>['estado','fecha_vencimiento'].includes(k));
      if(!cols.length)throw new Error('Columna no permitida.');
      await q(`UPDATE pagos SET ${cols.map((k,i)=>`${k}=$${i+2}`).join(',')} WHERE id_pago=$1`,[id,...cols.map(k=>c[k])]);
    },
    async liberarReservas(id){
      await q('DELETE FROM reservas_stock WHERE id_pedido=$1',[id]);
      await q('DELETE FROM asignaciones_produccion WHERE id_pedido=$1',[id]);
    },
    async cliente(id){
      const [c]=await q(`SELECT id_cliente,razon_social,ruc,linea_credito,plazo_credito_dias,deuda_vigente,credito_suspendido,motivo_suspension FROM clientes WHERE id_cliente=$1 ${bloquear?'FOR UPDATE':''}`,[id]);
      return c?normalizar(c):null;
    },
    // Historial de facturas del cliente (para el expediente de crédito): saldo, vencimiento y fecha del último cobro.
    async historialCliente(id){
      return (await q(`SELECT f.numero,f.fecha::text AS fecha,c.vencimiento::text AS vencimiento,c.saldo,f.total,
          (SELECT max(b.fecha)::text FROM cobros b WHERE b.id_cxc=c.id) AS fecha_pago
        FROM cuentas_por_cobrar c JOIN facturas f ON f.id=c.id_factura JOIN pedidos p ON p.id_pedido=c.id_pedido WHERE p.id_cliente=$1 ORDER BY f.fecha`,[id])).map(normalizar);
    },
    async solicitud(id){const [s]=await q(`SELECT * FROM solicitudes_credito WHERE id_solicitud=$1 ${bloquear?'FOR UPDATE':''}`,[id]);return s?normalizar(s):null;},
    async insertarSolicitud(f){
      const cols=Object.keys(f);
      if(!cols.every(c=>COLUMNA.test(c)))throw new Error('Columna no permitida.');
      const [r]=await q(`INSERT INTO solicitudes_credito(${cols.join(',')}) VALUES (${cols.map((c,i)=>esJson(f[c])?`$${i+1}::jsonb`:`$${i+1}`).join(',')}) RETURNING *`,cols.map(c=>esJson(f[c])?JSON.stringify(f[c]):f[c]));
      return normalizar(r);
    },
    async actualizarSolicitud(id,c,esperado){
      const cols=Object.keys(c);
      if(!cols.every(k=>COLUMNA.test(k)))throw new Error('Columna no permitida.');
      const [r]=await q(`UPDATE solicitudes_credito SET ${cols.map((k,i)=>`${k}=$${i+3}`).join(',')} WHERE id_solicitud=$1 AND estado=$2 RETURNING *`,[id,esperado,...cols.map(k=>c[k])]);
      return r?normalizar(r):null;
    },
    // Nunca se reduce una línea aprobada.
    async activarLinea(id,monto,plazo){await q('UPDATE clientes SET linea_credito=GREATEST(linea_credito,$2),plazo_credito_dias=$3 WHERE id_cliente=$1',[id,monto,plazo]);},
    // ---------- Agente de Finanzas · Fase 2 ----------
    // Cartera completa (abiertas y cobradas) con cliente, número y fecha de factura y fecha del último cobro.
    async cartera(){
      return (await q(`SELECT c.id,c.id_pedido,c.id_factura,p.id_cliente,f.numero,f.fecha::text AS fecha,c.vencimiento::text AS vencimiento,c.saldo,c.monto,c.monto AS total,c.estado,
          CASE WHEN c.saldo=0 THEN (SELECT max(b.fecha)::text FROM cobros b WHERE b.id_cxc=c.id) END AS fecha_pago
        FROM cuentas_por_cobrar c JOIN facturas f ON f.id=c.id_factura JOIN pedidos p ON p.id_pedido=c.id_pedido ORDER BY f.fecha,f.numero LIMIT 5000`)).map(normalizar);
    },
    // Fase 3: costos por producto (margen realizado y costo de ventas), clientes con línea y solicitudes de un cliente (revisión periódica).
    // Evita consultar tablas de la Fase 3 si sql/09 no está instalado (una consulta fallida abortaría la transacción).
    async tieneCatalogo(){const [r]=await q("SELECT to_regclass('catalogo_proveedor') AS t");return !!r.t;},
    async tieneFase3(){const [r]=await q("SELECT to_regclass('pagos_proveedor') AS t");return !!r.t;},
    async costos(){return Object.fromEntries((await q('SELECT id_producto,costo,margen_minimo FROM productos')).map(r=>[r.id_producto,{costo:Number(r.costo),margen_minimo:Number(r.margen_minimo)}]));},
    async clientesConLinea(){return q('SELECT id_cliente FROM clientes WHERE linea_credito>0 ORDER BY id_cliente');},
    async solicitudesDeCliente(id){return (await q('SELECT id_solicitud,estado,regla,decidido_en,creado_en FROM solicitudes_credito WHERE id_cliente=$1 ORDER BY creado_en',[id])).map(normalizar);},
    async clientesSuspendidos(){return q('SELECT id_cliente FROM clientes WHERE credito_suspendido');},
    async suspenderCredito(id,suspendido,motivo){await q('UPDATE clientes SET credito_suspendido=$2,motivo_suspension=$3 WHERE id_cliente=$1',[id,suspendido,motivo]);},
    // Movimientos de caja del ERP para conciliar con el banco: los cobros, con la referencia del abono o el número de factura.
    async movimientosErp(){
      // Cobros (+), abonos que acreditan un cobro previo (+, compuerta financiera) y pagos a proveedores (−, Fase 3 si está instalada).
      const cobros=(await q(`SELECT b.id,COALESCE((SELECT a.referencia FROM abonos a WHERE a.id_cxc=b.id_cxc AND a.monto=b.monto AND a.fecha=b.fecha AND a.referencia<>'' LIMIT 1),f.numero) AS referencia,
          b.monto,b.fecha::text AS fecha FROM cobros b JOIN cuentas_por_cobrar c ON c.id=b.id_cxc JOIN facturas f ON f.id=c.id_factura ORDER BY b.fecha LIMIT 5000`)).map(normalizar);
      const previos=(await q(`SELECT id,COALESCE(NULLIF(referencia,''),'ABONO-'||left(id::text,8)) AS referencia,monto,fecha::text AS fecha FROM abonos
          WHERE id_cxc IS NULL AND id_pedido IS NOT NULL AND estado='APLICADO' LIMIT 5000`)).map(normalizar);
      const pagos=(await this.tieneFase3())?(await q(`SELECT id,COALESCE(referencia_banco,numero) AS referencia,-monto AS monto,fecha::text AS fecha FROM pagos_proveedor LIMIT 5000`)).map(normalizar):[];
      return [...cobros,...previos,...pagos];
    },
    // Cobros esperados (FIN-03) de los pedidos vigentes, con lo ya facturado.
    async cobrosEsperados(){
      return (await q(`SELECT p.id_pedido,p.total,COALESCE((SELECT sum(f.total) FROM facturas f WHERE f.id_pedido=p.id_pedido),0) AS facturado,
          json_agg(json_build_object('id',g.id_pago,'tipo',g.tipo,'monto',g.monto,'fecha_vencimiento',g.fecha_vencimiento,'estado',g.estado)) AS pagos
        FROM pedidos p JOIN pagos g ON g.id_pedido=p.id_pedido WHERE p.estado NOT IN ('CANCELADO','COBRADO','CONCILIADO') GROUP BY p.id_pedido,p.total LIMIT 2000`))
        .map(r=>({...r,total:Number(r.total),facturado:Number(r.facturado),pagos:r.pagos.map(x=>({...x,monto:Number(x.monto)}))}));
    },
    async solicitudesEscaladas(){return (await q(`SELECT s.*,c.razon_social,c.ruc FROM solicitudes_credito s JOIN clientes c USING(id_cliente) WHERE s.estado='ESCALADA_JEFATURA_FINANZAS' ORDER BY s.creado_en`)).map(normalizar);},
    async setEstadoPedido(id,estado){await q('UPDATE pedidos SET estado=$2 WHERE id_pedido=$1',[id,estado]);},
    // Stock físico reservado al pedido que SIGUE liberado por Calidad y vigente a la fecha de la simulación (un lote bloqueado o vencido no cuenta).
    async reservadoStock(id,hoy){
      return (await q(`SELECT l.id_producto,SUM(r.cajas)::int AS cajas FROM reservas_stock r JOIN stock_lotes l ON l.id_lote=r.id_lote WHERE r.id_pedido=$1 AND l.calidad='LIBERADO' AND l.fecha_vencimiento>$2::date GROUP BY l.id_producto ORDER BY l.id_producto`,[id,hoy]))
        .map(r=>({id_producto:r.id_producto,cajas:Number(r.cajas)}));
    },
    // Lo despachado sale del inventario: primero del stock reservado al pedido (lote por lote) y, si hace falta, de la producción asignada.
    // Mismo criterio que reservadoStock: solo cuentan lotes que SIGUEN liberados por Calidad y vigentes en la fecha, y solo la producción
    // ya LIBERADA por Calidad. Si el inventario no alcanza se aborta (la transacción se revierte): nunca se descuenta lo que no existe.
    // La reserva se libera en la misma cantidad, así el stock libre de otros pedidos no cambia.
    async descontarStock(id,lineas,fecha){
      for(const l of lineas){
        let resto=Number(l.cajas);
        const reservas=await q(`SELECT r.id_reserva,r.id_lote,r.cajas FROM reservas_stock r JOIN stock_lotes s ON s.id_lote=r.id_lote
          WHERE r.id_pedido=$1 AND s.id_producto=$2 AND s.calidad='LIBERADO' AND s.fecha_vencimiento>$3::date ORDER BY r.id_reserva FOR UPDATE OF r`,[id,l.id_producto,fecha]);
        for(const r of reservas){
          if(resto<=0)break;
          const n=Math.min(resto,Number(r.cajas));
          await q('UPDATE stock_lotes SET cajas=cajas-$2,actualizado_en=now() WHERE id_lote=$1',[r.id_lote,n]);
          if(n===Number(r.cajas))await q('DELETE FROM reservas_stock WHERE id_reserva=$1',[r.id_reserva]);
          else await q('UPDATE reservas_stock SET cajas=cajas-$2 WHERE id_reserva=$1',[r.id_reserva,n]);
          resto-=n;
        }
        if(resto>0){
          const asignadas=await q(`SELECT a.id_asignacion,a.id_plan,a.cajas FROM asignaciones_produccion a JOIN plan_produccion p ON p.id_plan=a.id_plan
            WHERE a.id_pedido=$1 AND p.id_producto=$2 AND a.estado='LIBERADA' ORDER BY a.id_asignacion FOR UPDATE OF a`,[id,l.id_producto]);
          for(const a of asignadas){
            if(resto<=0)break;
            const n=Math.min(resto,Number(a.cajas));
            await q('UPDATE plan_produccion SET cajas=cajas-$2 WHERE id_plan=$1',[a.id_plan,n]);
            if(n===Number(a.cajas))await q('DELETE FROM asignaciones_produccion WHERE id_asignacion=$1',[a.id_asignacion]);
            else await q('UPDATE asignaciones_produccion SET cajas=cajas-$2 WHERE id_asignacion=$1',[a.id_asignacion,n]);
            resto-=n;
          }
        }
        if(resto>0)falla(`Inventario insuficiente de ${l.id_producto}: faltan ${resto} cajas de stock liberado o de producción liberada por Calidad.`,409);
      }
    },
    // Deuda vigente del cliente (crédito comprometido): baja cuando se cobra.
    async ajustarDeuda(idCliente,monto){
      await q('UPDATE clientes SET deuda_vigente=GREATEST(0,deuda_vigente+$2) WHERE id_cliente=$1',[idCliente,monto]);
    },
    // Lotes de stock asignados al pedido (de dónde sale cada caja en el picking), con su almacén y estado de calidad.
    async lotesReservados(id){
      return (await q(`SELECT s.id_lote,s.id_producto,s.almacen,s.calidad,s.fecha_vencimiento::text AS fecha_vencimiento,r.cajas FROM reservas_stock r
        JOIN stock_lotes s ON s.id_lote=r.id_lote WHERE r.id_pedido=$1 ORDER BY s.id_producto,s.fecha_vencimiento,s.id_lote`,[id]))
        .map(r=>({id_lote:r.id_lote,id_producto:r.id_producto,almacen:r.almacen,calidad:r.calidad,fecha_vencimiento:r.fecha_vencimiento,cajas:Number(r.cajas)}));
    },
    // Cajas que dependen de producción (orden asignada) y el día en que quedan disponibles.
    // estado: CONDICIONAL (pendiente de Calidad) o LIBERADA (Calidad la liberó y ya puede prepararse y despacharse).
    async produccionAsignada(id){
      return (await q(`SELECT a.id_asignacion,a.id_plan,pl.id_producto,a.cajas,a.estado,pl.fecha_disponibilidad::text AS fecha_disponibilidad
          FROM asignaciones_produccion a JOIN plan_produccion pl ON pl.id_plan=a.id_plan WHERE a.id_pedido=$1 ORDER BY a.id_asignacion`,[id]))
        .map(r=>({id_asignacion:r.id_asignacion,id_plan:r.id_plan,id_producto:r.id_producto,cajas:Number(r.cajas),estado:r.estado,fecha_disponibilidad:r.fecha_disponibilidad}));
    },
    // Calidad (QM) libera las asignaciones de producción indicadas; no cambia ninguna otra tabla comercial.
    async liberarProduccion(id,ids){
      await q(`UPDATE asignaciones_produccion SET estado='LIBERADA' WHERE id_pedido=$1 AND id_asignacion=ANY($2::bigint[])`,[id,ids]);
    }
  };
}

// Cada acción es una sola transacción: o se registra todo (documento, estado y bitácora) o nada.
export async function conRepo(funcion,{lectura=false}={}){
  const cn=await db().connect();
  try{
    await cn.query('BEGIN');
    const r=await funcion(repoPg(cn,{bloquear:!lectura}));
    await cn.query('COMMIT');
    return r;
  }catch(e){try{await cn.query('ROLLBACK');}catch{}throw e;}
  finally{cn.release();}
}
