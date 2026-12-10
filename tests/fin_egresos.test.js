// Agente de Finanzas · Fase 3: FIN-10 (cuentas por pagar), FIN-11 (pagos), FIN-15 (gastos) y los egresos de FIN-12 y FIN-07.
// Ejemplo de S13: OC-013 de 100 cajas × S/ 28; se reciben 90; la factura cubre 100 → diferencia de 10 cajas (S/ 280).
import test from 'node:test';
import assert from 'node:assert/strict';
import {casoPC4,ID} from './fin_caso_pc4.mjs';
import {registrarProveedor,cambiarCuentaProveedor,emitirOrdenCompra,registrarRecepcionCompra,registrarFacturaProveedor,solicitarAprobacionDiferencia,proponerLotePago,aplicarPagoLote,
  solicitarGasto,casoDemoEgresos} from '../lib/finanzas-fase3.js';
import {decidirEscalamiento} from '../lib/finanzas.js';
import {proyectarFlujoCaja,conciliarExtracto} from '../lib/finanzas-fase2.js';
import {cotejarTresVias,armarLotePago,proveedorRequiereJefatura,evaluarGasto,validarPagoProveedor,validarProveedor,esDuplicada} from '../lib/finanzas-egresos.js';
import {parametrosEfectivos} from '../lib/finanzas-parametros.js';

const P=parametrosEfectivos(),HOY='2026-12-14',JEFA='Jefatura de Finanzas (demo)';
const prov0={ruc:'20512345678',razon_social:'Distribuidora PR-01 S.A.C.',cuenta_bancaria:'00219400000000000123',hoy:HOY};
async function escenario(){
  const repo=casoPC4();
  const prov=await registrarProveedor(repo,prov0);
  const oc=await emitirOrdenCompra(repo,{id_proveedor:prov.id,origen:'PLANEAMIENTO',descripcion:'Reposición de BEB-01',cantidad:100,precio_unitario:28,hoy:HOY});
  await registrarRecepcionCompra(repo,{id_oc:oc.id,cantidad:90,fecha:HOY,hoy:HOY});
  return {repo,prov,oc};
}
const fp=(prov,oc,o={})=>({id_proveedor:prov.id,id_oc:oc.id,numero:'FP-013',cantidad:100,precio_unitario:28,fecha:HOY,vencimiento:HOY,hoy:HOY,...o});

test('Reglas FIN-10 (S13): 100 facturadas − 90 recibidas = 10 cajas, S/ 280; con 90 válidas quedan S/ 2 520',()=>{
  const oc={precio_unitario:28,cantidad:100},base={precio_unitario:28,cantidad:100};
  const r=cotejarTresVias({oc,recibido:90,factura:base},P);
  assert.equal(r.resultado,'INCIDENCIA');assert.equal(r.diferencias[0].cantidad,10);assert.equal(r.diferencias[0].importe,280);assert.equal(r.subtotal_valido,2520);
  assert.equal(cotejarTresVias({oc,recibido:90,factura:{...base,cantidad:90}},P).resultado,'APROBADA');
  const precio=cotejarTresVias({oc,recibido:100,factura:{...base,precio_unitario:30}},P);
  assert.equal(precio.diferencias[0].tipo,'PRECIO_DISTINTO');assert.equal(precio.diferencias[0].importe,200);
  // Con tolerancia de precio de 10 % el mismo precio pasa; lo ya facturado no se puede pagar dos veces.
  assert.equal(cotejarTresVias({oc,recibido:100,factura:{...base,precio_unitario:30}},{...P,cotejo_tolerancia_precio_pct:10}).resultado,'APROBADA');
  assert.equal(cotejarTresVias({oc,recibido:100,facturado_previo:60,factura:{...base,cantidad:50}},P).diferencias[0].cantidad,10);
  assert.throws(()=>validarProveedor({ruc:'123',razon_social:'X',cuenta_bancaria:'1'}),/RUC/);
  assert.equal(esDuplicada({existentes:[{id_proveedor:'a',numero:'fp-1',estado:'APROBADA'}],id_proveedor:'a',numero:'FP-1'}),true);
  assert.equal(esDuplicada({existentes:[{id_proveedor:'a',numero:'FP-1',estado:'REEMPLAZADA'}],id_proveedor:'a',numero:'FP-1'}),false);
});

test('FIN-10: la factura que excede lo recibido queda en incidencia, bloqueada fuera del pago; la corregida se aprueba y crea la CxP',async()=>{
  const {repo,prov,oc}=await escenario();
  const r=await registrarFacturaProveedor(repo,fp(prov,oc));
  assert.equal(r.factura.estado,'INCIDENCIA');assert.equal(r.cxp,null);assert.equal(r.cotejo.importe_diferencia,280);
  assert.equal(repo.tablas.cuentas_por_pagar.length,0);
  assert.ok(repo.tablas.casos_finanzas.some(c=>c.tipo==='INCIDENCIA_FACTURA_PROVEEDOR'&&c.estado==='EN_REVISION'&&c.responsable==='Agente de Finanzas'));
  await assert.rejects(()=>registrarFacturaProveedor(repo,fp(prov,oc)),/duplicada/);
  const c=await registrarFacturaProveedor(repo,fp(prov,oc,{numero:'FP-013-R',cantidad:90,reemplaza:r.factura.id}));
  assert.equal(c.factura.estado,'APROBADA');assert.equal(c.cxp.monto,2973.6); // 90 × 28 = 2 520 + IGV 18 %
  assert.equal(repo.tablas.facturas_proveedor.find(f=>f.id===r.factura.id).estado,'REEMPLAZADA');
  assert.ok(repo.tablas.casos_finanzas.every(x=>x.estado==='RESUELTA'));
  // Lo ya facturado y aprobado no se puede facturar otra vez contra la misma recepción.
  const otra=await registrarFacturaProveedor(repo,fp(prov,oc,{numero:'FP-014',cantidad:10}));
  assert.equal(otra.factura.estado,'INCIDENCIA');
  const ev=repo.tablas.bitacora_eventos.map(e=>e.evento);
  for(const e of ['ORDEN_COMPRA','RECEPCION_ACEPTADA','FACTURA_PROVEEDOR','ALERTA_FINANZAS','DECISION_FINANZAS'])assert.ok(ev.includes(e),e);
});

test('FIN-10: una recepción no puede superar la orden; una factura solo reemplaza a otra en incidencia',async()=>{
  const {repo,prov,oc}=await escenario();
  await assert.rejects(()=>registrarRecepcionCompra(repo,{id_oc:oc.id,cantidad:11,fecha:HOY,hoy:HOY}),/solo admite 10 más/);
  await assert.rejects(()=>registrarFacturaProveedor(repo,fp(prov,oc,{numero:'FP-099',cantidad:90,reemplaza:'no-existe'})),/incidencia/);
  await assert.rejects(()=>registrarFacturaProveedor(repo,{...fp(prov,oc),origen_decision:'IA'}),/La IA solo interpreta/);
});

test('FIN-10: aprobar una diferencia tal cual viene la factura solo lo decide la Jefatura de Finanzas',async()=>{
  const {repo,prov,oc}=await escenario();
  const r=await registrarFacturaProveedor(repo,fp(prov,oc));
  const {caso}=await solicitarAprobacionDiferencia(repo,{id_factura:r.factura.id,motivo:'El proveedor entregará las 10 cajas mañana',hoy:HOY});
  assert.equal(caso.responsable,'Jefatura de Finanzas');
  await assert.rejects(()=>decidirEscalamiento(repo,{id_caso:caso.id,decision:'APROBAR',comentario:'ok',actor:'Agente de Finanzas',hoy:HOY}),/no lo puede decidir un agente/);
  const d=await decidirEscalamiento(repo,{id_caso:caso.id,decision:'APROBAR',comentario:'Autorizado',actor:JEFA,hoy:HOY});
  assert.equal(d.resultado.cxp.monto,3304);assert.equal(repo.tablas.facturas_proveedor[0].estado,'APROBADA');
});

test('FIN-11: el primer pago a un proveedor nuevo escala; la Jefatura lo autoriza; el agente aplica el pago y la CxP queda en cero',async()=>{
  const {repo,prov,oc}=await escenario();
  await registrarFacturaProveedor(repo,fp(prov,oc,{numero:'FP-013-R',cantidad:90}));
  assert.equal(proveedorRequiereJefatura({proveedor:prov,pagos_previos:0}).requiere,true);
  const p=await proponerLotePago(repo,{hoy:HOY,caja_disponible:50000});
  assert.equal(p.lote,null);assert.equal(p.caso.tipo,'PAGO_ESCALADO');assert.match(p.caso.motivo,/Proveedor nuevo/);
  assert.equal((await proponerLotePago(repo,{hoy:HOY,caja_disponible:50000})).caso,null); // no duplica el caso abierto
  const d=await decidirEscalamiento(repo,{id_caso:p.caso.id,decision:'APROBAR',comentario:'Proveedor y cuenta verificados',actor:JEFA,hoy:HOY});
  assert.equal(d.resultado.lote.total,2973.6);assert.equal(repo.tablas.proveedores[0].cuenta_verificada,true);
  const a=await aplicarPagoLote(repo,{id_lote:d.resultado.lote.id,referencia_banco:'BAN-072',fecha:HOY,hoy:HOY});
  assert.equal(a.pagos.length,1);assert.equal(repo.tablas.cuentas_por_pagar[0].saldo,0);assert.equal(repo.tablas.cuentas_por_pagar[0].estado,'PAGADA');
  assert.equal(repo.tablas.lotes_pago[0].estado,'EJECUTADO');
  await assert.rejects(()=>aplicarPagoLote(repo,{id_lote:d.resultado.lote.id,hoy:HOY}),/EJECUTADO/);
  assert.ok(repo.tablas.bitacora_eventos.some(e=>e.evento==='PAGO_AUTORIZADO'));
});

test('FIN-11: con proveedor verificado el agente autoriza hasta el tope; sobre el tope, sin caja conocida o con caja insuficiente escala',async()=>{
  const {repo,prov,oc}=await escenario();
  await registrarFacturaProveedor(repo,fp(prov,oc,{numero:'FP-013-R',cantidad:90}));
  await repo.actualizar('proveedores',prov.id,{cuenta_verificada:true});
  // Sin saldo de caja conocido no se autoriza nada.
  let r=await proponerLotePago(repo,{hoy:HOY});
  assert.equal(r.lote,null);assert.match(r.caso.motivo,/Saldo de caja desconocido/);
  await repo.actualizar('casos_finanzas',r.caso.id,{estado:'RESUELTA'});
  // Caja insuficiente (2 973,60 con mínima 0).
  r=await proponerLotePago(repo,{hoy:HOY,caja_disponible:1000});
  assert.equal(r.lote,null);assert.match(r.caso.motivo,/no cubre/);
  await repo.actualizar('casos_finanzas',r.caso.id,{estado:'RESUELTA'});
  // Con caja y proveedor verificado, lo autoriza el agente (N2) y deja la orden de pago al banco.
  r=await proponerLotePago(repo,{hoy:HOY,caja_disponible:10000});
  assert.equal(r.lote.estado,'AUTORIZADO');assert.equal(r.lote.autorizado_por,'Agente de Finanzas');assert.equal(r.caso,null);
  const ap=armarLotePago({cuentas:[{id:'c1',id_proveedor:'p',numero:'F1',saldo:15000,vencimiento:HOY},{id:'c2',id_proveedor:'p',numero:'F2',saldo:9000,vencimiento:HOY}],
    proveedores:[{id:'p',cuenta_verificada:true,estado:'ACTIVO'}],hoy:HOY,caja_disponible:100000},P);
  assert.equal(ap.total_autorizar,15000);assert.match(ap.escalar[0].motivos[0],/pasaría de S\/ 20000/);
  await assert.rejects(async()=>validarPagoProveedor({monto:5000,saldo:100,fecha:HOY}),/supera el saldo/);
});

test('FIN-11: un cambio de cuenta bancaria deja la cuenta sin verificar y el siguiente pago escala',async()=>{
  const {repo,prov,oc}=await escenario();
  await registrarFacturaProveedor(repo,fp(prov,oc,{numero:'FP-013-R',cantidad:90}));
  await repo.actualizar('proveedores',prov.id,{cuenta_verificada:true});
  await cambiarCuentaProveedor(repo,{id_proveedor:prov.id,cuenta_bancaria:'00219400000000009999',hoy:HOY});
  const r=await proponerLotePago(repo,{hoy:HOY,caja_disponible:50000});
  assert.equal(r.lote,null);assert.match(r.caso.motivo,/Cuenta bancaria sin verificar|Proveedor nuevo/);
  assert.ok(repo.tablas.bitacora_eventos.some(e=>e.evento==='ALERTA_FINANZAS'&&e.detalle.tipo==='CAMBIO_CUENTA'));
});

test('FIN-15: gasto hasta S/ 1 000 lo aprueba el agente y genera la OC; sobre el tope escala; la Jefatura aprueba o rechaza',async()=>{
  const repo=casoPC4(),prov=await registrarProveedor(repo,prov0);
  assert.equal(evaluarGasto({monto:1000,concepto:'Repuesto'},P).decision,'APROBAR');assert.equal(evaluarGasto({monto:1000.01,concepto:'Repuesto'},P).decision,'ESCALAR');
  const ok=await solicitarGasto(repo,{id_proveedor:prov.id,concepto:'Sello de la cerradora',monto:850,hoy:HOY});
  assert.equal(ok.decision,'APROBAR');assert.equal(ok.oc.origen,'GASTO');assert.equal(ok.oc.subtotal,850);
  const grande=await solicitarGasto(repo,{id_proveedor:prov.id,concepto:'Motor de la cerradora',monto:4800,hoy:HOY});
  assert.equal(grande.decision,'ESCALAR');assert.equal(grande.caso.responsable,'Jefatura de Finanzas');assert.equal(repo.tablas.ordenes_compra.length,1);
  const d=await decidirEscalamiento(repo,{id_caso:grande.caso.id,decision:'APROBAR',comentario:'Parada de línea: urgente',actor:JEFA,hoy:HOY});
  assert.equal(d.resultado.oc.subtotal,4800);assert.equal(repo.tablas.solicitudes_gasto.at(-1).estado,'APROBADA');
  const otro=await solicitarGasto(repo,{id_proveedor:prov.id,concepto:'Compresor',monto:2500,hoy:HOY});
  await decidirEscalamiento(repo,{id_caso:otro.caso.id,decision:'RECHAZAR',comentario:'Fuera de presupuesto',actor:JEFA,hoy:HOY});
  assert.equal(repo.tablas.solicitudes_gasto.at(-1).estado,'RECHAZADA');assert.equal(repo.tablas.ordenes_compra.length,2);
  assert.ok(repo.tablas.bitacora_eventos.some(e=>e.evento==='SOLICITUD_GASTO'));
});

test('FIN-12 con egresos: la CxP aprobada sale de la caja en su vencimiento; FIN-07 concilia el cargo del banco con el pago (BAN-072)',async()=>{
  const {repo,prov,oc}=await escenario();
  await registrarFacturaProveedor(repo,fp(prov,oc,{numero:'FP-013-R',cantidad:90,vencimiento:'2026-12-20'}));
  let r=await proyectarFlujoCaja(repo,{hoy:HOY,saldo_inicial:10000});
  assert.ok(r.dias.some(d=>d.fecha==='2026-12-20'&&d.salidas===-2973.6));assert.equal(r.saldo_final,7026.4);
  const lote=await proponerLotePago(repo,{hoy:'2026-12-19',caja_disponible:10000});
  assert.equal(lote.lote,null); // proveedor nuevo
  await repo.actualizar('proveedores',prov.id,{cuenta_verificada:true});
  await repo.actualizar('casos_finanzas',lote.caso.id,{estado:'RESUELTA'});
  const l2=await proponerLotePago(repo,{hoy:'2026-12-19',caja_disponible:10000});
  await aplicarPagoLote(repo,{id_lote:l2.lote.id,referencia_banco:'BAN-072',fecha:'2026-12-20',hoy:'2026-12-20'});
  r=await proyectarFlujoCaja(repo,{hoy:'2026-12-21',saldo_inicial:7026.4});
  assert.equal(r.saldo_final,7026.4); // ya pagada: no vuelve a salir
  const c=await conciliarExtracto(repo,{hoy:'2026-12-21',lineas:[{id:'BAN-072',referencia:'BAN-072',monto:-2973.6,fecha:'2026-12-20'}]});
  assert.equal(c.conteo.CONCILIADO,1);assert.equal(c.control,0);
});

test('Demostración S13 de punta a punta: incidencia, corrección, CxP y pago escalado por proveedor nuevo',async()=>{
  const repo=casoPC4();
  const r=await casoDemoEgresos(repo,{hoy:HOY});
  assert.equal(r.incidencia.resultado,'INCIDENCIA');assert.equal(r.corregida.resultado,'APROBADA');assert.equal(r.cxp.monto,2973.6);assert.equal(r.lote.caso.tipo,'PAGO_ESCALADO');
  const otra=await casoDemoEgresos(repo,{hoy:HOY}); // repetible: reutiliza al proveedor y numera aparte
  assert.equal(otra.incidencia.resultado,'INCIDENCIA');assert.equal(repo.tablas.proveedores.length,1);assert.equal(repo.tablas.ordenes_compra.length,2);
  assert.ok(ID);
});
