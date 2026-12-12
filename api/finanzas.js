import {registrarProductoProveedor,ordenDesdeCatalogo,facturaDesdeOrden} from '../lib/catalogo.js';
// Panel de la Jefatura de Finanzas (actor humano externo, no un agente): recibe los casos que exceden la facultad del
// Agente de Finanzas con el expediente armado, decide, fija los topes, ve el reporte de decisiones y excepciones y puede
// revertir una decisión del agente. También expone tareas periódicas del agente (abonos sin identificar).
import {enSimulacion,consulta} from '../lib/db.js';
import {respuesta,errorJson,metodo,falla} from '../lib/http.js';
import {conRepo} from '../lib/recorrido-db.js';
import {recibirAbono} from '../lib/recorrido.js';
import {panelCobranza,revisarCartera,registrarPromesaPago,solicitarProrroga,conciliarExtracto,proyectarFlujoCaja} from '../lib/finanzas-fase2.js';
import {registrarProveedor,cambiarCuentaProveedor,emitirOrdenCompra,registrarRecepcionCompra,registrarFacturaProveedor,solicitarAprobacionDiferencia,proponerLotePago,aplicarPagoLote,
  solicitarGasto,contabilizar,prepararCierre,firmarCierre,indicadoresGerenciales,analisisVariacion,revisarLineasCredito,acreditarPagoPrevio,casoDemoEgresos,panelEgresos} from '../lib/finanzas-fase3.js';
import {panelJefatura,decidirEscalamiento,fijarParametro,revertirDecision,revisarAbonosPorIdentificar,decidirLineaEscalada} from '../lib/finanzas.js';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const id=(v,nombre)=>{if(typeof v!=='string'||!UUID.test(v))falla(`${nombre} inválido.`);return v;};
// El actor lo fija el servidor (no el navegador): en la demo es la Jefatura de Finanzas.
const JEFA='Jefatura de Finanzas (demo)';
const texto=(v,max=500)=>String(v??'').slice(0,max);
const acciones={
  decidir_caso:x=>decidirEscalamiento,
  decidir_linea:x=>decidirLineaEscalada,
  fijar_parametro:x=>fijarParametro,
  revertir:x=>revertirDecision,
  revisar_abonos:x=>revisarAbonosPorIdentificar,
  abono_banco:x=>recibirAbono,
  // Fase 2
  revisar_cartera:x=>revisarCartera,
  promesa_pago:x=>registrarPromesaPago,
  prorroga:x=>solicitarProrroga,
  conciliar_extracto:x=>conciliarExtracto,
  proyectar_caja:x=>proyectarFlujoCaja,
  // Fase 3
  proveedor:x=>registrarProveedor,cuenta_proveedor:x=>cambiarCuentaProveedor,orden_compra:x=>ordenDesdeCatalogo,catalogo:x=>registrarProductoProveedor,recepcion_compra:x=>registrarRecepcionCompra,
  factura_proveedor:x=>facturaDesdeOrden,aprobar_diferencia:x=>solicitarAprobacionDiferencia,proponer_lote:x=>proponerLotePago,aplicar_pago:x=>aplicarPagoLote,
  gasto:x=>solicitarGasto,contabilizar:x=>contabilizar,preparar_cierre:x=>prepararCierre,firmar_cierre:x=>firmarCierre,indicadores:x=>indicadoresGerenciales,
  analisis_variacion:x=>analisisVariacion,revisar_lineas:x=>revisarLineasCredito,pago_previo:x=>acreditarPagoPrevio,caso_demo_egresos:x=>casoDemoEgresos
};
const argumentos={
  decidir_caso:x=>({id_caso:id(x.id_caso,'Caso'),decision:x.decision,comentario:texto(x.comentario),id_pedido:x.id_pedido?id(x.id_pedido,'Pedido'):undefined}),
  decidir_linea:x=>({id_solicitud:id(x.id_solicitud,'Solicitud'),decision:x.decision,monto:Number(x.monto),plazo:Number(x.plazo_dias),motivo:texto(x.motivo)}),
  fijar_parametro:x=>({clave:texto(x.clave,60),valor:x.valor}),
  revertir:x=>({tipo:x.tipo,id_documento:id(x.id_documento,'Documento'),id_pedido:x.id_pedido?id(x.id_pedido,'Pedido'):undefined,motivo:texto(x.motivo)}),
  revisar_abonos:()=>({}),
  // ABONO_RECIBIDO del extracto sin pedido: queda por identificar (no se aplica).
  abono_banco:x=>({monto:Number(x.monto),fecha:x.fecha,referencia:texto(x.referencia,120),titular:texto(x.titular,120)}),
  revisar_cartera:()=>({}),
  promesa_pago:x=>({id_cxc:id(x.id_cxc,'Cuenta por cobrar'),fecha:texto(x.fecha,10),monto:x.monto==null||x.monto===''?undefined:Number(x.monto)}),
  prorroga:x=>({id_cxc:id(x.id_cxc,'Cuenta por cobrar'),dias:Number(x.dias),motivo:texto(x.motivo)}),
  conciliar_extracto:x=>({lineas:x.lineas,referencia:texto(x.referencia,60),saldo_inicial:x.saldo_inicial==null?null:Number(x.saldo_inicial),saldo_final:x.saldo_final==null?null:Number(x.saldo_final)}),
  proyectar_caja:x=>({saldo_inicial:x.saldo_inicial==null||x.saldo_inicial===''?undefined:Number(x.saldo_inicial)}),
  // Fase 3: el cuerpo trae solo datos; las fechas y los importes los valida cada regla.
  proveedor:x=>({ruc:texto(x.ruc,11),razon_social:texto(x.razon_social,160),cuenta_bancaria:texto(x.cuenta_bancaria,30)}),
  cuenta_proveedor:x=>({id_proveedor:id(x.id_proveedor,'Proveedor'),cuenta_bancaria:texto(x.cuenta_bancaria,30)}),
  orden_compra:x=>({id_item:id(x.id_item,'Producto'),origen:texto(x.origen,20),cantidad:Number(x.cantidad)}),
  catalogo:x=>({id_proveedor:id(x.id_proveedor,'Proveedor'),producto:texto(x.producto,200),precio_unitario:Number(x.precio_unitario)}),
  recepcion_compra:x=>({id_oc:id(x.id_oc,'Orden de compra'),cantidad:Number(x.cantidad),fecha:x.fecha?texto(x.fecha,10):undefined,recibido_por:texto(x.recibido_por,80)}),
  factura_proveedor:x=>({id_proveedor:id(x.id_proveedor,'Proveedor'),id_oc:id(x.id_oc,'Orden de compra'),numero:texto(x.numero,40),cantidad:Number(x.cantidad),precio_unitario:Number(x.precio_unitario),
    fecha:texto(x.fecha,10),vencimiento:texto(x.vencimiento,10),reemplaza:x.reemplaza?id(x.reemplaza,'Factura a reemplazar'):undefined}),
  aprobar_diferencia:x=>({id_factura:id(x.id_factura,'Factura de proveedor'),motivo:texto(x.motivo)}),
  proponer_lote:x=>({caja_disponible:x.caja_disponible==null||x.caja_disponible===''?undefined:Number(x.caja_disponible)}),
  aplicar_pago:x=>({id_lote:id(x.id_lote,'Lote de pago'),referencia_banco:texto(x.referencia_banco,60),fecha:x.fecha?texto(x.fecha,10):undefined}),
  gasto:x=>({id_proveedor:id(x.id_proveedor,'Proveedor'),concepto:texto(x.concepto,200),monto:Number(x.monto),solicitante:'Agente de Mantenimiento'}),
  contabilizar:()=>({}),
  preparar_cierre:x=>({periodo:x.periodo?texto(x.periodo,7):undefined}),
  firmar_cierre:x=>({id_cierre:id(x.id_cierre,'Cierre')}),
  indicadores:()=>({}),
  analisis_variacion:x=>({periodo_anterior:texto(x.periodo_anterior,7),periodo_actual:texto(x.periodo_actual,7),ventas0:x.ventas0,utilidad0:x.utilidad0,ventas1:x.ventas1,utilidad1:x.utilidad1,rubros:x.rubros}),
  revisar_lineas:()=>({}),
  pago_previo:x=>({id_pedido:id(x.id_pedido,'Pedido'),monto:Number(x.monto),referencia:texto(x.referencia,120),titular:texto(x.titular,120)}),
  caso_demo_egresos:x=>({caja_disponible:x.caja_disponible==null||x.caja_disponible===''?undefined:Number(x.caja_disponible)})
};
// Quién actúa en cada acción. Lo fija el servidor, no el navegador. La Jefatura de Finanzas (persona) SOLO decide casos escalados,
// líneas escaladas, topes, reversiones y la firma del cierre; todo lo operativo lo hace el Agente de Finanzas u otra área.
const JEFATURA_DECIDE=new Set(['decidir_caso','decidir_linea','fijar_parametro','revertir','firmar_cierre']);
const ACTOR={catalogo:'Proveedor',factura_proveedor:'Proveedor',promesa_pago:'Agente Comercial',prorroga:'Agente Comercial',conciliar_extracto:'Extracto bancario',
  recepcion_compra:'Agente de Almacén',pago_previo:'Extracto bancario',abono_banco:'Extracto bancario',gasto:'Agente de Mantenimiento'};
const actorDe=(accion,body)=>JEFATURA_DECIDE.has(accion)?JEFA
  :accion==='orden_compra'?(body.origen==='MANTENIMIENTO'?'Agente de Mantenimiento':'Agente de Planeamiento')
  :ACTOR[accion]||'Agente de Finanzas';

// Fase 3 incluye las anteriores; si sql/09 aún no se ejecutó, el panel sigue funcionando con la Fase 2 (sin egresos).
async function configurar(sesion){
  try{await consulta('SELECT public.demo_fin3_configurar($1::uuid)',[sesion]);
    await consulta('SELECT public.demo_fin4_configurar($1::uuid)',[sesion]).catch(()=>{}); /* sql/10 */return true;}
  catch(e){if(e.code!=='42883')throw e;await consulta('SELECT public.demo_fin2_configurar($1::uuid)',[sesion]);return false;}
}
const panelCompleto=async(repo)=>({...(await panelJefatura(repo)),casos_agente:await repo.listar('casos_finanzas',{responsable:'Agente de Finanzas'}),cobranza:await panelCobranza(repo),
  egresos:await repo.tieneFase3?.()===false?null:await panelEgresos(repo)});

async function atender(req,res){
  try{
    metodo(req,['GET','POST']);
    await configurar(req.headers['x-demo-session']);
    if(req.method==='GET')return respuesta(res,200,{ok:true,panel:await conRepo(panelCompleto,{lectura:true})});
    const accion=req.body?.accion;
    if(!Object.hasOwn(acciones,accion))falla('Acción no reconocida.');
    const args={...argumentos[accion](req.body||{}),actor:actorDe(accion,req.body||{})};
    const resultado=await conRepo(repo=>acciones[accion]()(repo,args));
    respuesta(res,200,{ok:true,resultado,panel:await conRepo(panelCompleto,{lectura:true})});
  }catch(err){errorJson(res,err);}
}

export default async function handler(req,res){
  try{await enSimulacion(req,()=>atender(req,res));}catch(err){errorJson(res,err);}
}
