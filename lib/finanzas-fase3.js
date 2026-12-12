// Acciones del Agente de Finanzas · Fase 3: FIN-10 (cuentas por pagar), FIN-11 (pagos), FIN-15 (gastos), FIN-13 (asientos y
// cierre), FIN-14 (indicadores y análisis de variación), egresos de FIN-12, revisión periódica de líneas (FIN-02) y la
// compuerta financiera (FIN-03). Sin IA y sin SQL: repo inyectado, reglas puras y bitácora. Lo que excede la facultad del
// agente se escala a la Jefatura de Finanzas con el caso armado.
import {falla} from './http.js';
import {fechaLimaHoy} from './rules.js';
import {registrarEvento} from './finanzas-eventos.js';
import {parametros} from './finanzas.js';
import {AGENTE_FINANZAS,JEFATURA_FINANZAS,rechazarDecisionIA,armarExpediente} from './finanzas-reglas.js';
import {abrirCaso} from './finanzas-fase2.js';
import {antiguedad,indicadoresCobro,diasEntre} from './finanzas-cartera.js';
import {validarProveedor,validarOrdenCompra,validarRecepcion,validarFacturaProveedor,esDuplicada,cotejarTresVias,armarLotePago,validarPagoProveedor,
  evaluarGasto,evaluarRevisionLinea} from './finanzas-egresos.js';
import {armarAsiento,costoDe,periodoDe,saldosMayor,conciliarAuxiliares,estadosDelPeriodo,evaluarCierre,validarFirmaCierre,margenFactura,
  tiemposRespuesta,promedio,variacionUtilidadBruta,variacionFlujoOperativo} from './finanzas-contable.js';
import {compuertaFinanciera} from './finanzas-reglas.js';

const dinero=n=>Math.round((Number(n)+Number.EPSILON)*100)/100;
const soles=n=>`S/ ${dinero(n).toFixed(2)}`;
const f10=f=>String(f).slice(0,10);
const reloj=a=>a?.hoy||fechaLimaHoy();
const ahoraDe=a=>a?.ahora||new Date().toISOString();
const regla=f=>{try{return f();}catch(e){if(e.status)throw e;falla(e.message);}};
const evento=(repo,hoy,x)=>registrarEvento(repo,{hoy,...x});
const num=(prefijo,n)=>`${prefijo}-${String(n+1).padStart(3,'0')}`;
const suma=(a,k)=>a.reduce((t,x)=>t+Number(x[k]||0),0);
const nombreOrigen={PLANEAMIENTO:'Agente de Planeamiento',MANTENIMIENTO:'Agente de Mantenimiento',GASTO:'Agente de Mantenimiento'};

// ======================= Proveedores =======================
export async function registrarProveedor(repo,a){
  rechazarDecisionIA(a.origen);
  const hoy=reloj(a),v=regla(()=>validarProveedor(a));
  if((await repo.listar('proveedores',{})).some(p=>p.ruc===v.ruc))falla('Ya existe un proveedor con ese RUC.');
  const p=await repo.insertar('proveedores',{...v,cuenta_verificada:false,estado:'ACTIVO'});
  await evento(repo,hoy,{evento:'DECISION_FINANZAS',id_documento:p.id,actor:a.actor||AGENTE_FINANZAS,accion:`Registró al proveedor ${p.razon_social} (RUC ${p.ruc}); cuenta sin verificar: su primer pago exige a la Jefatura de Finanzas`,
    regla:'FIN-11: proveedor nuevo o con cuenta sin verificar escala en su primer pago.',nivel:'N3'});
  return p;
}
// Control antifraude: un cambio de cuenta bancaria deja la cuenta sin verificar y el siguiente pago escala.
export async function cambiarCuentaProveedor(repo,a){
  rechazarDecisionIA(a.origen);
  const hoy=reloj(a),p=(await repo.listar('proveedores',{id:a.id_proveedor}))[0];
  if(!p)falla('Proveedor no encontrado.',404);
  const v=regla(()=>validarProveedor({ruc:p.ruc,razon_social:p.razon_social,cuenta_bancaria:a.cuenta_bancaria}));
  await repo.actualizar('proveedores',p.id,{cuenta_bancaria:v.cuenta_bancaria,cuenta_verificada:false});
  await evento(repo,hoy,{evento:'ALERTA_FINANZAS',id_documento:p.id,accion:`Cambio de cuenta bancaria de ${p.razon_social}: el siguiente pago exige a la Jefatura de Finanzas`,regla:'FIN-11: cambio de cuenta bancaria escala.',nivel:'N3',detalle:{tipo:'CAMBIO_CUENTA'}});
  return {estado:'CUENTA_SIN_VERIFICAR'};
}

// ======================= Órdenes de compra y recepciones =======================
export async function emitirOrdenCompra(repo,a){
  rechazarDecisionIA(a.origen_decision);
  const hoy=reloj(a),p=(await repo.listar('proveedores',{id:a.id_proveedor}))[0];
  if(!p)falla('Proveedor no encontrado.',404);
  if(p.estado==='BLOQUEADO')falla('El proveedor está bloqueado.');
  const v=regla(()=>validarOrdenCompra(a));
  const numero=num('OC',(await repo.listar('ordenes_compra',{})).length);
  const oc=await repo.insertar('ordenes_compra',{numero,id_proveedor:p.id,origen:a.origen,descripcion:String(a.descripcion).slice(0,200),cantidad:v.cantidad,precio_unitario:v.precio_unitario,subtotal:v.subtotal,estado:'EMITIDA',solicitado_por:a.actor||nombreOrigen[a.origen],fecha:hoy});
  await evento(repo,hoy,{evento:'ORDEN_COMPRA',id_documento:oc.id,agente:nombreOrigen[a.origen],rol:a.origen==='PLANEAMIENTO'?'Planeamiento':'Mantenimiento',actor:a.actor||nombreOrigen[a.origen],
    accion:`${numero}: ${v.cantidad} × ${soles(v.precio_unitario)} a ${p.razon_social} (${soles(v.subtotal)} sin IGV)`,regla:'FIN-10: la orden de compra es la primera vía del cotejo.',nivel:'N3'});
  return oc;
}
// RECEPCION_ACEPTADA: Almacén confirma lo recibido contra la orden (la segunda vía del cotejo).
export async function registrarRecepcionCompra(repo,a){
  rechazarDecisionIA(a.origen_decision);
  const hoy=reloj(a),oc=(await repo.listar('ordenes_compra',{id:a.id_oc}))[0];
  if(!oc)falla('Orden de compra no encontrada.',404);
  const previas=await repo.listar('recepciones_compra',{id_oc:oc.id});
  const fecha=a.fecha?f10(a.fecha):hoy;
  const v=regla(()=>validarRecepcion({oc,recibido_previo:suma(previas,'cantidad'),cantidad:a.cantidad,fecha}));
  const rc=await repo.insertar('recepciones_compra',{numero:num('RC',(await repo.listar('recepciones_compra',{})).length),id_oc:oc.id,cantidad:v.cantidad,fecha,recibido_por:String(a.recibido_por||'Almacén').slice(0,80)});
  await evento(repo,hoy,{evento:'RECEPCION_ACEPTADA',id_documento:rc.id,agente:'Agente de Almacén',rol:'Almacén',actor:a.actor||'Agente de Almacén',
    accion:`${rc.numero}: ${v.cantidad} recibidas de ${oc.numero} (acumulado ${suma(previas,'cantidad')+v.cantidad} de ${oc.cantidad})`,regla:'FIN-10: la recepción aceptada es la segunda vía del cotejo.',nivel:'N3'});
  return rc;
}

// ======================= FIN-10 · Factura de proveedor y cotejo a tres vías =======================
export async function registrarFacturaProveedor(repo,a){
  rechazarDecisionIA(a.origen_decision);
  const P=await parametros(repo),hoy=reloj(a);
  const prov=(await repo.listar('proveedores',{id:a.id_proveedor}))[0],oc=(await repo.listar('ordenes_compra',{id:a.id_oc}))[0];
  if(!prov)falla('Proveedor no encontrado.',404);
  if(!oc||oc.id_proveedor!==prov.id)falla('La orden de compra no existe o no es de ese proveedor.',404);
  const v=regla(()=>validarFacturaProveedor(a));
  const todas=await repo.listar('facturas_proveedor',{});
  if(esDuplicada({existentes:todas,id_proveedor:prov.id,numero:v.numero}))falla(`La factura ${v.numero} de ${prov.razon_social} ya está registrada (duplicada).`);
  let previa=null;
  if(a.reemplaza){
    previa=todas.find(f=>f.id===a.reemplaza);
    if(!previa||previa.estado!=='INCIDENCIA'||previa.id_oc!==oc.id)falla('Solo se reemplaza una factura en incidencia de la misma orden de compra.');
  }
  const recibido=suma(await repo.listar('recepciones_compra',{id_oc:oc.id}),'cantidad');
  const facturado_previo=suma(todas.filter(f=>f.id_oc===oc.id&&f.estado==='APROBADA'),'cantidad');
  const cot=cotejarTresVias({oc,recibido,facturado_previo,factura:v},P);
  const fp=await repo.insertar('facturas_proveedor',{numero:v.numero,id_proveedor:prov.id,id_oc:oc.id,reemplaza:previa?.id||null,cantidad:v.cantidad,precio_unitario:v.precio_unitario,subtotal:v.subtotal,igv:v.igv,total:v.total,
    fecha:f10(a.fecha),vencimiento:f10(a.vencimiento),estado:cot.resultado==='APROBADA'?'APROBADA':'INCIDENCIA',cotejo:cot});
  await evento(repo,hoy,{evento:'FACTURA_PROVEEDOR',id_documento:fp.id,agente:'Proveedor',rol:'Proveedor',actor:prov.razon_social,
    accion:`Factura ${fp.numero} de ${prov.razon_social}: ${v.cantidad} × ${soles(v.precio_unitario)} = ${soles(v.subtotal)} sin IGV (${oc.numero})`,regla:'FIN-10: se registra y se coteja a tres vías.',nivel:'N3',detalle:{cotejo:cot}});
  let cxp=null,caso=null;
  if(previa){
    await repo.actualizar('facturas_proveedor',previa.id,{estado:'REEMPLAZADA'});
    for(const c of (await repo.listar('casos_finanzas',{tipo:'INCIDENCIA_FACTURA_PROVEEDOR'})).filter(c=>c.id_documento===previa.id&&c.estado!=='RESUELTA'))
      await repo.actualizar('casos_finanzas',c.id,{estado:'RESUELTA',decision:{resolucion:`Reemplazada por ${fp.numero}.`},decidido_por:AGENTE_FINANZAS,resuelto_en:new Date().toISOString()});
  }
  if(cot.resultado==='APROBADA'){
    cxp=await repo.insertar('cuentas_por_pagar',{id_factura_prov:fp.id,id_proveedor:prov.id,numero:fp.numero,monto:v.total,saldo:v.total,vencimiento:f10(a.vencimiento),estado:'PENDIENTE'});
    await evento(repo,hoy,{evento:'DECISION_FINANZAS',id_documento:fp.id,accion:`Aprobó ${fp.numero}${previa?` (corrige a ${previa.numero})`:''}: cotejo conforme; CxP de ${soles(v.total)} con IGV, vence ${f10(a.vencimiento)}`,regla:cot.regla,nivel:'N3',detalle:{cxp:cxp.id}});
  }else{
    caso=await repo.insertar('casos_finanzas',{id_pedido:null,id_documento:fp.id,tipo:'INCIDENCIA_FACTURA_PROVEEDOR',motivo:`${fp.numero}: ${cot.diferencias.map(d=>d.detalle).join('; ')} (diferencia ${soles(cot.importe_diferencia)} sin IGV)`,
      estado:'EN_REVISION',responsable:AGENTE_FINANZAS,nivel:'N3',evidencia:{cotejo:cot,oc:oc.numero,factura:fp.numero},escalado_por:null});
    await evento(repo,hoy,{evento:'ALERTA_FINANZAS',id_documento:fp.id,accion:`Incidencia en ${fp.numero}: ${cot.diferencias.map(d=>d.detalle).join('; ')}. Bloqueada fuera de la propuesta de pago`,regla:cot.regla,nivel:'N3',detalle:{tipo:'COTEJO_INCIDENCIA',cotejo:cot}});
    await evento(repo,hoy,{evento:'DECISION_FINANZAS',id_documento:caso.id,accion:`Solicitó al proveedor ${prov.razon_social} la corrección de ${fp.numero}: con ${cot.cantidad_valida} válidas quedan ${soles(cot.subtotal_valido)} sin IGV por pagar tras la factura corregida`,regla:'FIN-10: la corrección la pide y la valida el agente; Compras y Almacén confirman la recepción.',nivel:'N3'});
  }
  return {factura:fp,cotejo:cot,cxp,caso};
}
// Excepción: aprobar una diferencia fuera de tolerancia tal cual vino la factura. Solo puede decidirla la Jefatura de Finanzas.
export async function solicitarAprobacionDiferencia(repo,a){
  const hoy=reloj(a),fp=(await repo.listar('facturas_proveedor',{id:a.id_factura}))[0];
  if(!fp)falla('Factura de proveedor no encontrada.',404);
  if(fp.estado!=='INCIDENCIA')falla('Solo una factura en incidencia necesita esta aprobación.');
  if(!String(a.motivo||'').trim())falla('Registra el motivo de la excepción.');
  const ya=(await repo.listar('casos_finanzas',{tipo:'COTEJO_FUERA_TOLERANCIA'})).find(c=>c.id_documento===fp.id&&c.estado!=='RESUELTA');
  if(ya)return {caso:ya};
  const caso=await abrirCaso(repo,hoy,{tipo:'COTEJO_FUERA_TOLERANCIA',id_documento:fp.id,motivo:`Aprobar ${fp.numero} con diferencia de ${soles(fp.cotejo?.importe_diferencia||0)} sin IGV: ${a.motivo}`,
    regla:'FIN-10: aprobar una diferencia fuera de tolerancia escala a la Jefatura de Finanzas.',evidencia:{cotejo:fp.cotejo},expediente:{factura:fp.numero,cotejo:fp.cotejo,motivo:a.motivo}});
  return {caso};
}

// ======================= FIN-11 · Propuesta, autorización y ejecución de pagos =======================
const cajaConocida=async(repo,a)=>a.caja_disponible!=null&&a.caja_disponible!==''?dinero(a.caja_disponible):((await repo.listar('extractos_bancarios',{})).filter(e=>e.saldo_final!=null).at(-1)?.saldo_final??null);
async function crearLote(repo,hoy,items,{autorizado_por,regla:rg,nivel}){
  const lote=await repo.insertar('lotes_pago',{numero:num('LP',(await repo.listar('lotes_pago',{})).length),fecha:hoy,total:dinero(suma(items,'monto')),estado:'AUTORIZADO',items,autorizado_por,regla:rg});
  const esAgente=autorizado_por===AGENTE_FINANZAS;
  await evento(repo,hoy,{evento:esAgente?'DECISION_FINANZAS':'DECISION_JEFATURA_FINANZAS',id_documento:lote.id,agente:esAgente?AGENTE_FINANZAS:JEFATURA_FINANZAS,actor:autorizado_por,
    accion:`Autorizó el lote ${lote.numero} de ${soles(lote.total)} (${items.length} factura(s): ${items.map(i=>i.numero).join(', ')})`,regla:rg,nivel});
  await evento(repo,hoy,{evento:'PAGO_AUTORIZADO',id_documento:lote.id,agente:esAgente?AGENTE_FINANZAS:JEFATURA_FINANZAS,actor:autorizado_por,accion:`Orden de pago ${lote.numero} al banco por ${soles(lote.total)}; el banco ejecuta y el agente aplica el pago`,regla:rg,nivel});
  return lote;
}
export async function proponerLotePago(repo,a={}){
  const P=await parametros(repo),hoy=reloj(a);
  const cuentas=await repo.listar('cuentas_por_pagar',{}),proveedores=await repo.listar('proveedores',{}),pagos=await repo.listar('pagos_proveedor',{});
  const lotes=(await repo.listar('lotes_pago',{})).filter(l=>l.estado==='AUTORIZADO');
  const enLote=new Set(lotes.flatMap(l=>l.items.map(i=>i.id_cxp)));
  const enCaso=new Set((await repo.listar('casos_finanzas',{tipo:'PAGO_ESCALADO'})).filter(c=>c.estado!=='RESUELTA').flatMap(c=>(c.expediente?.items||[]).map(i=>i.id_cxp)));
  const pagos_previos={};for(const p of pagos)pagos_previos[p.id_proveedor]=(pagos_previos[p.id_proveedor]||0)+1;
  const caja=await cajaConocida(repo,a);
  const r=armarLotePago({cuentas:cuentas.filter(c=>!enLote.has(c.id)),proveedores,pagos_previos,hoy,caja_disponible:caja},P);
  let lote=null,caso=null;
  if(r.autorizar.length)lote=await crearLote(repo,hoy,r.autorizar.map(x=>({id_cxp:x.cxp.id,numero:x.cxp.numero,id_proveedor:x.cxp.id_proveedor,monto:x.monto})),{autorizado_por:AGENTE_FINANZAS,regla:r.regla,nivel:'N2'});
  const nuevas=r.escalar.filter(e=>!enCaso.has(e.cxp.id));
  if(nuevas.length)caso=await abrirCaso(repo,hoy,{tipo:'PAGO_ESCALADO',id_documento:`LOTE:${hoy}`,motivo:`${nuevas.length} pago(s) por ${soles(suma(nuevas,'monto'))} fuera de la facultad del agente: ${[...new Set(nuevas.flatMap(e=>e.motivos))].join(' ')}`,
    regla:'FIN-11: sobre el tope, proveedor nuevo, cambio de cuenta bancaria o caja bajo el mínimo escalan a la Jefatura de Finanzas.',
    evidencia:{caja_disponible:caja},expediente:{items:nuevas.map(e=>({id_cxp:e.cxp.id,numero:e.cxp.numero,id_proveedor:e.cxp.id_proveedor,monto:e.monto,vencimiento:f10(e.cxp.vencimiento),motivos:e.motivos})),caja_disponible:caja}});
  return {...r,caja_disponible:caja,lote,caso};
}
// Aplica los pagos de un lote autorizado una vez que el banco los ejecutó (una línea del extracto por pago).
export async function aplicarPagoLote(repo,a){
  rechazarDecisionIA(a.origen_decision);
  const hoy=reloj(a),lote=(await repo.listar('lotes_pago',{id:a.id_lote}))[0];
  if(!lote)falla('Lote de pago no encontrado.',404);
  if(lote.estado!=='AUTORIZADO')falla(`El lote ${lote.numero} está ${lote.estado}: no se puede aplicar.`);
  const fecha=a.fecha?f10(a.fecha):hoy,aplicados=[];
  let n=(await repo.listar('pagos_proveedor',{})).length;
  for(const it of lote.items){
    const c=(await repo.listar('cuentas_por_pagar',{id:it.id_cxp}))[0];
    if(!c)falla(`La cuenta por pagar de ${it.numero} no existe.`,404);
    const v=regla(()=>validarPagoProveedor({monto:it.monto,saldo:c.saldo,fecha,fecha_factura:null}));
    const pago=await repo.insertar('pagos_proveedor',{numero:num('PAG',n++),id_lote:lote.id,id_cxp:c.id,id_proveedor:c.id_proveedor,monto:v.monto,fecha,referencia_banco:String(a.referencia_banco||'').slice(0,60)||null});
    await repo.actualizar('cuentas_por_pagar',c.id,{saldo:v.saldo,estado:v.estado});
    await evento(repo,hoy,{evento:'DECISION_FINANZAS',id_documento:pago.id,accion:`Aplicó ${pago.numero} de ${soles(v.monto)} a ${c.numero}: saldo ${soles(v.saldo)}${pago.referencia_banco?` (banco ${pago.referencia_banco})`:''}`,regla:'FIN-11: el pago se aplica tras la ejecución del banco; no supera el saldo.',nivel:'N3'});
    aplicados.push(pago);
  }
  await repo.actualizar('lotes_pago',lote.id,{estado:'EJECUTADO'});
  return {lote:lote.numero,pagos:aplicados};
}

// ======================= FIN-15 · Aprobación de gastos =======================
async function ordenDeGasto(repo,hoy,sol,aprobado_por){
  const oc=await emitirOrdenCompra(repo,{id_proveedor:sol.id_proveedor,origen:'GASTO',descripcion:sol.concepto,cantidad:1,precio_unitario:sol.monto,actor:aprobado_por,hoy});
  await repo.actualizar('solicitudes_gasto',sol.id,{estado:'APROBADA',id_oc:oc.id,decidido_por:aprobado_por});
  return oc;
}
export async function solicitarGasto(repo,a){
  rechazarDecisionIA(a.origen_decision);
  const P=await parametros(repo),hoy=reloj(a);
  const prov=(await repo.listar('proveedores',{id:a.id_proveedor}))[0];
  if(!prov)falla('Proveedor no encontrado.',404);
  const e=regla(()=>evaluarGasto({monto:a.monto,concepto:a.concepto},P));
  const solicitante=String(a.solicitante||'Agente de Mantenimiento').slice(0,80);
  const sol=await repo.insertar('solicitudes_gasto',{solicitante,concepto:String(a.concepto).slice(0,200),monto:e.monto,id_proveedor:prov.id,estado:e.decision==='APROBAR'?'APROBADA':'ESCALADA',regla:e.regla,nivel:e.nivel});
  await evento(repo,hoy,{evento:'SOLICITUD_GASTO',id_documento:sol.id,agente:solicitante,rol:'Mantenimiento',actor:solicitante,accion:`Solicitud de gasto de ${soles(e.monto)}: ${sol.concepto} (${prov.razon_social})`,regla:'FIN-15: solicitud validada.',nivel:'N1'});
  if(e.decision==='APROBAR'){
    const oc=await ordenDeGasto(repo,hoy,sol,AGENTE_FINANZAS);
    await evento(repo,hoy,{evento:'DECISION_FINANZAS',id_documento:sol.id,accion:`Aprobó el gasto de ${soles(e.monto)} y emitió ${oc.numero}`,regla:e.regla,nivel:e.nivel});
    return {decision:'APROBAR',solicitud:{...sol,estado:'APROBADA',id_oc:oc.id},oc};
  }
  const caso=await abrirCaso(repo,hoy,{tipo:'GASTO_SOBRE_TOPE',id_documento:sol.id,motivo:`${e.motivo} (${sol.concepto})`,regla:e.regla,evidencia:{solicitud:sol.id},expediente:{solicitud:sol.id,concepto:sol.concepto,monto:e.monto,proveedor:prov.razon_social,solicitante}});
  return {decision:'ESCALAR',solicitud:sol,caso};
}
// La Jefatura decide un caso de Fase 3 (se llama desde decidirEscalamiento). Lo que decide aquí lo ejecuta el agente.
export async function decidirEscalamientoFase3(repo,caso,a){
  const hoy=reloj(a);
  if(caso.tipo==='GASTO_SOBRE_TOPE'){
    const sol=(await repo.listar('solicitudes_gasto',{id:caso.id_documento}))[0];
    if(!sol)falla('Solicitud de gasto no encontrada.',404);
    if(a.decision!=='APROBAR'){await repo.actualizar('solicitudes_gasto',sol.id,{estado:'RECHAZADA',decidido_por:a.actor});return {gasto:'RECHAZADO'};}
    return {oc:await ordenDeGasto(repo,hoy,sol,a.actor)};
  }
  if(caso.tipo==='COTEJO_FUERA_TOLERANCIA'&&a.decision==='APROBAR'){
    const fp=(await repo.listar('facturas_proveedor',{id:caso.id_documento}))[0];
    if(!fp||fp.estado!=='INCIDENCIA')falla('La factura ya no está en incidencia.');
    await repo.actualizar('facturas_proveedor',fp.id,{estado:'APROBADA',cotejo:{...fp.cotejo,autorizado_por:a.actor,excepcion:true}});
    const cxp=await repo.insertar('cuentas_por_pagar',{id_factura_prov:fp.id,id_proveedor:fp.id_proveedor,numero:fp.numero,monto:fp.total,saldo:fp.total,vencimiento:f10(fp.vencimiento),estado:'PENDIENTE'});
    return {cxp};
  }
  if(caso.tipo==='PAGO_ESCALADO'&&a.decision==='APROBAR'){
    const items=(caso.expediente?.items||[]).map(({id_cxp,numero,id_proveedor,monto})=>({id_cxp,numero,id_proveedor,monto}));
    const lote=await crearLote(repo,hoy,items,{autorizado_por:a.actor,regla:'FIN-11: lote fuera de la facultad del agente autorizado por la Jefatura de Finanzas.',nivel:'N4'});
    for(const idp of new Set(items.map(i=>i.id_proveedor)))await repo.actualizar('proveedores',idp,{cuenta_verificada:true}); // la Jefatura verificó al proveedor y su cuenta
    return {lote};
  }
  return null;
}

// ======================= FIN-13 · Contabilización y cierre =======================
// Un asiento por documento (idempotente: UNIQUE tipo+documento). Un periodo cerrado no admite asientos nuevos.
export async function contabilizar(repo,a={}){
  rechazarDecisionIA(a.origen_decision);
  const hoy=reloj(a);
  const existentes=new Set((await repo.listar('asientos',{})).map(x=>`${x.tipo}|${x.id_documento}`));
  const cerrados=new Set((await repo.listar('cierres_periodo',{estado:'CERRADO'})).map(c=>c.periodo));
  const costos=repo.costos?await repo.costos():{};
  const docs=[];
  for(const f of await repo.listar('facturas',{}))docs.push({tipo:'VENTA',id:f.id,fecha:f10(f.fecha),d:{numero:f.numero,subtotal:f.subtotal,igv:f.igv,total:f.total,costo:costoDe(f.lineas,costos)}});
  for(const c of await repo.listar('cobros',{}))docs.push({tipo:'COBRO',id:c.id,fecha:f10(c.fecha),d:{monto:c.monto,referencia:c.medio||''}});
  const ncs=await repo.listar('notas_credito',{});
  for(const n of ncs.filter(n=>n.estado==='EMITIDA'))docs.push({tipo:'NOTA_CREDITO',id:n.id,fecha:f10(n.fecha),d:{monto:n.monto,numero:n.numero}});
  for(const n of ncs.filter(n=>n.estado==='ANULADA'&&existentes.has(`NOTA_CREDITO|${n.id}`)))docs.push({tipo:'REVERSA_NOTA_CREDITO',id:n.id,fecha:hoy,d:{monto:n.monto,numero:n.numero}});
  for(const f of await repo.listar('facturas_proveedor',{estado:'APROBADA'}))docs.push({tipo:'COMPRA',id:f.id,fecha:f10(f.fecha),d:{numero:f.numero,subtotal:f.subtotal,igv:f.igv,total:f.total}});
  for(const p of await repo.listar('pagos_proveedor',{}))docs.push({tipo:'PAGO_PROVEEDOR',id:p.id,fecha:f10(p.fecha),d:{monto:p.monto,numero:p.numero}});
  const por_tipo={},bloqueados=[];let creados=0;
  for(const x of docs){
    if(existentes.has(`${x.tipo}|${x.id}`))continue;
    const periodo=periodoDe(x.fecha);
    if(cerrados.has(periodo)){bloqueados.push({tipo:x.tipo,id_documento:x.id,periodo});continue;}
    const as=regla(()=>armarAsiento(x.tipo,x.d));
    await repo.insertar('asientos',{tipo:x.tipo,id_documento:x.id,fecha:x.fecha,periodo,glosa:as.glosa,lineas:as.lineas});
    por_tipo[x.tipo]=(por_tipo[x.tipo]||0)+1;creados++;
  }
  if(creados)await evento(repo,hoy,{evento:'ASIENTO_REGISTRADO',id_documento:`CONTAB:${hoy}:${creados}`,accion:`Contabilizó ${creados} documento(s): ${Object.entries(por_tipo).map(([k,v])=>`${k} ${v}`).join(', ')}`,regla:'FIN-13: un asiento por documento; debe = haber.',nivel:'N3',detalle:{por_tipo}});
  if(bloqueados.length)await evento(repo,hoy,{evento:'ALERTA_FINANZAS',id_documento:`CONTAB:BLOQUEADOS:${hoy}`,accion:`${bloqueados.length} documento(s) pertenecen a un periodo cerrado: requieren un ajuste manual aprobado por la Jefatura de Finanzas`,regla:'FIN-13: un periodo cerrado no admite asientos nuevos.',nivel:'N4',detalle:{bloqueados}});
  return {creados,por_tipo,bloqueados};
}
async function cierreActual(repo,a,periodo){
  const hoy=reloj(a),c=await contabilizar(repo,a);
  const asientos=await repo.listar('asientos',{});
  const mayor=saldosMayor(asientos);
  const cartera=await repo.cartera();
  const cxp=await repo.listar('cuentas_por_pagar',{});
  const auxiliares=conciliarAuxiliares({mayor,cxc_saldo:suma(cartera,'saldo'),cxp_saldo:suma(cxp,'saldo')});
  const casos=(await repo.listar('casos_finanzas',{})).filter(x=>x.estado!=='RESUELTA');
  const evaluacion=evaluarCierre({auxiliares,pendientes_contabilizar:c.bloqueados.length,casos_abiertos:casos.length});
  return {periodo,corte:hoy,mayor:Object.values(mayor),auxiliares,estados:estadosDelPeriodo(asientos,periodo),casos_abiertos:casos.length,evaluacion};
}
export async function prepararCierre(repo,a={}){
  rechazarDecisionIA(a.origen_decision);
  const hoy=reloj(a),periodo=a.periodo||periodoDe(hoy);
  if(!/^\d{4}-\d{2}$/.test(periodo))falla('El periodo debe tener el formato AAAA-MM.');
  if((await repo.listar('cierres_periodo',{estado:'CERRADO'})).some(c=>c.periodo===periodo))falla(`El periodo ${periodo} ya está cerrado.`);
  const r=await cierreActual(repo,a,periodo);
  const fila=await repo.insertar('cierres_periodo',{periodo,estado:'PREPARADO',resultado:r,preparado_por:AGENTE_FINANZAS});
  await evento(repo,hoy,{evento:'DECISION_FINANZAS',id_documento:fila.id,accion:`Preparó el cierre ${periodo}: ${r.evaluacion.puede_firmarse?'listo para la firma':`no se puede firmar (${r.evaluacion.motivos.join(' ')})`}`,regla:r.evaluacion.regla,nivel:'N3'});
  return {cierre:fila,...r};
}
// La firma es de una persona responsable (Jefatura de Finanzas o contador); el agente nunca cierra solo.
export async function firmarCierre(repo,a){
  rechazarDecisionIA(a.origen_decision);
  const hoy=reloj(a),firmante=regla(()=>validarFirmaCierre({firmante:a.actor}));
  const c=(await repo.listar('cierres_periodo',{id:a.id_cierre}))[0];
  if(!c)falla('Cierre no encontrado.',404);
  if(c.estado!=='PREPARADO')falla('Este cierre ya fue firmado.');
  const r=await cierreActual(repo,a,c.periodo);
  if(!r.evaluacion.puede_firmarse)falla(`No se puede firmar el cierre ${c.periodo}: ${r.evaluacion.motivos.join(' ')}`);
  await repo.actualizar('cierres_periodo',c.id,{estado:'CERRADO',firmado_por:firmante,firmado_en:ahoraDe(a),resultado:r});
  await evento(repo,hoy,{evento:'CIERRE_PERIODO',id_documento:c.id,agente:JEFATURA_FINANZAS,rol:'Jefatura de Finanzas',actor:firmante,accion:`Firmó el cierre del periodo ${c.periodo}`,regla:'FIN-13: el cierre lo firma una persona responsable.',nivel:'N4'});
  return {estado:'CERRADO',periodo:c.periodo,firmado_por:firmante};
}

// ======================= FIN-14 · Indicadores y análisis de variación =======================
export async function indicadoresGerenciales(repo,a={}){
  const P=await parametros(repo),hoy=reloj(a);
  const cartera=await repo.cartera(),abiertas=cartera.filter(c=>Number(c.saldo)>0);
  const casos=await repo.listar('casos_finanzas',{});
  const bit=await repo.listar('bitacora_eventos',{evento:'ALERTA_FINANZAS'});
  const costos=repo.costos?await repo.costos():{};
  const margenes=[];
  for(const f of await repo.listar('facturas',{}))for(const m of margenFactura({lineas:f.lineas,costos}))margenes.push({factura:f.numero,...m});
  const recep=await repo.listar('recepciones',{}),facs=await repo.listar('facturas',{});
  const dias=[];
  for(const id of new Set(facs.map(f=>f.id_pedido))){
    const r=recep.filter(x=>x.id_pedido===id).map(x=>f10(x.fecha)).sort()[0],f=facs.filter(x=>x.id_pedido===id).map(x=>f10(x.fecha)).sort()[0];
    if(r&&f)dias.push(diasEntre(r,f));
  }
  const cxp=await repo.listar('cuentas_por_pagar',{}),pend=cxp.filter(c=>Number(c.saldo)>0);
  return {hoy,
    cobranza:{antiguedad:antiguedad(abiertas,hoy),...indicadoresCobro({facturas:cartera,hoy})},
    facturacion:{dias_constancia_a_factura:promedio(dias),alertas_sin_factura:bit.filter(e=>e.detalle?.tipo==='SIN_FACTURA').length,alertas_sin_pod:bit.filter(e=>e.detalle?.tipo==='SIN_POD').length,alerta_horas:P.alerta_sin_factura_horas},
    respuesta:{casos_resueltos:casos.filter(c=>c.estado==='RESUELTA').length,casos_abiertos:casos.filter(c=>c.estado!=='RESUELTA').length,horas_promedio_resolucion:tiemposRespuesta(casos.filter(c=>c.estado==='RESUELTA'))},
    margen:{lineas:margenes,bajo_minimo:margenes.filter(m=>m.bajo_minimo).length},
    pagar:{cxp_total:dinero(suma(pend,'saldo')),cxp_vencido:dinero(suma(pend.filter(c=>f10(c.vencimiento)<hoy),'saldo')),facturas_en_incidencia:(await repo.listar('facturas_proveedor',{estado:'INCIDENCIA'})).length},
    nota:'Cada cifra sale de reglas sobre datos del ERP simulado. OTIF y fill rate siguen en el seguimiento del pedido (Agente Comercial); aún no se cruzan con la facturación.'};
}
// Análisis de variación. Con rubros o ventas/utilidad explícitos (modelos de S14) o con los periodos contabilizados.
export async function analisisVariacion(repo,a={}){
  rechazarDecisionIA(a.origen_decision);
  if(a.ventas0!=null)return {utilidad_bruta:regla(()=>variacionUtilidadBruta({ventas0:Number(a.ventas0),utilidad0:Number(a.utilidad0),ventas1:Number(a.ventas1),utilidad1:Number(a.utilidad1)}))};
  if(a.rubros)return {flujo_operativo:regla(()=>variacionFlujoOperativo({rubros:a.rubros}))};
  const asientos=await repo.listar('asientos',{});
  const e0=estadosDelPeriodo(asientos,a.periodo_anterior),e1=estadosDelPeriodo(asientos,a.periodo_actual);
  if(!e0.asientos||!e1.asientos)falla('Ambos periodos necesitan asientos: ejecuta primero «Contabilizar».');
  return {periodos:{anterior:e0,actual:e1},
    utilidad_bruta:e0.resultados.ventas>0&&e1.resultados.ventas>0?variacionUtilidadBruta({ventas0:e0.resultados.ventas,utilidad0:e0.resultados.utilidad_bruta,ventas1:e1.resultados.ventas,utilidad1:e1.resultados.utilidad_bruta}):null,
    flujo_operativo:variacionFlujoOperativo({rubros:{'Cobros de clientes':e1.flujo_efectivo.cobros_clientes-e0.flujo_efectivo.cobros_clientes,'Pagos a proveedores':-(e1.flujo_efectivo.pagos_proveedores-e0.flujo_efectivo.pagos_proveedores)}})};
}

// ======================= FIN-02 · Revisión periódica de líneas =======================
export async function revisarLineasCredito(repo,a={}){
  const P=await parametros(repo),hoy=reloj(a),ahora=ahoraDe(a),ofertas=[],sin_cambio=[];
  for(const {id_cliente} of await repo.clientesConLinea()){
    const c=await repo.cliente(id_cliente);
    const sols=await repo.solicitudesDeCliente(id_cliente);
    if(sols.some(s=>s.estado==='OFERTADO')){sin_cambio.push({id_cliente,motivo:'Ya tiene una oferta pendiente de aceptación.'});continue;}
    const ultima=sols.filter(s=>/revisión periódica/i.test(s.regla||'')).map(s=>f10(s.decidido_en||s.creado_en)).sort().at(-1)||null;
    const expediente=armarExpediente({cliente:c,facturas:await repo.historialCliente(id_cliente),hoy});
    const r=evaluarRevisionLinea({cliente:c,expediente,hoy,ultima_revision:ultima},P);
    if(r.accion!=='OFERTAR_AUMENTO'){sin_cambio.push({id_cliente,motivo:r.motivo});continue;}
    const s=await repo.insertarSolicitud({id_cliente,monto_solicitado:r.monto,plazo_solicitado:r.plazo,expediente,regla:r.regla,nivel:r.nivel,comentario:`Revisión periódica: uso de la línea ${r.uso_pct} %.`,estado:'OFERTADO',monto_ofrecido:r.monto,plazo_ofrecido:r.plazo,responsable:AGENTE_FINANZAS,decidido_en:ahora});
    await evento(repo,hoy,{evento:'DECISION_FINANZAS',id_documento:s.id_solicitud,accion:`Revisión periódica: ofertó subir la línea de ${c.razon_social||id_cliente} a ${soles(r.monto)} (falta la aceptación del cliente)`,regla:r.regla,nivel:r.nivel,detalle:{expediente}});
    ofertas.push({id_cliente,solicitud:s.id_solicitud,monto:r.monto});
  }
  return {ofertas,sin_cambio};
}

// ======================= FIN-03 · Compuerta financiera =======================
// Contado y anticipo se acreditan antes de despachar (si el parámetro está activo). Esta acción marca el cobro previo como PAGADO.
export async function acreditarPagoPrevio(repo,a){
  rechazarDecisionIA(a.origen_decision);
  const hoy=reloj(a),monto=dinero(a.monto);
  if(!(monto>0))falla('El monto debe ser mayor que cero.');
  const pedido=await repo.pedido(a.id_pedido);
  if(!pedido)falla('Pedido no encontrado.',404);
  const d=await repo.datos(a.id_pedido);
  const previos=(d.pagos||[]).filter(p=>(p.tipo==='CONTADO'||/^ANTICIPO_/.test(p.tipo))&&p.estado==='PENDIENTE');
  const pago=previos.find(p=>dinero(p.monto)===monto);
  if(!pago)falla(previos.length?`El monto no coincide con el cobro esperado (${previos.map(p=>`${p.tipo} ${soles(p.monto)}`).join(' o ')}).`:'El pedido no tiene cobros previos pendientes.');
  const ab=await repo.insertar('abonos',{id_pedido:a.id_pedido,monto,fecha:a.fecha?f10(a.fecha):hoy,referencia:String(a.referencia||'').slice(0,120),titular:String(a.titular||'').slice(0,120),estado:'APLICADO'});
  await repo.actualizarPago(pago.id,{estado:'PAGADO'});
  await evento(repo,hoy,{evento:'ABONO_RECIBIDO',id_pedido:a.id_pedido,id_documento:ab.id,agente:'Banco',rol:'Banco',actor:'Extracto bancario',accion:`Abono de ${soles(monto)} acredita ${pago.tipo} del pedido`,regla:'FIN-03: compuerta financiera; el cobro previo se acredita antes de despachar.',nivel:'N3'});
  const g=compuertaFinanciera({forma_pago:pedido.forma_pago,pagos:(await repo.datos(a.id_pedido)).pagos},await parametros(repo));
  return {pago:pago.tipo,retenido:g.retenido,motivo:g.motivo||null};
}

// ======================= Demostración S13 (egresos de punta a punta) =======================
// OC de 100 cajas a S/ 28; Almacén recibe 90; el proveedor factura 100 → incidencia de 10 cajas (S/ 280); la factura corregida por 90
// se aprueba (S/ 2 520 sin IGV); el primer pago a un proveedor nuevo escala a la Jefatura, que lo autoriza; luego se aplica el pago.
export async function casoDemoEgresos(repo,a={}){
  const hoy=reloj(a);
  let prov=(await repo.listar('proveedores',{})).find(p=>p.ruc==='20512345678');
  if(!prov)prov=await registrarProveedor(repo,{ruc:'20512345678',razon_social:'Distribuidora PR-01 S.A.C.',cuenta_bancaria:'00219400000000000123',hoy});
  const oc=await emitirOrdenCompra(repo,{id_proveedor:prov.id,origen:'PLANEAMIENTO',descripcion:'Reposición de BEB-01 (cajas)',cantidad:100,precio_unitario:28,hoy});
  await registrarRecepcionCompra(repo,{id_oc:oc.id,cantidad:90,fecha:hoy,recibido_por:'Almacén Central',hoy});
  const sfx=oc.numero.slice(3);
  const f1=await registrarFacturaProveedor(repo,{id_proveedor:prov.id,id_oc:oc.id,numero:`FP-${sfx}`,cantidad:100,precio_unitario:28,fecha:hoy,vencimiento:hoy,hoy});
  const f2=await registrarFacturaProveedor(repo,{id_proveedor:prov.id,id_oc:oc.id,numero:`FP-${sfx}-R`,cantidad:90,precio_unitario:28,fecha:hoy,vencimiento:hoy,reemplaza:f1.factura.id,hoy});
  const lote=await proponerLotePago(repo,{hoy,caja_disponible:a.caja_disponible??50000});
  return {oc:oc.numero,incidencia:f1.cotejo,corregida:f2.cotejo,cxp:f2.cxp,lote,
    siguiente:lote.caso?'El proveedor es nuevo: la Jefatura de Finanzas debe autorizar el primer pago desde su panel; luego aplica el pago del lote.':'Aplica el pago del lote.'};
}

// ======================= Panel =======================
export async function panelEgresos(repo){
  const l=t=>repo.listar(t,{});
  const [proveedores,ordenes,recepciones,facturas,cxp,lotes,pagos,gastos,cierres,asientos]=await Promise.all([l('proveedores'),l('ordenes_compra'),l('recepciones_compra'),l('facturas_proveedor'),l('cuentas_por_pagar'),l('lotes_pago'),l('pagos_proveedor'),l('solicitudes_gasto'),l('cierres_periodo'),l('asientos')]);
  // Lo recibido de cada orden (para que Almacén vea qué falta recibir).
  const recibido=id=>suma(recepciones.filter(r=>r.id_oc===id),'cantidad');
  return {catalogo:(await repo.tieneCatalogo?.())?await repo.listar('catalogo_proveedor',{}):[],proveedores,ordenes:ordenes.map(o=>({...o,recibido:recibido(o.id)})),facturas,cxp,lotes,pagos,gastos,cierres,asientos:asientos.slice(-30).reverse()};
}
