// Acciones del Agente de Finanzas (Fase 1). Sin IA y sin SQL: usan el repo inyectado (PostgreSQL en finanzas-db.js,
// memoria en las pruebas), deciden con las reglas puras de finanzas-reglas.js y dejan cada paso en la bitácora con la
// regla aplicada. Lo que excede la facultad del agente se escala a la Jefatura de Finanzas (actor humano) con el caso armado.
import {falla} from './http.js';
import {fechaLimaHoy,sumarDias} from './rules.js';
import {montoDocumento} from './postpedido.js';
import {parametrosEfectivos,validarParametro,listarParametros} from './finanzas-parametros.js';
import {registrarEvento} from './finanzas-eventos.js';
import {AGENTE_FINANZAS,JEFATURA_FINANZAS,rechazarDecisionIA,validarQuienDecide,creditoDisponible,validarSolicitudLinea,armarExpediente,decidirLinea,
  validarDecisionLinea,ofertaVencida,cronogramaPagos,recalcularCronograma,verificarPOD,alertaSinFactura,elegirCuenta,abonoPorEscalar,
  rutaDiscrepancia,transicionCaso,validarNotaCredito,facultadNotaCredito,efectoNotaCredito,validarCancelacion} from './finanzas-reglas.js';

const dinero=n=>Math.round((Number(n)+Number.EPSILON)*100)/100;
const soles=n=>`S/ ${dinero(n).toFixed(2)}`;
const f10=f=>typeof f==='string'?f.slice(0,10):new Date(f).toISOString().slice(0,10);
const rellenar=n=>String(n).padStart(3,'0');
const regla=f=>{try{return f();}catch(e){if(e.status)throw e;falla(e.message);}};
const reloj=a=>a?.hoy||fechaLimaHoy();
const ahoraDe=a=>a?.ahora||new Date().toISOString();
const totalCajas=l=>(l||[]).reduce((t,x)=>t+Number(x.cajas),0);
export async function parametros(repo){return parametrosEfectivos(repo.parametros?await repo.parametros():{});}
const evento=(repo,hoy,x)=>registrarEvento(repo,{hoy,...x});

// ======================= FIN-01 · Crédito disponible por pedido =======================
// Se consulta al elegir pago y al confirmar. La deuda se compromete en la transacción de confirmación (service.js).
export async function consultarCredito(repo,a){
  const c=await repo.cliente(a.id_cliente);
  if(!c)falla('Cliente inexistente.',404);
  const r=creditoDisponible({linea:c.linea_credito,deuda:c.deuda_vigente,total:a.total,suspendido:!!c.credito_suspendido,motivo_suspension:c.motivo_suspension});
  await evento(repo,reloj(a),{evento:'CONSULTA_CREDITO',id_pedido:a.id_pedido||null,id_documento:a.id_cotizacion||c.id_cliente,actor:AGENTE_FINANZAS,
    accion:`Crédito ${r.resultado} (${a.momento||'consulta'}): disponible ${soles(r.disponible)} frente a ${soles(r.total)}`,regla:r.regla,nivel:r.nivel,detalle:{...r,momento:a.momento||null}});
  return r;
}

// ======================= FIN-02 · Línea de crédito =======================
export async function solicitarLinea(repo,a){
  const P=await parametros(repo),hoy=reloj(a),ahora=ahoraDe(a);
  const c=await repo.cliente(a.id_cliente);
  if(!c)falla('Cliente inexistente.',404);
  const sol=regla(()=>validarSolicitudLinea({ruc:c.ruc,monto:a.monto,plazo:Number(a.plazo),linea_actual:c.linea_credito},P));
  const expediente=armarExpediente({cliente:c,facturas:await repo.historialCliente(c.id_cliente),hoy});
  const d=decidirLinea({solicitud:sol,expediente},P);
  const base={id_cliente:c.id_cliente,monto_solicitado:sol.monto,plazo_solicitado:sol.plazo,expediente,regla:d.regla,nivel:d.nivel,comentario:d.motivo};
  let s;
  if(d.decision==='APROBAR'){
    s=await repo.insertarSolicitud({...base,estado:'OFERTADO',monto_ofrecido:d.monto,plazo_ofrecido:d.plazo,responsable:AGENTE_FINANZAS,decidido_en:ahora});
  }else{
    s=await repo.insertarSolicitud({...base,estado:'ESCALADA_JEFATURA_FINANZAS',responsable:JEFATURA_FINANZAS});
  }
  await evento(repo,hoy,{evento:'SOLICITUD_CREDITO',id_documento:s.id_solicitud,actor:a.actor||'Agente Comercial',agente:'Agente Comercial',rol:'Comercial',
    accion:`Solicitud de línea ${sol.tipo==='NUEVA'?'nueva':'ampliada'} por ${soles(sol.monto)} a ${sol.plazo} días`,regla:'FIN-02: solicitud validada (RUC, monto, plazo).',nivel:'N1',detalle:{tipo:sol.tipo,id_cliente:c.id_cliente}});
  if(d.decision==='APROBAR'){
    await evento(repo,hoy,{evento:'DECISION_FINANZAS',id_documento:s.id_solicitud,accion:`Aprobó y ofertó línea de ${soles(d.monto)} a ${d.plazo} días (falta la aceptación del cliente)`,regla:d.regla,nivel:d.nivel,detalle:{decision:d.decision,expediente}});
    return {decision:'APROBAR',solicitud:s,mensaje:`El Agente de Finanzas aprobó una línea de ${soles(d.monto)} a ${d.plazo} días. Falta que el cliente acepte la oferta; recién entonces se activa.`};
  }
  await evento(repo,hoy,{evento:'ESCALAMIENTO_FINANZAS',id_documento:s.id_solicitud,accion:`Escaló la solicitud a la Jefatura de Finanzas: ${d.motivo}`,regla:d.regla,nivel:'N4',detalle:{motivo:d.motivo,expediente}});
  return {decision:'ESCALAR',solicitud:s,mensaje:`La solicitud excede la facultad del Agente de Finanzas (${d.motivo}) y pasó a la Jefatura de Finanzas con el expediente armado. La línea actual no cambia.`};
}

// La Jefatura de Finanzas decide lo escalado: aprueba, contraoferta o rechaza con motivo.
export async function decidirLineaEscalada(repo,a){
  rechazarDecisionIA(a.origen);
  const P=await parametros(repo),hoy=reloj(a);
  const s=await repo.solicitud(a.id_solicitud);
  if(!s)falla('Solicitud inexistente.',404);
  // PENDIENTE_FINANZAS: solicitudes creadas antes del Agente de Finanzas; se tratan como escaladas.
  if(!['ESCALADA_JEFATURA_FINANZAS','PENDIENTE_FINANZAS'].includes(s.estado))falla('Esta solicitud no está escalada a la Jefatura de Finanzas.');
  regla(()=>validarQuienDecide({escalado_por:AGENTE_FINANZAS,decide:a.actor}));
  const c=await repo.cliente(s.id_cliente);
  const x=regla(()=>validarDecisionLinea({decision:a.decision,monto:a.monto,plazo:Number(a.plazo),motivo:a.motivo,linea_actual:c.linea_credito},P));
  const cambios=x.decision==='RECHAZAR'
    ?{estado:'RECHAZADA_FINANZAS',comentario:String(a.motivo).slice(0,500),responsable:a.actor,decidido_en:ahoraDe(a)}
    :{estado:'OFERTADO',monto_ofrecido:x.monto,plazo_ofrecido:x.plazo,comentario:String(a.motivo||'').slice(0,500),responsable:a.actor,decidido_en:ahoraDe(a)};
  const r=await repo.actualizarSolicitud(s.id_solicitud,cambios,s.estado);
  if(!r)falla('La solicitud ya fue decidida.');
  await evento(repo,hoy,{evento:'DECISION_JEFATURA_FINANZAS',id_documento:s.id_solicitud,agente:JEFATURA_FINANZAS,rol:'Jefatura de Finanzas',actor:a.actor,
    accion:x.decision==='RECHAZAR'?`Rechazó la línea: ${a.motivo}`:`${x.decision==='APROBAR'?'Aprobó':'Contraofertó'} ${soles(x.monto)} a ${x.plazo} días`,regla:'FIN-02: decisión humana sobre el tope.',nivel:'N4',detalle:{...x,motivo:a.motivo||null}});
  return {solicitud:r,mensaje:x.decision==='RECHAZAR'?'La Jefatura de Finanzas rechazó la línea; Comercial debe informarlo al cliente con el motivo.':`La Jefatura de Finanzas ofreció ${soles(x.monto)} a ${x.plazo} días. Falta la aceptación del cliente.`};
}

// El cliente acepta o no la oferta. Solo al aceptar (y dentro de la vigencia) se activa la línea; nunca se reduce.
export async function responderOfertaLinea(repo,a){
  const P=await parametros(repo),hoy=reloj(a);
  const s=await repo.solicitud(a.id_solicitud);
  if(!s)falla('Solicitud inexistente.',404);
  if(s.estado!=='OFERTADO')falla('Esta solicitud no tiene una oferta pendiente de aceptación.');
  if(a.aceptar&&ofertaVencida({ofrecido_en:s.decidido_en,ahora:ahoraDe(a)},P)){
    await repo.actualizarSolicitud(s.id_solicitud,{estado:'OFERTA_VENCIDA'},'OFERTADO');
    await evento(repo,hoy,{evento:'DECISION_FINANZAS',id_documento:s.id_solicitud,accion:'La oferta de línea venció sin aceptación',regla:`FIN-02: vigencia de la oferta ${P.vigencia_oferta_horas} h.`,nivel:'N3'});
    falla(`La oferta venció (vigencia de ${P.vigencia_oferta_horas} h). Comercial debe pedir una nueva evaluación.`);
  }
  const r=await repo.actualizarSolicitud(s.id_solicitud,{estado:a.aceptar?'ACEPTADA_CLIENTE':'RECHAZADA_CLIENTE',respondido_cliente_en:ahoraDe(a)},'OFERTADO');
  if(!r)falla('La oferta ya fue procesada.');
  if(a.aceptar)await repo.activarLinea(s.id_cliente,Number(s.monto_ofrecido),Number(s.plazo_ofrecido));
  await evento(repo,hoy,{evento:'DECISION_FINANZAS',id_documento:s.id_solicitud,agente:'Cliente',rol:'Cliente',actor:a.actor||'Cliente (demo)',
    accion:a.aceptar?`Aceptó la oferta: línea activa de ${soles(s.monto_ofrecido)} a ${s.plazo_ofrecido} días`:'Rechazó la oferta de línea',regla:'FIN-02: la línea se activa solo con la aceptación del cliente; nunca se reduce.',nivel:'N3'});
  return {mensaje:a.aceptar?`Crédito activado: ${soles(s.monto_ofrecido)} a ${s.plazo_ofrecido} días.`:'Cliente rechazó la oferta de crédito; puede comprar al contado.'};
}

// ======================= FIN-03 · Cronograma de cobros =======================
// Ante PEDIDO_CONFIRMADO: genera los pagos esperados (la deuda ya se comprometió en la misma transacción).
export async function alConfirmarPedido(repo,a){
  const P=await parametros(repo),hoy=reloj(a);
  const c=regla(()=>cronogramaPagos({forma_pago:a.forma_pago,total:a.total,hoy,plazo_dias:a.plazo_dias,entregas:a.entregas},P));
  for(const p of c.pagos)await repo.insertarPago({id_pedido:a.id_pedido,...p});
  await evento(repo,hoy,{evento:'PEDIDO_CONFIRMADO',id_pedido:a.id_pedido,agente:'Agente Comercial',rol:'Comercial',actor:'Agente Comercial',
    accion:`Pedido confirmado (${a.forma_pago}, ${soles(a.total)}): ${c.pagos.length} cobro(s) esperado(s)`,regla:c.regla,nivel:'N3',
    detalle:{pagos:c.pagos,deuda_comprometida:c.deuda_a_comprometer,modo_facturacion:P.modo_facturacion,compuerta_financiera:P.compuerta_financiera}});
  return c;
}
// Jefatura Comercial autoriza una sola vez la condición de facturación del pedido.
export async function autorizarCondicionFacturacion(repo,a){
  const hoy=reloj(a),modo=regla(()=>validarParametro('modo_facturacion',a.modo));
  const {d}=await cargar(repo,a.id_pedido);
  if(d.condicion)falla(`La condición de facturación ya fue autorizada (${d.condicion.modo}) por ${d.condicion.autorizado_por}.`);
  if(!String(a.actor||'').trim()||/agente/i.test(a.actor))falla('La condición de facturación la autoriza una persona de Jefatura Comercial.');
  const fila=await repo.insertar('condiciones_facturacion',{id_pedido:a.id_pedido,modo,autorizado_por:a.actor});
  await evento(repo,hoy,{evento:'DECISION_FINANZAS',id_pedido:a.id_pedido,agente:'Jefatura Comercial',rol:'Jefatura Comercial',actor:a.actor,
    accion:`Autorizó la condición de facturación ${modo}`,regla:'FIN-04: condición autorizada una sola vez al confirmar.',nivel:'N4'});
  return fila;
}
// PROMESA_V2: recalcula las fechas esperadas de cobro.
export async function alPromesaV2(repo,a){
  const hoy=reloj(a),{d}=await cargar(repo,a.id_pedido);
  if(!d.pagos?.length)return null;
  const r=recalcularCronograma({pagos:d.pagos,entregas_v1:a.entregas_v1,entregas_v2:a.entregas_v2});
  for(const p of r.pagos)if(p.fecha_vencimiento!==d.pagos.find(x=>x.id===p.id)?.fecha_vencimiento)await repo.actualizarPago(p.id,{fecha_vencimiento:p.fecha_vencimiento});
  await evento(repo,hoy,{evento:'PROMESA_V2',id_pedido:a.id_pedido,agente:'Jefatura Comercial',rol:'Jefatura Comercial',actor:a.actor||'Jefatura Comercial',
    accion:`Promesa renegociada: cobros esperados desplazados ${r.desplazamiento_dias} día(s)`,regla:r.regla,nivel:'N3',detalle:{pagos:r.pagos}});
  return r;
}

// ======================= utilidades del pedido =======================
async function cargar(repo,id){
  const pedido=await repo.pedido(id);
  if(!pedido)falla('Pedido no encontrado.',404);
  return {pedido,d:await repo.datos(id)};
}
const precios=pedido=>new Map(pedido.lineas.map(l=>[l.id_producto,{precio_unitario:Number(l.precio_unitario),descuento_pct:Number(l.descuento_pct||0)}]));
export const valorizar=(pedido,lineas)=>{const p=precios(pedido);return lineas.map(l=>{if(!p.has(l.id_producto))falla(`El producto ${l.id_producto} no está en el pedido.`);return {id_producto:l.id_producto,cajas:Number(l.cajas),...p.get(l.id_producto)};});};

// ======================= FIN-04 · Facturación: control de POD y alertas =======================
// Revisa las entregas aceptadas: sin POD no se factura y se alerta; con más de N h sin factura, alerta.
export async function controlFacturacion(repo,a){
  const P=await parametros(repo),hoy=reloj(a),{d}=await cargar(repo,a.id_pedido);
  const sinPod=d.recepciones.filter(r=>!verificarPOD(r).valida);
  const facturado=totalCajas(d.facturas.flatMap(f=>f.lineas||[]));
  const atraso=alertaSinFactura({recepciones:d.recepciones.filter(r=>verificarPOD(r).valida),facturado_cajas:facturado,ahora:ahoraDe(a)},P);
  const alertas=[];
  for(const r of sinPod)alertas.push({tipo:'SIN_POD',id_documento:r.id,motivo:verificarPOD(r).motivo});
  if(atraso.alerta)alertas.push({tipo:'SIN_FACTURA',id_documento:a.id_pedido,motivo:atraso.motivo});
  for(const x of alertas)await evento(repo,hoy,{evento:'ALERTA_FINANZAS',id_pedido:a.id_pedido,id_documento:x.id_documento,accion:`Alerta: ${x.motivo}`,
    regla:x.tipo==='SIN_POD'?'Regla de oro 1: no se factura sin POD.':`FIN-04: entrega aceptada sin factura > ${P.alerta_sin_factura_horas} h.`,nivel:'N3',detalle:x});
  return {alertas};
}

// ======================= FIN-06 · Abonos =======================
// ABONO_RECIBIDO: identificado (con pedido) se aplica a la factura que indique la referencia o a la más antigua;
// sin identificar queda "por identificar" y NO se aplica.
export async function registrarAbono(repo,a,aplicar){
  const P=await parametros(repo),hoy=reloj(a);
  const monto=dinero(a.monto),fecha=a.fecha?f10(a.fecha):hoy;
  if(!(monto>0))falla('El monto del abono debe ser mayor que cero.');
  if(!a.id_pedido){
    const ab=await repo.insertar('abonos',{id_pedido:null,monto,fecha,referencia:String(a.referencia||'').slice(0,120),titular:String(a.titular||'').slice(0,120),estado:'POR_IDENTIFICAR'});
    await evento(repo,hoy,{evento:'ABONO_RECIBIDO',id_documento:ab.id,agente:'Banco',rol:'Banco',actor:'Extracto bancario',accion:`Abono de ${soles(monto)} sin identificar: queda por identificar y no se aplica`,
      regla:'FIN-06 / Regla de oro 6: abono no identificable no se aplica.',nivel:'N3',detalle:{monto,fecha,referencia:a.referencia||null}});
    return {estado:'POR_IDENTIFICAR',abono:ab};
  }
  const {d}=await cargar(repo,a.id_pedido);
  const abiertas=d.cxc.filter(c=>Number(c.saldo)>0).map(c=>{const f=d.facturas.find(x=>x.id===c.id_factura);return {...c,numero:f?.numero,fecha:f10(f?.fecha||c.vencimiento)};});
  const e=elegirCuenta({abiertas,referencia:a.referencia,identificado:true},P);
  if(!e.cuenta)falla('El pedido no tiene facturas con saldo pendiente: el abono no se puede aplicar.');
  const ab=await repo.insertar('abonos',{id_pedido:a.id_pedido,id_cxc:e.cuenta.id,monto,fecha,referencia:String(a.referencia||'').slice(0,120),titular:String(a.titular||'').slice(0,120),estado:'APLICADO'});
  await evento(repo,hoy,{evento:'ABONO_RECIBIDO',id_pedido:a.id_pedido,id_documento:ab.id,agente:'Banco',rol:'Banco',actor:'Extracto bancario',accion:`Abono de ${soles(monto)} para ${e.cuenta.numero}`,regla:e.regla,nivel:'N3',detalle:{monto,fecha,referencia:a.referencia||null,factura:e.cuenta.numero}});
  // Sin fecha indicada, el cobro no puede quedar antes de la factura (fechas simuladas).
  const r=await aplicar(repo,{...a,id_cxc:e.cuenta.id,monto,fecha:!a.fecha&&fecha<e.cuenta.fecha?e.cuenta.fecha:fecha});
  return {estado:'APLICADO',abono:ab,...r};
}
// Abono del extracto sin pedido (FIN-07 «solo banco»): queda por identificar y no se aplica.
export const registrarAbonoBanco=(repo,a)=>registrarAbono(repo,{...a,id_pedido:null},null);
// Identificar un abono pendiente (Comercial y el cliente lo investigan) y aplicarlo.
export async function identificarAbono(repo,a,aplicar){
  const hoy=reloj(a);
  const ab=(await repo.listar('abonos',{id:a.id_abono}))[0];
  if(!ab)falla('Abono no encontrado.',404);
  if(!['POR_IDENTIFICAR','ESCALADO'].includes(ab.estado))falla('El abono ya fue aplicado.');
  const r=await registrarAbono(repo,{...a,monto:ab.monto,fecha:ab.fecha,referencia:a.referencia||ab.referencia,titular:ab.titular},aplicar);
  await repo.actualizar('abonos',ab.id,{estado:'IDENTIFICADO',id_pedido:a.id_pedido});
  await evento(repo,hoy,{evento:'DECISION_FINANZAS',id_pedido:a.id_pedido,id_documento:ab.id,actor:a.actor||AGENTE_FINANZAS,accion:`Abono identificado y aplicado al pedido`,regla:'FIN-06: abono identificado se aplica.',nivel:'N3'});
  return r;
}
// Abonos por identificar con N días o más: se escalan a la Jefatura de Finanzas (una sola vez).
export async function revisarAbonosPorIdentificar(repo,a){
  const P=await parametros(repo),hoy=reloj(a),escalados=[];
  for(const ab of await repo.listar('abonos',{estado:'POR_IDENTIFICAR'})){
    if(!abonoPorEscalar({fecha:f10(ab.fecha),hoy},P))continue;
    await repo.actualizar('abonos',ab.id,{estado:'ESCALADO'});
    const caso=await abrirCaso(repo,hoy,{id_pedido:null,id_documento:ab.id,tipo:'ABONO_SIN_IDENTIFICAR',motivo:`Abono de ${soles(ab.monto)} sin identificar desde ${f10(ab.fecha)}`,
      responsable:JEFATURA_FINANZAS,nivel:'N4',evidencia:{abono:ab},expediente:{abono:ab,dias:P.abono_sin_identificar_dias},regla:`FIN-06: abono sin identificar ≥ ${P.abono_sin_identificar_dias} días escala.`,escalado:true});
    escalados.push(caso);
  }
  return {escalados};
}

// ======================= casos (FIN-08) y escalamientos =======================
async function abrirCaso(repo,hoy,{id_pedido,id_documento=null,tipo,motivo,responsable,nivel,ruta=null,evidencia={},expediente=null,regla:rg,escalado=false,estado='ABIERTA'}){
  const caso=await repo.insertar('casos_finanzas',{id_pedido,id_documento,tipo,motivo,estado,responsable,nivel,ruta,evidencia,expediente,escalado_por:escalado?AGENTE_FINANZAS:null});
  await evento(repo,hoy,{evento:escalado?'ESCALAMIENTO_FINANZAS':'DECISION_FINANZAS',id_pedido,id_documento:caso.id,
    accion:escalado?`Escaló a la Jefatura de Finanzas: ${motivo}`:`Abrió el caso ${tipo}: ${motivo} (responsable: ${responsable})`,regla:rg,nivel,detalle:{tipo,motivo,responsable,ruta,evidencia}});
  return caso;
}
async function cerrarCaso(repo,hoy,caso,{resolucion,actor,decision=null,evidencia=null}){
  const estado=regla(()=>transicionCaso(caso.estado,'RESUELTA'));
  const r=await repo.actualizar('casos_finanzas',caso.id,{estado,decision:{resolucion,...(decision||{})},decidido_por:actor,resuelto_en:new Date().toISOString(),...(evidencia?{evidencia:{...caso.evidencia,...evidencia}}:{})});
  await evento(repo,hoy,{evento:actor===AGENTE_FINANZAS?'DECISION_FINANZAS':'DECISION_JEFATURA_FINANZAS',id_pedido:caso.id_pedido,id_documento:caso.id,
    agente:actor===AGENTE_FINANZAS?AGENTE_FINANZAS:actor,rol:actor===AGENTE_FINANZAS?'Finanzas':'Persona',actor,accion:`Caso ${caso.tipo} RESUELTO: ${resolucion}`,regla:`FIN-08: ${caso.motivo}`,nivel:caso.nivel});
  return r;
}

// Ruta de resolución por motivo (tabla del documento). Se llama tras cada conciliación con sus discrepancias.
// Evita duplicados (un caso abierto por motivo y producto) y cierra los casos que la nueva conciliación ya no muestra.
export async function resolverDiscrepancias(repo,a,r,emitirNC){
  const P=await parametros(repo),hoy=reloj(a),{pedido,d}=await cargar(repo,a.id_pedido);
  const abiertos=d.casos.filter(c=>c.tipo==='DISCREPANCIA'&&c.estado!=='RESUELTA');
  const clave=x=>`${x.motivo}|${x.id_producto||''}`;
  const vigentes=new Set(r.discrepancias.map(clave));
  for(const c of abiertos)if(!vigentes.has(`${c.ruta?.motivo}|${c.evidencia?.id_producto||''}`))
    await cerrarCaso(repo,hoy,c,{resolucion:'La nueva conciliación ya no muestra la diferencia.',actor:AGENTE_FINANZAS});
  const creados=[];
  for(const x of r.discrepancias){
    if(abiertos.some(c=>`${c.ruta?.motivo}|${c.evidencia?.id_producto||''}`===clave(x)&&c.estado!=='RESUELTA'))continue;
    const linea=r.lineas.find(l=>l.id_producto===x.id_producto)||{};
    let montoNC=0,diferencia=0,excesoCajas=0;
    if(x.motivo==='FACTURADO_MAS_QUE_ENTREGADO')excesoCajas=linea.facturado-linea.entregado;
    if(x.motivo==='FACTURA_NO_COINCIDE_CON_GUIA'&&linea.facturado>linea.guia)excesoCajas=linea.facturado-linea.guia;
    if(excesoCajas>0)montoNC=montoDocumento(valorizar(pedido,[{id_producto:x.id_producto,cajas:excesoCajas}])).total;
    const tol=P.tolerancia_monto_por_factura*Math.max(1,d.facturas.length);
    if(x.motivo==='MONTO_NO_COINCIDE'){
      // Recalcula precio, descuento e IGV de lo facturado: si cuadra, la diferencia es de cantidades (otra ruta) y no de importes.
      const neto=netoFacturado(d);
      const esperado=neto.lineas.length?montoDocumento(valorizar(pedido,neto.lineas)).total:0;
      diferencia=dinero(neto.monto-esperado);
    }
    const ruta=rutaDiscrepancia({motivo:x.motivo,montoNC,diferencia,tolerancia:tol},P);
    const evidencia={id_producto:x.id_producto,linea,conciliacion:r.id||null,diferencia_importe:x.diferencia??null,diferencia_recalculo:diferencia,exceso_cajas:excesoCajas,monto_nc:montoNC};
    const caso=await abrirCaso(repo,hoy,{id_pedido:a.id_pedido,tipo:'DISCREPANCIA',motivo:`${x.motivo}${x.id_producto?` (${x.id_producto})`:''}`,responsable:ruta.responsable,nivel:ruta.nivel,
      ruta:{motivo:x.motivo,accion:ruta.accion,decide:ruta.decide,consultar:ruta.consultar},evidencia,expediente:ruta.escalar?{motivo:ruta.motivo_escala,linea,evidencia}:null,regla:ruta.regla,escalado:ruta.escalar});
    creados.push(caso);
    if(ruta.escalar)continue;
    // Rutas que el agente ejecuta solo dentro de su facultad.
    if(ruta.nota_credito&&montoNC>0){
      const fac=[...d.facturas].reverse().find(f=>(f.lineas||[]).some(l=>l.id_producto===x.id_producto));
      await repo.actualizar('casos_finanzas',caso.id,{estado:'EN_REVISION'});caso.estado='EN_REVISION';
      const nc=await emitirNC(repo,{id_pedido:a.id_pedido,id_factura:fac.id,lineas:[{id_producto:x.id_producto,cajas:excesoCajas}],motivo:'DISCREPANCIA',hoy,id_caso:caso.id});
      await cerrarCaso(repo,hoy,caso,{resolucion:`Nota de crédito ${nc.nota?.numero} por ${soles(montoNC)}.`,actor:AGENTE_FINANZAS,evidencia:{nota_credito:nc.nota?.numero}});
    }else if(x.motivo==='MONTO_NO_COINCIDE'){
      await cerrarCaso(repo,hoy,caso,{resolucion:`Recalculado precio, descuento e IGV: diferencia ${soles(diferencia)} dentro de la tolerancia; el saldo se explica por cantidades.`,actor:AGENTE_FINANZAS});
    }else{
      // Consulta a otros agentes o derivación (F8): queda EN_REVISION hasta su respuesta.
      await repo.actualizar('casos_finanzas',caso.id,{estado:'EN_REVISION'});caso.estado='EN_REVISION';
      await evento(repo,hoy,{evento:'DECISION_FINANZAS',id_pedido:a.id_pedido,id_documento:caso.id,accion:`${ruta.accion}${ruta.consultar.length?` (consulta a ${ruta.consultar.join(' y ')})`:''}`,regla:ruta.regla,nivel:ruta.nivel});
    }
  }
  return {casos:creados};
}
// Facturado neto de NC (cajas y monto): lo que la conciliación compara.
export function netoFacturado(d){
  const m=new Map();
  for(const f of d.facturas)for(const l of f.lineas||[])m.set(l.id_producto,(m.get(l.id_producto)||0)+Number(l.cajas));
  for(const n of (d.notas_credito||[]).filter(n=>n.estado==='EMITIDA'))for(const l of n.lineas||[])m.set(l.id_producto,(m.get(l.id_producto)||0)-Number(l.cajas));
  const monto=dinero(d.facturas.reduce((t,f)=>t+Number(f.total),0)-(d.notas_credito||[]).filter(n=>n.estado==='EMITIDA').reduce((t,n)=>t+Number(n.monto),0));
  return {lineas:[...m].map(([id_producto,cajas])=>({id_producto,cajas})).filter(l=>l.cajas>0),monto};
}
// Respuesta de otro agente o persona a un caso en revisión (consulta de la ruta): el agente lo resuelve con evidencia.
export async function resolverCaso(repo,a){
  rechazarDecisionIA(a.origen);
  const hoy=reloj(a);
  const caso=(await repo.listar('casos_finanzas',{id:a.id_caso}))[0];
  if(!caso)falla('Caso no encontrado.',404);
  if(caso.responsable===JEFATURA_FINANZAS)falla('Este caso está escalado: lo decide la Jefatura de Finanzas desde su panel.');
  if(!String(a.resolucion||'').trim())falla('Describe la resolución del caso.');
  return cerrarCaso(repo,hoy,caso,{resolucion:String(a.resolucion).slice(0,500),actor:a.actor||AGENTE_FINANZAS,evidencia:a.evidencia||null});
}

// ======================= FIN-09 · Notas de crédito y cancelaciones =======================
export async function emitirNotaCredito(repo,a){
  rechazarDecisionIA(a.origen);
  const P=await parametros(repo),hoy=reloj(a),{pedido,d}=await cargar(repo,a.id_pedido);
  const factura=d.facturas.find(f=>f.id===a.id_factura);
  const previas=(d.notas_credito||[]).filter(n=>n.id_factura===a.id_factura&&n.estado==='EMITIDA');
  let lineas=null,monto=a.monto;
  if(a.lineas?.length){
    // Una NC por cajas no puede devolver más cajas que las facturadas en esa factura (menos las ya acreditadas).
    for(const l of a.lineas){
      const fac=(factura?.lineas||[]).filter(x=>x.id_producto===l.id_producto).reduce((t,x)=>t+Number(x.cajas),0);
      const prev=previas.flatMap(n=>n.lineas||[]).filter(x=>x.id_producto===l.id_producto).reduce((t,x)=>t+Number(x.cajas),0);
      if(!Number.isInteger(Number(l.cajas))||Number(l.cajas)<=0||Number(l.cajas)>fac-prev)falla(`La nota de crédito no puede incluir ${l.cajas} cajas de ${l.id_producto}: en la factura quedan ${Math.max(0,fac-prev)}.`);
    }
    const m=regla(()=>montoDocumento(valorizar(pedido,a.lineas)));
    lineas=m.lineas;monto=m.total;
  }
  const v=regla(()=>validarNotaCredito({factura,nc_previas:previas.reduce((t,n)=>t+Number(n.monto),0),monto,motivo:a.motivo}));
  const f=facultadNotaCredito({monto:v.monto},P);
  if(f.decision==='ESCALAR'&&!a.autorizado_por){
    const caso=await abrirCaso(repo,hoy,{id_pedido:a.id_pedido,id_documento:factura.id,tipo:'NC_SOBRE_TOPE',motivo:`Nota de crédito de ${soles(v.monto)} sobre ${factura.numero} (${a.motivo})`,
      responsable:JEFATURA_FINANZAS,nivel:'N4',evidencia:{factura:factura.numero,lineas,monto:v.monto,motivo:a.motivo,id_caso_origen:a.id_caso||null},
      expediente:{factura:{numero:factura.numero,total:factura.total},nc_previas:previas.map(n=>({numero:n.numero,monto:n.monto})),solicitud:{id_factura:factura.id,lineas:a.lineas||null,monto:v.monto,motivo:a.motivo}},regla:f.regla,escalado:true});
    return {estado:'ESCALADA',caso,mensaje:`${f.motivo} Pasó a la Jefatura de Finanzas.`};
  }
  const numero='NC-'+rellenar((d.notas_credito||[]).length+1);
  const cxc=d.cxc.find(c=>c.id_factura===factura.id);
  const ef=efectoNotaCredito({monto:v.monto,saldo_cxc:cxc?.saldo||0});
  const nota=await repo.insertar('notas_credito',{id_pedido:a.id_pedido,id_factura:factura.id,numero,fecha:hoy,motivo:a.motivo,lineas:lineas||[],monto:v.monto,reduce_cxc:ef.reduce_cxc,saldo_a_favor:ef.saldo_a_favor,estado:'EMITIDA',autorizado_por:a.autorizado_por||AGENTE_FINANZAS});
  if(cxc&&ef.reduce_cxc>0){
    await repo.actualizar('cuentas_por_cobrar',cxc.id,{saldo:ef.saldo_cxc,estado:ef.saldo_cxc===0?'COBRADA':Number(cxc.saldo)<Number(cxc.monto)?'PARCIAL':'PENDIENTE'});
    if(pedido.forma_pago==='CREDITO')await repo.ajustarDeuda?.(pedido.id_cliente,-ef.reduce_cxc);
  }
  if(a.motivo==='DEVOLUCION'||a.motivo==='MERMA')await evento(repo,hoy,{evento:'DEVOLUCION_O_MERMA',id_pedido:a.id_pedido,id_documento:factura.id,agente:'Agente de Almacén',rol:'Almacén',actor:a.actor||'Agente de Almacén',
    accion:`${a.motivo==='DEVOLUCION'?'Devolución':'Merma'} sobre ${factura.numero}${lineas?`: ${totalCajas(lineas)} cajas`:''}`,regla:'FIN-09: disparador DEVOLUCION_O_MERMA.',nivel:'N3',detalle:{lineas}});
  await evento(repo,hoy,{evento:a.autorizado_por?'DECISION_JEFATURA_FINANZAS':'DECISION_FINANZAS',id_pedido:a.id_pedido,id_documento:nota.id,
    agente:a.autorizado_por?JEFATURA_FINANZAS:AGENTE_FINANZAS,rol:a.autorizado_por?'Jefatura de Finanzas':'Finanzas',actor:a.autorizado_por||AGENTE_FINANZAS,
    accion:`Emitió ${numero} por ${soles(v.monto)} sobre ${factura.numero} (${a.motivo}); CxC −${soles(ef.reduce_cxc)}${ef.saldo_a_favor?`, saldo a favor ${soles(ef.saldo_a_favor)}`:''}. Aviso a Comercial (afecta OTIF y margen)`,
    regla:a.autorizado_por?'FIN-09: NC sobre el tope autorizada por la Jefatura de Finanzas.':f.regla,nivel:a.autorizado_por?'N4':'N3',detalle:{numero,monto:v.monto,...ef}});
  return {estado:'EMITIDA',nota,efecto:ef};
}
// Pedido sin facturar: se cancela liberando reserva y deuda.
export async function cancelarPedido(repo,a){
  const hoy=reloj(a),{pedido,d}=await cargar(repo,a.id_pedido);
  if(!String(a.motivo||'').trim())falla('Registra el motivo de la cancelación.');
  regla(()=>validarCancelacion({estado:pedido.estado,facturas:d.facturas.length,despachado:totalCajas(d.guias.flatMap(g=>g.lineas||[]))}));
  await repo.liberarReservas(pedido.id_pedido);
  if(pedido.forma_pago==='CREDITO')await repo.ajustarDeuda?.(pedido.id_cliente,-Number(pedido.total));
  for(const p of d.pagos||[])if(p.estado==='PENDIENTE')await repo.actualizarPago(p.id,{estado:'CANCELADO'});
  await repo.setEstadoPedido(pedido.id_pedido,'CANCELADO');
  await evento(repo,hoy,{evento:'DECISION_FINANZAS',id_pedido:a.id_pedido,actor:a.actor||AGENTE_FINANZAS,accion:`Pedido cancelado (${a.motivo}): reserva liberada${pedido.forma_pago==='CREDITO'?` y deuda liberada ${soles(pedido.total)}`:''}`,
    regla:'FIN-09: pedido sin facturar se cancela liberando reserva y deuda.',nivel:'N3'});
  return {estado:'CANCELADO'};
}

// ======================= Jefatura de Finanzas =======================
export async function casosJefatura(repo){
  return (await repo.listar('casos_finanzas',{responsable:JEFATURA_FINANZAS})).sort((a,b)=>String(b.creado_en).localeCompare(String(a.creado_en)));
}
// Decide un caso escalado. APROBAR ejecuta lo que el agente no podía (p. ej. la NC sobre el tope); RECHAZAR lo cierra con motivo.
export async function decidirEscalamiento(repo,a){
  rechazarDecisionIA(a.origen);
  const hoy=reloj(a);
  const caso=(await repo.listar('casos_finanzas',{id:a.id_caso}))[0];
  if(!caso)falla('Caso no encontrado.',404);
  if(caso.responsable!==JEFATURA_FINANZAS)falla('Este caso no está escalado a la Jefatura de Finanzas.');
  if(caso.estado==='RESUELTA')falla('El caso ya fue resuelto.');
  regla(()=>validarQuienDecide({escalado_por:caso.escalado_por,decide:a.actor}));
  if(!['APROBAR','RECHAZAR'].includes(a.decision))falla('Decisión inválida: usa APROBAR o RECHAZAR.');
  if(!String(a.comentario||'').trim())falla('Registra el motivo de la decisión.');
  let resultado=null;
  if(a.decision==='APROBAR'&&caso.tipo==='NC_SOBRE_TOPE'){
    const s=caso.expediente.solicitud;
    resultado=await emitirNotaCredito(repo,{id_pedido:caso.id_pedido,id_factura:s.id_factura,lineas:s.lineas,monto:s.monto,motivo:s.motivo,hoy,autorizado_por:a.actor});
  }
  if(a.decision==='APROBAR'&&caso.tipo==='ABONO_SIN_IDENTIFICAR'&&a.id_pedido){
    resultado={identificado:true};
    await repo.actualizar('abonos',caso.id_documento,{estado:'POR_IDENTIFICAR'}); // se aplica con identificarAbono
  }
  if(a.decision==='APROBAR'&&caso.tipo==='PRORROGA')resultado=await (await import('./finanzas-fase2.js')).decidirProrrogaEscalada(repo,caso,{...a,hoy});
  if(['GASTO_SOBRE_TOPE','COTEJO_FUERA_TOLERANCIA','PAGO_ESCALADO'].includes(caso.tipo))resultado=await (await import('./finanzas-fase3.js')).decidirEscalamientoFase3(repo,caso,{...a,hoy});
  if(caso.tipo==='MORA_CRITICA'&&a.decision==='APROBAR'&&a.reactivar){await repo.suspenderCredito(caso.id_documento,false,null);resultado={reactivado:true};}
  const r=await cerrarCaso(repo,hoy,caso,{resolucion:`${a.decision==='APROBAR'?'Aprobado':'Rechazado'} por la Jefatura de Finanzas: ${String(a.comentario).slice(0,400)}`,actor:a.actor,decision:{decision:a.decision}});
  return {caso:r,resultado};
}
// La Jefatura puede revertir una decisión del agente. Hoy: anular una NC emitida (restituye la CxC) y retirar una oferta de línea no aceptada.
export async function revertirDecision(repo,a){
  rechazarDecisionIA(a.origen);
  const hoy=reloj(a);
  regla(()=>validarQuienDecide({escalado_por:AGENTE_FINANZAS,decide:a.actor}));
  if(!String(a.motivo||'').trim())falla('Registra el motivo de la reversión.');
  if(a.tipo==='NOTA_CREDITO'){
    const {pedido,d}=await cargar(repo,a.id_pedido);
    const nc=(d.notas_credito||[]).find(n=>n.id===a.id_documento);
    if(!nc||nc.estado!=='EMITIDA')falla('Nota de crédito no encontrada o ya anulada.');
    const cxc=d.cxc.find(c=>c.id_factura===nc.id_factura);
    if(cxc&&Number(nc.reduce_cxc)>0){
      const saldo=dinero(Number(cxc.saldo)+Number(nc.reduce_cxc));
      await repo.actualizar('cuentas_por_cobrar',cxc.id,{saldo,estado:saldo>=Number(cxc.monto)?'PENDIENTE':'PARCIAL'});
      if(pedido.forma_pago==='CREDITO')await repo.ajustarDeuda?.(pedido.id_cliente,Number(nc.reduce_cxc));
    }
    await repo.actualizar('notas_credito',nc.id,{estado:'ANULADA'});
    await evento(repo,hoy,{evento:'DECISION_REVERTIDA',id_pedido:a.id_pedido,id_documento:nc.id,agente:JEFATURA_FINANZAS,rol:'Jefatura de Finanzas',actor:a.actor,accion:`Revirtió ${nc.numero}: ${a.motivo}`,regla:'Regla de oro 11: la Jefatura puede revertir una decisión del agente.',nivel:'N4'});
    return {revertido:nc.numero};
  }
  if(a.tipo==='OFERTA_LINEA'){
    const s=await repo.solicitud(a.id_documento);
    if(!s||s.estado!=='OFERTADO')falla('Solo se retira una oferta aún no aceptada (una línea activa nunca se reduce).');
    await repo.actualizarSolicitud(s.id_solicitud,{estado:'REVERTIDA_JEFATURA',comentario:String(a.motivo).slice(0,500)},'OFERTADO');
    await evento(repo,hoy,{evento:'DECISION_REVERTIDA',id_documento:s.id_solicitud,agente:JEFATURA_FINANZAS,rol:'Jefatura de Finanzas',actor:a.actor,accion:`Retiró la oferta de línea: ${a.motivo}`,regla:'Regla de oro 11.',nivel:'N4'});
    return {revertido:s.id_solicitud};
  }
  falla('Tipo de reversión no soportado (NOTA_CREDITO u OFERTA_LINEA).');
}
export async function fijarParametro(repo,a){
  const hoy=reloj(a);
  if(!String(a.actor||'').trim()||/agente/i.test(a.actor))falla('Los topes los fija una persona de la Jefatura de Finanzas.');
  const valor=regla(()=>validarParametro(a.clave,a.valor));
  const antes=(await parametros(repo))[a.clave];
  await repo.guardarParametro(a.clave,valor,a.actor);
  await evento(repo,hoy,{evento:'PARAMETRO_AJUSTADO',id_documento:`PARAM:${a.clave}`,agente:JEFATURA_FINANZAS,rol:'Jefatura de Finanzas',actor:a.actor,accion:`Ajustó ${a.clave}: ${JSON.stringify(antes)} → ${JSON.stringify(valor)}`,regla:'Sección 5: la Jefatura fija los topes.',nivel:'N4'});
  return {clave:a.clave,valor};
}
export async function panelJefatura(repo){
  const ajustes=repo.parametros?await repo.parametros():{};
  const eventos=await repo.listar('bitacora_eventos',{});
  const decisiones=eventos.filter(e=>e.evento);
  const conteo={};for(const e of decisiones)conteo[e.evento]=(conteo[e.evento]||0)+1;
  return {parametros:listarParametros(ajustes),casos:await casosJefatura(repo),solicitudes_credito:repo.solicitudesEscaladas?await repo.solicitudesEscaladas():[],
    reporte:{conteo,decisiones:decisiones.slice(-100).reverse(),excepciones:decisiones.filter(e=>['ESCALAMIENTO_FINANZAS','ALERTA_FINANZAS','DECISION_REVERTIDA'].includes(e.evento)).slice(-50).reverse()}};
}
