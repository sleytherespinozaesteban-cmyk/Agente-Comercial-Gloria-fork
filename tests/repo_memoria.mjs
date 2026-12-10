// Repositorio en memoria para probar el recorrido sin base de datos. Imita lo que garantiza PostgreSQL en sql/06:
// la promesa original no se puede reescribir y la bitácora solo admite altas.
const TABLAS=['promesas_entrega','preparaciones','solicitudes_cambio_entrega','guias_remision','recepciones','facturas','cuentas_por_cobrar','cobros','conciliaciones','bitacora_eventos','liberaciones_calidad',
  'notas_credito','casos_finanzas','abonos','condiciones_facturacion','pagos','promesas_pago','prorrogas','extractos_bancarios','proyecciones_caja',
  'proveedores','ordenes_compra','recepciones_compra','facturas_proveedor','cuentas_por_pagar','lotes_pago','pagos_proveedor','solicitudes_gasto','asientos','cierres_periodo'];
const clonar=x=>JSON.parse(JSON.stringify(x));
const valido=(r,fecha)=>(r.calidad||'LIBERADO')==='LIBERADO'&&(!r.vence||!fecha||r.vence>fecha);

// costos: costo por caja y margen mínimo por producto (productos.costo y productos.margen_minimo en PostgreSQL).
const COSTOS={'PRD-001':{costo:42,margen_minimo:15},'PRD-002':{costo:40,margen_minimo:15},'PRD-003':{costo:44,margen_minimo:25}};
export function repoMemoria({pedido,reservado=[],produccion:asignada=[],clientes=[],historial={},costos=COSTOS}){
  // La producción nace CONDICIONAL (pendiente de Calidad); solo la LIBERADA puede prepararse y despacharse.
  const produccion=asignada.map(p=>({id_asignacion:'ASIG-'+p.id_producto,id_plan:'PLAN-'+p.id_producto,estado:'CONDICIONAL',...p}));
  const t=Object.fromEntries(TABLAS.map(n=>[n,[]]));
  let n=0;
  const inventario={salidas:[],deuda:0};
  return {
    pedidoActual:pedido,tablas:t,inventario,lotes:reservado,
    // Igual que en PostgreSQL: lo despachado consume primero la reserva de stock y luego la producción asignada.
    // Mismo criterio que PostgreSQL: solo lotes liberados y vigentes en la fecha, y solo producción liberada; si no alcanza, falla.
    async descontarStock(id,lineas,fecha){
      for(const l of lineas){
        let resto=l.cajas;
        const validas=[...reservado.filter(r=>valido(r,fecha)),...produccion.filter(p=>p.estado==='LIBERADA')];
        for(const r of validas.filter(x=>x.id_producto===l.id_producto)){
          const u=Math.min(resto,r.cajas);r.cajas-=u;resto-=u;
        }
        if(resto>0)throw new Error(`Inventario insuficiente de ${l.id_producto}: faltan ${resto} cajas`);
        inventario.salidas.push({...l});
      }
      for(const lista of [reservado,produccion])for(let i=lista.length-1;i>=0;i--)if(lista[i].cajas<=0)lista.splice(i,1);
    },
    // Lotes asignados al pedido (picking): por defecto un lote por producto en el Almacén Central.
    async lotesReservados(){return clonar(reservado.map(r=>({id_lote:r.id_lote||'LOT-'+r.id_producto,id_producto:r.id_producto,almacen:r.almacen||'Almacén Central',calidad:r.calidad||'LIBERADO',fecha_vencimiento:r.vence||'2027-06-30',cajas:r.cajas})));},
    async ajustarDeuda(idCliente,monto){inventario.deuda=Math.round((inventario.deuda+monto)*100)/100;},
    async pedido(id){return id===pedido.id_pedido?clonar(pedido):null;},
    async datos(){
      return {preparaciones:clonar(t.preparaciones),promesas:clonar(t.promesas_entrega),solicitudes:clonar(t.solicitudes_cambio_entrega),
        guias:clonar(t.guias_remision),recepciones:clonar(t.recepciones),facturas:clonar(t.facturas),cxc:clonar(t.cuentas_por_cobrar),
        cobros:clonar(t.cobros),conciliaciones:clonar(t.conciliaciones),bitacora:clonar(t.bitacora_eventos),liberaciones:clonar(t.liberaciones_calidad),
        notas_credito:clonar(t.notas_credito),casos:clonar(t.casos_finanzas),abonos:clonar(t.abonos.filter(x=>x.id_pedido)),condicion:clonar(t.condiciones_facturacion[0]||null),pagos:clonar(t.pagos)};
    },
    // ---- Agente de Finanzas (imita sql/07_finanzas.sql) ----
    ajustes:{},solicitudes:[],clientes,
    async parametros(){return clonar(this.ajustes);},
    async guardarParametro(clave,valor){this.ajustes[clave]=valor;},
    async listar(tabla,filtro={}){return clonar(t[tabla].filter(f=>Object.entries(filtro).every(([k,v])=>f[k]===v)));},
    async liberarReservas(){inventario.reservas_liberadas=true;reservado.length=0;},
    async insertarPago(f){return this.insertar('pagos',{estado:'PENDIENTE',...f});},
    async actualizarPago(id,c){return this.actualizar('pagos',id,c);},
    async cliente(id){return clonar(clientes.find(c=>c.id_cliente===id)||null);},
    async historialCliente(id){return clonar(historial[id]||[]);},
    async solicitud(id){return clonar(this.solicitudes.find(s=>s.id_solicitud===id)||null);},
    async insertarSolicitud(f){const s={id_solicitud:`sol-${++n}`,...clonar(f)};this.solicitudes.push(s);return clonar(s);},
    async actualizarSolicitud(id,c,esperado){const s=this.solicitudes.find(x=>x.id_solicitud===id);if(!s||(esperado&&s.estado!==esperado))return null;Object.assign(s,clonar(c));return clonar(s);},
    async activarLinea(id,monto,plazo){const c=clientes.find(x=>x.id_cliente===id);c.linea_credito=Math.max(Number(c.linea_credito||0),monto);c.plazo_credito_dias=plazo;},
    // ---- Fase 2 (sql/08_finanzas_fase2.sql) ----
    async cartera(){
      return clonar(t.cuentas_por_cobrar.map(c=>{const f=t.facturas.find(x=>x.id===c.id_factura)||{};
        const pagos=t.cobros.filter(b=>b.id_cxc===c.id).map(b=>b.fecha).sort();
        return {...c,id_cliente:pedido.id_cliente,numero:f.numero,fecha:f.fecha,total:c.monto,fecha_pago:Number(c.saldo)===0?pagos.at(-1)||null:null};}));
    },
    async clientesSuspendidos(){return clonar(clientes.filter(c=>c.credito_suspendido).map(c=>({id_cliente:c.id_cliente})));},
    async suspenderCredito(id,susp,motivo){const c=clientes.find(x=>x.id_cliente===id);if(c){c.credito_suspendido=susp;c.motivo_suspension=motivo;}},
    async movimientosErp(){
      const cobros=t.cobros.map(b=>{const ab=t.abonos.find(x=>x.id_cxc===b.id_cxc&&x.monto===b.monto&&x.fecha===b.fecha);
        const f=t.facturas.find(x=>x.id===t.cuentas_por_cobrar.find(c=>c.id===b.id_cxc)?.id_factura);return {id:b.id,referencia:ab?.referencia||f?.numero||'',monto:b.monto,fecha:b.fecha};});
      const previos=t.abonos.filter(x=>!x.id_cxc&&x.id_pedido&&x.estado==='APLICADO').map(x=>({id:x.id,referencia:x.referencia||'ABONO-'+x.id,monto:x.monto,fecha:x.fecha}));
      const pagos=t.pagos_proveedor.map(p=>({id:p.id,referencia:p.referencia_banco||p.numero,monto:-p.monto,fecha:p.fecha}));
      return clonar([...cobros,...previos,...pagos]);
    },
    // ---- Fase 3 (sql/09_finanzas_fase3.sql) ----
    async costos(){return clonar(costos);},
    async clientesConLinea(){return clonar(clientes.filter(c=>Number(c.linea_credito)>0).map(c=>({id_cliente:c.id_cliente})));},
    async solicitudesDeCliente(id){return clonar(this.solicitudes.filter(s=>s.id_cliente===id));},
    async cobrosEsperados(){return clonar([{id_pedido:pedido.id_pedido,total:pedido.total,facturado:t.facturas.reduce((x,f)=>x+Number(f.total),0),pagos:t.pagos}].filter(x=>x.pagos.length));},
    async solicitudesEscaladas(){return clonar(this.solicitudes.filter(s=>s.estado==='ESCALADA_JEFATURA_FINANZAS'));},
    async insertar(tabla,fila){const f=clonar({id:`${tabla}-${++n}`,creado_en:new Date(Date.now()+n).toISOString(),...fila});
      if(tabla==='condiciones_facturacion'&&t[tabla].some(x=>x.id_pedido===f.id_pedido))throw new Error('La condición de facturación ya fue autorizada.');t[tabla].push(f);return clonar(f);},
    async actualizar(tabla,id,cambios){
      if(tabla==='bitacora_eventos')throw new Error('La bitácora es de solo lectura');
      const f=t[tabla].find(x=>x.id===id);
      if(tabla==='promesas_entrega'&&f.tipo==='ORIGINAL'&&('lineas' in cambios||'tipo' in cambios))throw new Error('La promesa original está congelada');
      Object.assign(f,clonar(cambios));return clonar(f);
    },
    async setEstadoPedido(id,estado){pedido.estado=estado;},
    // Un lote cuenta solo si sigue liberado por Calidad y vigente en la fecha (por defecto liberado y sin vencimiento).
    async reservadoStock(id,fecha){return clonar(reservado.filter(r=>valido(r,fecha)));},
    async produccionAsignada(){return clonar(produccion);},
    async liberarProduccion(id,ids){for(const p of produccion)if(ids.includes(p.id_asignacion))p.estado='LIBERADA';}
  };
}
