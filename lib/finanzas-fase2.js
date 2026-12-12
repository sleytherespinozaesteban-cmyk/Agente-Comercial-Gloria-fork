// Acciones del Agente de Finanzas · Fase 2: FIN-05 (cartera, cobranza, promesas, mora, prórrogas), FIN-07 (conciliación
// bancaria) y FIN-12 (flujo de caja proyectado). Sin IA ni SQL: repo inyectado, reglas de finanzas-cartera.js y bitácora.
import {falla} from './http.js';
import {fechaLimaHoy} from './rules.js';
import {registrarEvento} from './finanzas-eventos.js';
import {parametros,registrarAbonoBanco} from './finanzas.js';
import {AGENTE_FINANZAS,JEFATURA_FINANZAS,rechazarDecisionIA,validarQuienDecide} from './finanzas-reglas.js';
import {antiguedad,recordatoriosPendientes,evaluarMora,validarPromesaPago,evaluarProrroga,indicadoresCobro,
  cruzarBanco,accionPartida,validarExtracto,proyectarCaja,explicarVariacion} from './finanzas-cartera.js';

const dinero=n=>Math.round((Number(n)+Number.EPSILON)*100)/100;
const soles=n=>`S/ ${dinero(n).toFixed(2)}`;
const f10=f=>String(f).slice(0,10);
const reloj=a=>a?.hoy||fechaLimaHoy();
const regla=f=>{try{return f();}catch(e){if(e.status)throw e;falla(e.message);}};
const evento=(repo,hoy,x)=>registrarEvento(repo,{hoy,...x});
export async function abrirCaso(repo,hoy,x){
  const caso=await repo.insertar('casos_finanzas',{id_pedido:x.id_pedido||null,id_documento:x.id_documento||null,tipo:x.tipo,motivo:x.motivo,estado:'ABIERTA',
    responsable:x.responsable||JEFATURA_FINANZAS,nivel:x.nivel||'N4',evidencia:x.evidencia||{},expediente:x.expediente||null,escalado_por:AGENTE_FINANZAS});
  await evento(repo,hoy,{evento:'ESCALAMIENTO_FINANZAS',id_pedido:x.id_pedido||null,id_documento:caso.id,accion:`Escaló a la Jefatura de Finanzas: ${x.motivo}`,regla:x.regla,nivel:'N4',detalle:{tipo:x.tipo}});
  return caso;
}
const casoAbierto=async(repo,tipo,id_documento)=>(await repo.listar('casos_finanzas',{tipo})).find(c=>c.id_documento===id_documento&&c.estado!=='RESUELTA');

// ======================= FIN-05 · Cartera y cobranza =======================
// Proceso diario: antigüedad, recordatorios, mora (suspender / reactivar / escalar) e indicadores.
export async function revisarCartera(repo,a={}){
  const P=await parametros(repo),hoy=reloj(a);
  const cartera=await repo.cartera();
  const abiertas=cartera.filter(c=>Number(c.saldo)>0);
  // Recordatorios (una sola vez por cuenta y tipo).
  const enviados=(await repo.listar('bitacora_eventos',{evento:'RECORDATORIO_COBRO'})).map(e=>e.id_documento);
  const recordatorios=recordatoriosPendientes(abiertas,hoy,enviados,P);
  for(const r of recordatorios)await evento(repo,hoy,{evento:'RECORDATORIO_COBRO',id_pedido:r.cuenta.id_pedido,id_documento:`${r.cuenta.id}:${r.tipo}`,
    accion:`Recordatorio ${r.tipo==='PREVIO'?'antes del vencimiento':'de factura vencida'} al cliente (vía Comercial): ${r.motivo}`,
    regla:r.tipo==='PREVIO'?`FIN-05: recordatorio ${P.recordatorio_dias_antes} días antes del vencimiento.`:'FIN-05: recordatorio después de vencida.',nivel:'N3'});
  // Mora por cliente.
  const porCliente=new Map();
  for(const c of abiertas){if(!porCliente.has(c.id_cliente))porCliente.set(c.id_cliente,[]);porCliente.get(c.id_cliente).push(c);}
  for(const s of await repo.clientesSuspendidos())if(!porCliente.has(s.id_cliente))porCliente.set(s.id_cliente,[]);
  const mora=[];
  for(const [id_cliente,cuentas] of porCliente){
    const cli=await repo.cliente(id_cliente);
    const m=evaluarMora({cuentas,hoy,suspendido:!!cli?.credito_suspendido},P);
    if(!m.accion)continue;
    mora.push({id_cliente,...m});
    if(m.accion==='SUSPENDER'){
      await repo.suspenderCredito(id_cliente,true,m.motivo);
      await evento(repo,hoy,{evento:'MORA_DETECTADA',id_documento:id_cliente,accion:`Crédito SUSPENDIDO por mora: ${m.motivo} Aviso a Comercial y Jefatura Comercial.`,regla:m.regla,nivel:'N3',detalle:m});
    }else if(m.accion==='REACTIVAR'){
      await repo.suspenderCredito(id_cliente,false,null);
      await evento(repo,hoy,{evento:'DECISION_FINANZAS',id_documento:id_cliente,accion:'Crédito reactivado: el cliente regularizó lo vencido',regla:m.regla,nivel:'N3'});
    }
    if((m.critica||m.accion==='ESCALAR_CRITICA')&&!(await casoAbierto(repo,'MORA_CRITICA',id_cliente)))
      await abrirCaso(repo,hoy,{tipo:'MORA_CRITICA',id_documento:id_cliente,motivo:m.motivo,regla:`FIN-05: mora mayor a ${P.mora_critica_dias} días escala a la Jefatura de Finanzas.`,
        evidencia:{cuentas:cuentas.map(c=>({numero:c.numero,vencimiento:c.vencimiento,saldo:c.saldo}))},expediente:{...m,cliente:cli?{id_cliente,razon_social:cli.razon_social}:null}});
  }
  return {hoy,antiguedad:antiguedad(abiertas,hoy),indicadores:indicadoresCobro({facturas:cartera,hoy}),recordatorios:recordatorios.map(r=>({id_cxc:r.cuenta.id,tipo:r.tipo,motivo:r.motivo})),mora};
}

// PROMESA_PAGO: Comercial interpreta la intención del cliente; Finanzas la registra. No cambia el vencimiento.
export async function registrarPromesaPago(repo,a){
  rechazarDecisionIA(a.origen==='IA'&&a.monto!=null?'IA':null); // la IA puede traer la fecha interpretada, no fijar importes
  const hoy=reloj(a);
  const c=(await repo.cartera()).find(x=>x.id===a.id_cxc);
  if(!c)falla('Cuenta por cobrar no encontrada.',404);
  const v=regla(()=>validarPromesaPago({fecha:f10(a.fecha||''),monto:a.monto,saldo:c.saldo,hoy}));
  const p=await repo.insertar('promesas_pago',{id_pedido:c.id_pedido,id_cxc:c.id,fecha_promesa:v.fecha,monto:v.monto,registrada_por:a.actor||'Agente Comercial'});
  await evento(repo,hoy,{evento:'PROMESA_PAGO',id_pedido:c.id_pedido,id_documento:p.id,agente:'Agente Comercial',rol:'Comercial',actor:a.actor||'Agente Comercial',
    accion:`Promesa de pago: ${soles(v.monto)} de ${c.numero||'la factura'} el ${v.fecha} (vencimiento sin cambios: ${f10(c.vencimiento)})`,regla:v.regla,nivel:'N3'});
  return {promesa:p,vencimiento:f10(c.vencimiento)};
}

// Prórroga: concede dentro de su facultad (cambia el vencimiento) o escala con el caso armado.
export async function solicitarProrroga(repo,a){
  const P=await parametros(repo),hoy=reloj(a);
  const c=(await repo.cartera()).find(x=>x.id===a.id_cxc);
  if(!c)falla('Cuenta por cobrar no encontrada.',404);
  if(!(Number(c.saldo)>0))falla('La factura ya está cobrada: no necesita prórroga.');
  const previas=(await repo.listar('prorrogas',{id_pedido:c.id_pedido})).filter(p=>p.id_cxc===c.id).length;
  const e=regla(()=>evaluarProrroga({dias:a.dias,previas,vencimiento:c.vencimiento},P));
  if(e.decision==='ESCALAR'&&!a.autorizado_por){
    const caso=await abrirCaso(repo,hoy,{tipo:'PRORROGA',id_pedido:c.id_pedido,id_documento:c.id,motivo:`${e.motivo} (${c.numero})`,regla:e.regla,
      evidencia:{factura:c.numero,vencimiento:f10(c.vencimiento),saldo:c.saldo},expediente:{solicitud:{id_cxc:c.id,dias:Number(a.dias),motivo:a.motivo||null},previas}});
    return {decision:'ESCALAR',caso};
  }
  await aplicarProrroga(repo,hoy,c,{dias:Number(a.dias),vencimiento_nuevo:e.vencimiento_nuevo,autorizado_por:a.autorizado_por||AGENTE_FINANZAS,regla:a.autorizado_por?'FIN-05: prórroga autorizada por la Jefatura de Finanzas.':e.regla,nivel:a.autorizado_por?'N4':e.nivel});
  return {decision:'CONCEDER',vencimiento_nuevo:e.vencimiento_nuevo};
}
async function aplicarProrroga(repo,hoy,c,{dias,vencimiento_nuevo,autorizado_por,regla:rg,nivel}){
  await repo.insertar('prorrogas',{id_pedido:c.id_pedido,id_cxc:c.id,dias,vencimiento_anterior:f10(c.vencimiento),vencimiento_nuevo,autorizado_por});
  await repo.actualizar('cuentas_por_cobrar',c.id,{vencimiento:vencimiento_nuevo});
  await evento(repo,hoy,{evento:autorizado_por===AGENTE_FINANZAS?'DECISION_FINANZAS':'DECISION_JEFATURA_FINANZAS',id_pedido:c.id_pedido,id_documento:c.id,
    agente:autorizado_por===AGENTE_FINANZAS?AGENTE_FINANZAS:JEFATURA_FINANZAS,actor:autorizado_por,
    accion:`Prórroga de ${dias} días a ${c.numero||'la factura'}: vence ${vencimiento_nuevo} (antes ${f10(c.vencimiento)})`,regla:rg,nivel});
}
// La Jefatura decide la prórroga escalada (se llama desde decidirEscalamiento).
export async function decidirProrrogaEscalada(repo,caso,a){
  if(a.decision!=='APROBAR')return null;
  const c=(await repo.cartera()).find(x=>x.id===caso.expediente.solicitud.id_cxc);
  if(!c)falla('Cuenta por cobrar no encontrada.',404);
  const P=await parametros(repo);
  const e=evaluarProrroga({dias:caso.expediente.solicitud.dias,previas:0,vencimiento:c.vencimiento},{...P,prorroga_max_dias:Infinity});
  await aplicarProrroga(repo,reloj(a),c,{dias:caso.expediente.solicitud.dias,vencimiento_nuevo:e.vencimiento_nuevo,autorizado_por:a.actor,regla:'FIN-05: prórroga fuera de facultad autorizada por la Jefatura de Finanzas.',nivel:'N4'});
  return {vencimiento_nuevo:e.vencimiento_nuevo};
}

// ======================= FIN-07 · Conciliación bancaria =======================
export async function conciliarExtracto(repo,a){
  rechazarDecisionIA(a.origen);
  const P=await parametros(repo),hoy=reloj(a);
  const banco=regla(()=>validarExtracto(a.lineas));
  const desde=banco.map(b=>b.fecha).sort()[0],hasta=banco.map(b=>b.fecha).sort().at(-1);
  // ERP del periodo (con margen de tolerancia en fechas).
  const erp=(await repo.movimientosErp()).filter(e=>f10(e.fecha)>=desdeMenos(desde,P)&&f10(e.fecha)<=desdeMas(hasta,P));
  const r=cruzarBanco({erp,banco},P);
  const ext=await repo.insertar('extractos_bancarios',{referencia:String(a.referencia||`EXT-${hoy}`).slice(0,60),fecha_desde:desde,fecha_hasta:hasta,
    saldo_inicial:a.saldo_inicial==null?null:dinero(a.saldo_inicial),saldo_final:a.saldo_final==null?null:dinero(a.saldo_final),lineas:banco,
    resultado:{conteo:r.conteo,puente:r.puente,diferencia:r.diferencia,control:r.control},cargado_por:a.actor||'Extracto bancario'});
  await evento(repo,hoy,{evento:'EXTRACTO_BANCARIO',id_documento:ext.id,agente:'Banco',rol:'Banco',actor:'Extracto bancario',
    accion:`Extracto ${ext.referencia}: ${banco.length} movimientos frente a ${erp.length} del ERP; diferencia ${soles(r.diferencia)}, control ${soles(r.control)}`,regla:r.regla,nivel:'N3',detalle:{conteo:r.conteo,puente:r.puente}});
  const acciones=[];
  for(const p of r.partidas){
    const x=accionPartida(p,P);
    if(x.accion==='NINGUNA')continue;
    const doc=p.banco?.id||p.erp?.id;
    if(x.accion==='ABONO_POR_IDENTIFICAR'){
      const ab=await registrarAbonoBanco(repo,{monto:p.banco.monto,fecha:p.banco.fecha,referencia:p.banco.referencia,titular:p.banco.descripcion,hoy});
      acciones.push({clase:p.clase,accion:x.accion,id:doc,abono:ab.abono?.id});
    }else if(x.accion==='AJUSTE'){
      await evento(repo,hoy,{evento:'DECISION_FINANZAS',id_documento:`${ext.id}:${doc}`,accion:`Ajuste bancario de ${soles(p.diferencia)} en ${doc}`,regla:x.regla,nivel:'N3',detalle:{partida:p}});
      acciones.push({clase:p.clase,accion:x.accion,id:doc,diferencia:p.diferencia});
    }else if(x.accion==='ESCALAR'){
      const caso=await abrirCaso(repo,hoy,{tipo:p.clase==='DUPLICADO_BANCO'?'RECLAMO_BANCO':'DIFERENCIA_BANCO',id_documento:`${ext.id}:${doc}`,motivo:x.motivo,regla:x.regla,evidencia:{partida:p},expediente:{extracto:ext.referencia,partida:p}});
      acciones.push({clase:p.clase,accion:x.accion,id:doc,caso:caso.id});
    }else{
      const caso=await repo.insertar('casos_finanzas',{id_pedido:null,id_documento:`${ext.id}:${doc}`,tipo:'VERIFICAR_BANCO',motivo:x.motivo,estado:'EN_REVISION',responsable:AGENTE_FINANZAS,nivel:'N3',evidencia:{partida:p}});
      await evento(repo,hoy,{evento:'DECISION_FINANZAS',id_documento:caso.id,accion:`Verificación: ${x.motivo}`,regla:x.regla,nivel:'N3'});
      acciones.push({clase:p.clase,accion:x.accion,id:doc,caso:caso.id});
    }
  }
  return {extracto:{id:ext.id,referencia:ext.referencia},...r,acciones};
}
const desdeMenos=(f,P)=>new Date(Date.parse(f)-P.banco_tolerancia_dias*864e5).toISOString().slice(0,10);
const desdeMas=(f,P)=>new Date(Date.parse(f)+P.banco_tolerancia_dias*864e5).toISOString().slice(0,10);

// ======================= FIN-12 · Flujo de caja proyectado =======================
// Entradas: saldo de cada CxC (en la fecha prometida si hay promesa, si no en su vencimiento) y los cobros esperados de lo
// aún no facturado (FIN-03). Salidas: las CxP aprobadas con saldo (Fase 3, FIN-10 y FIN-11). Saldo inicial: último extracto con saldo final.
export async function movimientosCaja(repo){
  const movs=[];
  const cartera=(await repo.cartera()).filter(c=>Number(c.saldo)>0);
  const promesas=await repo.listar('promesas_pago',{});
  for(const c of cartera){
    const p=promesas.filter(x=>x.id_cxc===c.id).sort((x,y)=>String(x.creado_en).localeCompare(String(y.creado_en))).at(-1);
    let resto=Number(c.saldo);
    if(p){const m=Math.min(resto,Number(p.monto));movs.push({fecha:f10(p.fecha_promesa),monto:dinero(m),origen:`Promesa de pago ${c.numero}`,evento:'PROMESA_PAGO',id_documento:c.id});resto=dinero(resto-m);}
    if(resto>0)movs.push({fecha:f10(c.vencimiento),monto:dinero(resto),origen:`Cobro de ${c.numero} (vencimiento)`,evento:'FACTURA_EMITIDA',id_documento:c.id});
  }
  for(const x of await repo.cobrosEsperados()){
    const pendientes=x.pagos.filter(p=>p.estado==='PENDIENTE');
    if(!pendientes.length)continue;
    if(!(Number(x.facturado)>0)){for(const p of pendientes)movs.push({fecha:f10(p.fecha_vencimiento),monto:dinero(p.monto),origen:`${p.tipo} del pedido (sin facturar)`,evento:'PEDIDO_CONFIRMADO',id_documento:p.id});}
    else{const resto=dinero(Number(x.total)-Number(x.facturado));if(resto>0)movs.push({fecha:pendientes.map(p=>f10(p.fecha_vencimiento)).sort().at(-1),monto:resto,origen:'Saldo del pedido aún por facturar',evento:'PEDIDO_CONFIRMADO',id_documento:x.id_pedido});}
  }
  // Fase 3 (FIN-10 y FIN-11): egresos. Cada CxP aprobada con saldo sale en su vencimiento; lo vencido sale hoy. Sin Fase 3 instalada no hay egresos.
  const cxp=(repo.tieneFase3&&!(await repo.tieneFase3()))?[]:(await repo.listar('cuentas_por_pagar',{})).filter(c=>Number(c.saldo)>0);
  for(const c of cxp)movs.push({fecha:f10(c.vencimiento),monto:-dinero(c.saldo),origen:`Pago de ${c.numero} (CxP)`,evento:'FACTURA_PROVEEDOR',id_documento:c.id});
  return movs;
}
export async function proyectarFlujoCaja(repo,a={}){
  const P=await parametros(repo),hoy=reloj(a);
  const ultimo=(await repo.listar('extractos_bancarios',{})).filter(e=>e.saldo_final!=null).at(-1);
  const saldo_inicial=a.saldo_inicial!=null?dinero(a.saldo_inicial):ultimo?Number(ultimo.saldo_final):0;
  const movimientos=await movimientosCaja(repo);
  const r=proyectarCaja({saldo_inicial,movimientos,hoy},P);
  const previa=(await repo.listar('proyecciones_caja',{})).at(-1);
  const variacion=previa?explicarVariacion(previa.movimientos,movimientos):[];
  const fila=await repo.insertar('proyecciones_caja',{fecha:hoy,saldo_inicial,movimientos,resultado:{saldo_final:r.saldo_final,alerta:r.alerta,hasta:r.hasta}});
  if(r.alerta){
    const id=`CAJA:${r.alerta.fecha}`;
    const ya=(await repo.listar('bitacora_eventos',{evento:'ALERTA_CAJA'})).some(e=>e.id_documento===id);
    if(!ya)await evento(repo,hoy,{evento:'ALERTA_CAJA',id_documento:id,accion:`${r.alerta.motivo} Aviso a la Jefatura de Finanzas y a la Jefatura Comercial; el agente prioriza la cobranza.`,regla:r.regla,nivel:'N4',detalle:r.alerta});
  }
  return {...r,id:fila.id,origen_saldo_inicial:a.saldo_inicial!=null?'INDICADO':ultimo?`Extracto ${ultimo.referencia}`:'Sin extracto: 0',variacion,
    nota:'Ingresos (CxC y cobros esperados) y egresos (CxP aprobadas, FIN-10 y FIN-11). Una promesa de pago mueve la proyección, no la contabilidad.'};
}

// Panel de cuentas por cobrar: una fila por factura con cliente, saldo, mora, promesa y prórroga. Solo lectura de datos ya calculados.
export async function panelCobranza(repo,hoy=fechaLimaHoy()){
  const cartera=await repo.cartera();
  const [promesas,prorrogas,abonos]=await Promise.all([repo.listar('promesas_pago',{}),repo.listar('prorrogas',{}),repo.listar('abonos',{})]);
  const nombres={};for(const id of new Set(cartera.map(c=>c.id_cliente)))nombres[id]=(await repo.cliente(id))?.razon_social||id;
  const filas=cartera.map(c=>{
    const pr=promesas.filter(x=>x.id_cxc===c.id).at(-1);
    const dias=Number(c.saldo)>0?Math.max(0,Math.round((Date.parse(f10(hoy))-Date.parse(f10(c.vencimiento)))/864e5)):0;
    return {id:c.id,id_pedido:c.id_pedido,id_cliente:c.id_cliente,cliente:nombres[c.id_cliente],numero:c.numero,fecha:f10(c.fecha),vencimiento:f10(c.vencimiento),monto:c.monto,saldo:c.saldo,
      estado:Number(c.saldo)===0?'COBRADA':dias>0?'VENCIDA':c.estado,dias_mora:dias,promesa:pr?{fecha:f10(pr.fecha_promesa),monto:pr.monto}:null,prorrogas:prorrogas.filter(x=>x.id_cxc===c.id).length};
  });
  const abiertas=filas.filter(f=>Number(f.saldo)>0);
  // Cobros ya aplicados (los registra el cliente o el banco): el agente los ve aquí, del más reciente al más antiguo.
  const cobros=abonos.filter(a=>a.id_cxc&&['APLICADO','IDENTIFICADO'].includes(a.estado)).map(a=>{const c=filas.find(x=>x.id===a.id_cxc)||{};
    return {id:a.id,fecha:f10(a.fecha),monto:a.monto,referencia:a.referencia||null,factura:c.numero||null,cliente:c.cliente||null,saldo:c.saldo??null,cobrada:Number(c.saldo)===0,registrado:a.creado_en||null};})
    .sort((x,y)=>String(y.registrado||y.fecha).localeCompare(String(x.registrado||x.fecha)));
  return {hoy:f10(hoy),filas,cobros,por_identificar:abonos.filter(a=>a.estado==='POR_IDENTIFICAR'),
    resumen:{por_cobrar:dinero(abiertas.reduce((t,f)=>t+Number(f.saldo),0)),vencido:dinero(abiertas.filter(f=>f.dias_mora>0).reduce((t,f)=>t+Number(f.saldo),0)),facturas_abiertas:abiertas.length}};
}
