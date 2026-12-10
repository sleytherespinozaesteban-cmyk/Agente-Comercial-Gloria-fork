// Agente de Finanzas · FIN-08 (discrepancias con ruta de resolución), FIN-09 (NC, devoluciones, cancelación), reglas de oro y bitácora.
import test from 'node:test';
import assert from 'node:assert/strict';
import {facturar,conciliarPedido,seguimiento} from '../lib/recorrido.js';
import {emitirNotaCredito,cancelarPedido,resolverCaso,decidirEscalamiento,revertirDecision,panelJefatura} from '../lib/finanzas.js';
import {rutaDiscrepancia,RUTAS_DISCREPANCIA,transicionCaso,validarNotaCredito,facultadNotaCredito,efectoNotaCredito,validarCancelacion} from '../lib/finanzas-reglas.js';
import {registrarEvento,EVENTOS_FINANZAS} from '../lib/finanzas-eventos.js';
import {parametrosEfectivos} from '../lib/finanzas-parametros.js';
import {casoPC4,entregar340,ID} from './fin_caso_pc4.mjs';

const P=parametrosEfectivos();
// Factura errónea cargada fuera de las reglas (p. ej. migrada de otro sistema): 20 cajas de PRD-001 que no se entregaron.
async function facturaErronea(repo,cajas){
  const total=Math.round(cajas*60*1.18*100)/100;
  const f=await repo.insertar('facturas',{id_pedido:ID,numero:'FAC-002',fecha:'2026-12-14',lineas:[{id_producto:'PRD-001',cajas,precio_unitario:60,descuento_pct:0,subtotal:cajas*60}],subtotal:cajas*60,igv:Math.round(cajas*60*0.18*100)/100,total,estado:'EMITIDA'});
  await repo.insertar('cuentas_por_cobrar',{id_pedido:ID,id_factura:f.id,monto:total,vencimiento:'2027-01-13',saldo:total,estado:'PENDIENTE'});
  return f;
}

test('FIN-08: cada motivo tiene la ruta de la tabla del documento y quién decide',()=>{
  assert.deepEqual(Object.keys(RUTAS_DISCREPANCIA),['PRODUCTO_FUERA_DEL_PEDIDO','GUIA_MAYOR_AL_PEDIDO','FACTURADO_MAS_QUE_ENTREGADO','FACTURA_NO_COINCIDE_CON_GUIA','FALTANTE_SIN_AUTORIZACION','MONTO_NO_COINCIDE']);
  assert.equal(rutaDiscrepancia({motivo:'PRODUCTO_FUERA_DEL_PEDIDO'},P).bloquea_factura,true);
  assert.equal(rutaDiscrepancia({motivo:'FALTANTE_SIN_AUTORIZACION'},P).responsable,'Jefatura Comercial');
  assert.equal(rutaDiscrepancia({motivo:'FACTURADO_MAS_QUE_ENTREGADO',montoNC:1416},P).escalar,false);
  assert.equal(rutaDiscrepancia({motivo:'FACTURADO_MAS_QUE_ENTREGADO',montoNC:2832},P).responsable,'Jefatura de Finanzas');
  assert.equal(rutaDiscrepancia({motivo:'MONTO_NO_COINCIDE',diferencia:5,tolerancia:0.01},P).escalar,true);
  assert.throws(()=>rutaDiscrepancia({motivo:'OTRO'},P),/sin ruta definida/);
  assert.equal(transicionCaso('ABIERTA','EN_REVISION'),'EN_REVISION');
  assert.throws(()=>transicionCaso('RESUELTA','ABIERTA'),/No se puede/);
});

test('Demo discrepancia: faltante sin autorización → caso ABIERTA → EN_REVISION (Comercial abre F8) → RESUELTA',async()=>{
  const repo=casoPC4(),h=await entregar340(repo,{renegociar:false});
  await facturar(repo,h);
  const c=await conciliarPedido(repo,h);
  assert.equal(c.estado,'DISCREPANCIA');
  const caso=repo.tablas.casos_finanzas.find(x=>x.ruta?.motivo==='FALTANTE_SIN_AUTORIZACION');
  assert.equal(caso.estado,'EN_REVISION');assert.equal(caso.responsable,'Jefatura Comercial');assert.equal(caso.evidencia.id_producto,'PRD-002');
  assert.match(caso.ruta.accion,/renegociación \(F8\)/);
  // MONTO_NO_COINCIDE: el agente recalcula precio, descuento e IGV; la diferencia es de cantidades → lo resuelve él.
  const monto=repo.tablas.casos_finanzas.find(x=>x.ruta?.motivo==='MONTO_NO_COINCIDE');
  assert.equal(monto.estado,'RESUELTA');assert.equal(monto.decidido_por,'Agente de Finanzas');
  await conciliarPedido(repo,h); // re-conciliar no duplica casos abiertos
  assert.equal(repo.tablas.casos_finanzas.filter(x=>x.ruta?.motivo==='FALTANTE_SIN_AUTORIZACION').length,1);
  await assert.rejects(()=>resolverCaso(repo,{id_caso:caso.id,resolucion:''}),/Describe la resolución/);
  const r=await resolverCaso(repo,{id_caso:caso.id,resolucion:'Cliente y Jefatura Comercial aprobaron la entrega de 20 cajas el martes',actor:'Carla Jefa Comercial',evidencia:{solicitud:'F8-1'}});
  assert.equal(r.estado,'RESUELTA');assert.equal(r.evidencia.solicitud,'F8-1');
  const s=await seguimiento(repo,ID);
  assert.ok(s.finanzas.casos.length>=2);
});

test('FIN-08 → FIN-09: facturado más que lo entregado dentro del tope → el agente emite NC y resuelve; la re-conciliación queda limpia',async()=>{
  const repo=casoPC4(),h=await entregar340(repo);
  await facturar(repo,h);await facturaErronea(repo,20);
  const c=await conciliarPedido(repo,h);
  assert.equal(c.discrepancias[0].motivo,'FACTURADO_MAS_QUE_ENTREGADO');
  const caso=repo.tablas.casos_finanzas.find(x=>x.ruta?.motivo==='FACTURADO_MAS_QUE_ENTREGADO');
  assert.equal(caso.estado,'RESUELTA');
  const nc=repo.tablas.notas_credito[0];
  assert.equal(nc.numero,'NC-001');assert.equal(nc.monto,1416);assert.equal(nc.motivo,'DISCREPANCIA');
  assert.equal(repo.tablas.cuentas_por_cobrar[1].saldo,0);
  const c2=await conciliarPedido(repo,h);
  assert.equal(c2.estado,'PARCIAL_AUTORIZADO');assert.equal(c2.discrepancias.length,0);
});

test('FIN-08 fuera de facultad: NC mayor al tope → escala a la Jefatura con expediente; decide una persona y se emite',async()=>{
  const repo=casoPC4(),h=await entregar340(repo);
  await facturar(repo,h);await facturaErronea(repo,40);
  await conciliarPedido(repo,h);
  const caso=repo.tablas.casos_finanzas.find(x=>x.ruta?.motivo==='FACTURADO_MAS_QUE_ENTREGADO');
  assert.equal(caso.responsable,'Jefatura de Finanzas');assert.equal(caso.nivel,'N4');assert.ok(caso.expediente.motivo);
  assert.equal(repo.tablas.notas_credito.length,0);
  assert.ok(repo.tablas.bitacora_eventos.some(e=>e.evento==='ESCALAMIENTO_FINANZAS'));
  await assert.rejects(()=>resolverCaso(repo,{id_caso:caso.id,resolucion:'x'}),/escalado/);
  // La Jefatura pide la NC (sobre el tope, también escala) y la aprueba ella.
  const f2=repo.tablas.facturas[1];
  const e=await emitirNotaCredito(repo,{...h,id_factura:f2.id,lineas:[{id_producto:'PRD-001',cajas:40}],motivo:'DISCREPANCIA'});
  assert.equal(e.estado,'ESCALADA');
  const panel=await panelJefatura(repo);
  assert.ok(panel.casos.some(x=>x.tipo==='NC_SOBRE_TOPE'));
  const d=await decidirEscalamiento(repo,{id_caso:e.caso.id,decision:'APROBAR',comentario:'Factura migrada con error',actor:'Ana Jefa'});
  assert.equal(d.resultado.estado,'EMITIDA');assert.equal(d.resultado.nota.autorizado_por,'Ana Jefa');
  await decidirEscalamiento(repo,{id_caso:caso.id,decision:'APROBAR',comentario:'Resuelto con NC-001',actor:'Ana Jefa'});
  assert.equal((await conciliarPedido(repo,h)).discrepancias.length,0);
});

test('Reglas FIN-09: NC ≤ facturado − NC previas, motivo obligatorio, tope de facultad y efecto en CxC / saldo a favor',()=>{
  const factura={numero:'FAC-001',total:1000,estado:'EMITIDA'};
  assert.throws(()=>validarNotaCredito({factura:null,monto:1,motivo:'MERMA'}),/factura original/);
  assert.throws(()=>validarNotaCredito({factura,monto:10,motivo:'X'}),/motivo/);
  assert.throws(()=>validarNotaCredito({factura,nc_previas:900,monto:101,motivo:'MERMA'}),/supera lo facturado/);
  assert.equal(validarNotaCredito({factura,nc_previas:900,monto:100,motivo:'MERMA'}).monto,100);
  assert.equal(facultadNotaCredito({monto:2000},P).decision,'EMITIR');
  assert.equal(facultadNotaCredito({monto:2000.01},P).decision,'ESCALAR');
  assert.deepEqual(efectoNotaCredito({monto:300,saldo_cxc:100}),{reduce_cxc:100,saldo_cxc:0,saldo_a_favor:200});
});

test('FIN-09: devolución sobre factura cobrada → NC con saldo a favor; DEVOLUCION_O_MERMA en bitácora; la Jefatura puede revertir',async()=>{
  const repo=casoPC4(),h=await entregar340(repo);
  const {factura,cuenta_por_cobrar:cxc}=await facturar(repo,h);
  await repo.actualizar('cuentas_por_cobrar',cxc.id,{saldo:0,estado:'COBRADA'});
  await assert.rejects(()=>emitirNotaCredito(repo,{...h,id_factura:factura.id,lineas:[{id_producto:'PRD-001',cajas:181}],motivo:'DEVOLUCION'}),/quedan 180/);
  const r=await emitirNotaCredito(repo,{...h,id_factura:factura.id,lineas:[{id_producto:'PRD-001',cajas:10}],motivo:'DEVOLUCION'});
  assert.equal(r.estado,'EMITIDA');assert.equal(r.nota.monto,708);assert.equal(r.efecto.saldo_a_favor,708);
  const ev=repo.tablas.bitacora_eventos.filter(e=>e.evento).map(e=>e.evento);
  assert.ok(ev.includes('DEVOLUCION_O_MERMA'));
  await assert.rejects(()=>emitirNotaCredito(repo,{...h,id_factura:factura.id,monto:100,motivo:'MERMA',origen:'IA'}),/IA solo interpreta/);
  await assert.rejects(()=>revertirDecision(repo,{...h,tipo:'NOTA_CREDITO',id_documento:r.nota.id,motivo:'x',actor:'Agente de Finanzas'}),/agente/);
  await revertirDecision(repo,{...h,tipo:'NOTA_CREDITO',id_documento:r.nota.id,motivo:'Devolución no llegó al almacén',actor:'Ana Jefa'});
  assert.equal(repo.tablas.notas_credito[0].estado,'ANULADA');
  assert.ok(repo.tablas.bitacora_eventos.some(e=>e.evento==='DECISION_REVERTIDA'));
});

test('FIN-09: cancelación de un pedido sin facturar libera reserva y deuda; con factura va por NC',async()=>{
  assert.throws(()=>validarCancelacion({estado:'FACTURADO',facturas:1}),/nota de crédito/);
  const repo=casoPC4();repo.inventario.deuda=25629.6;
  await repo.insertarPago({id_pedido:ID,tipo:'CREDITO',monto:25629.6,fecha_vencimiento:'2027-01-10'});
  await assert.rejects(()=>cancelarPedido(repo,{id_pedido:ID,hoy:'2026-12-11'}),/motivo/);
  await cancelarPedido(repo,{id_pedido:ID,hoy:'2026-12-11',motivo:'El cliente desistió'});
  assert.equal(repo.pedidoActual.estado,'CANCELADO');assert.equal(repo.inventario.deuda,0);assert.equal(repo.inventario.reservas_liberadas,true);
  assert.equal(repo.tablas.pagos[0].estado,'CANCELADO');
});

test('Regla de oro 9: todo evento lleva agente, rol, actor, ID, hora y regla; la bitácora es inmutable; ya no queda ningún evento declarado',async()=>{
  const repo=casoPC4(),h=await entregar340(repo);
  await facturar(repo,h);
  for(const e of repo.tablas.bitacora_eventos.filter(x=>x.evento)){
    assert.ok(e.agente&&e.rol&&e.actor&&e.creado_en&&(e.id_pedido||e.id_documento),JSON.stringify(e));
    assert.ok(e.detalle.regla,`${e.evento} sin regla`);
  }
  await assert.rejects(()=>repo.actualizar('bitacora_eventos',repo.tablas.bitacora_eventos[0].id,{accion:'x'}),/solo lectura/);
  // La Fase 3 activó los últimos eventos declarados (FACTURA_PROVEEDOR, RECEPCION_ACEPTADA, SOLICITUD_GASTO).
  assert.deepEqual(Object.entries(EVENTOS_FINANZAS).filter(([,d])=>d.declarado).map(([k])=>k),[]);
  await registrarEvento(repo,{evento:'FACTURA_PROVEEDOR',id_documento:'FP-1',accion:'x',regla:'FIN-10'});
  await assert.rejects(()=>registrarEvento(repo,{evento:'NO_EXISTE',id_pedido:ID}),/Evento no reconocido/);
  await assert.rejects(()=>registrarEvento(repo,{evento:'ABONO_RECIBIDO'}),/ID de pedido o de documento/);
});
