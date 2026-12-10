// Agente de Finanzas · Fase 3: FIN-13 (asientos y cierre), FIN-14 (indicadores y variación), revisión periódica de líneas (FIN-02)
// y compuerta financiera (FIN-03).
import test from 'node:test';
import assert from 'node:assert/strict';
import {facturar,recibirAbono,prepararPedido,despachar} from '../lib/recorrido.js';
import {alConfirmarPedido,emitirNotaCredito,revertirDecision} from '../lib/finanzas.js';
import {contabilizar,prepararCierre,firmarCierre,indicadoresGerenciales,analisisVariacion,revisarLineasCredito,acreditarPagoPrevio,registrarProveedor,emitirOrdenCompra,
  registrarRecepcionCompra,registrarFacturaProveedor} from '../lib/finanzas-fase3.js';
import {armarAsiento,verificarBalance,saldosMayor,conciliarAuxiliares,estadosDelPeriodo,variacionUtilidadBruta,variacionFlujoOperativo,margenFactura,validarFirmaCierre,costoDe} from '../lib/finanzas-contable.js';
import {evaluarRevisionLinea} from '../lib/finanzas-egresos.js';
import {parametrosEfectivos} from '../lib/finanzas-parametros.js';
import {repoMemoria} from './repo_memoria.mjs';
import {casoPC4,entregar340,ID,VIE} from './fin_caso_pc4.mjs';

const P=parametrosEfectivos();
const COSTOS={'PRD-001':{costo:42,margen_minimo:15},'PRD-002':{costo:40,margen_minimo:15},'PRD-003':{costo:44,margen_minimo:25}};

test('Reglas FIN-13: cada tipo de asiento cuadra al céntimo y uno descuadrado se rechaza',()=>{
  const v=armarAsiento('VENTA',{numero:'FAC-001',subtotal:1000,igv:180,total:1180,costo:700});
  assert.deepEqual(v.lineas.map(l=>l.cuenta),['12','70','40','69','21']);assert.equal(v.debe,1880);assert.equal(v.haber,1880);
  assert.equal(armarAsiento('COBRO',{monto:600}).lineas[0].cuenta,'10');
  const nc=armarAsiento('NOTA_CREDITO',{numero:'NC-001',monto:118});
  assert.equal(nc.lineas.find(l=>l.cuenta==='70').debe,100);assert.equal(nc.lineas.find(l=>l.cuenta==='40').debe,18);
  assert.equal(armarAsiento('REVERSA_NOTA_CREDITO',{numero:'NC-001',monto:118}).lineas.find(l=>l.cuenta==='12').debe,118);
  const c=armarAsiento('COMPRA',{numero:'FP-1',subtotal:2520,igv:453.6,total:2973.6});assert.equal(c.lineas.find(l=>l.cuenta==='42').haber,2973.6);
  assert.equal(armarAsiento('PAGO_PROVEEDOR',{monto:2973.6,numero:'PAG-001'}).lineas[0].cuenta,'42');
  assert.throws(()=>verificarBalance([{cuenta:'10',debe:100,haber:0},{cuenta:'12',debe:0,haber:99.99}]),/no cuadra/);
  assert.throws(()=>armarAsiento('OTRO',{}),/desconocido/);
  assert.equal(costoDe([{id_producto:'PRD-001',cajas:2}],COSTOS),84);
});

test('FIN-13 con el caso La Alameda: contabiliza venta con costo y cobro, es idempotente y el mayor concilia con la CxC',async()=>{
  const repo=casoPC4(),h=await entregar340(repo);
  await facturar(repo,h);
  await recibirAbono(repo,{...h,monto:10000,referencia:'OP-123',fecha:'2026-12-15',hoy:'2026-12-15'});
  const r=await contabilizar(repo,{hoy:'2026-12-20'});
  assert.deepEqual(r.por_tipo,{VENTA:1,COBRO:1});assert.equal(r.bloqueados.length,0);
  const venta=repo.tablas.asientos.find(a=>a.tipo==='VENTA');
  assert.equal(venta.lineas.find(l=>l.cuenta==='69').debe,14440); // 180×42 + 40×40 + 120×44
  assert.equal((await contabilizar(repo,{hoy:'2026-12-20'})).creados,0);
  const mayor=saldosMayor(repo.tablas.asientos);
  assert.equal(mayor[12].saldo,24260.8-10000);
  const cxc=repo.tablas.cuentas_por_cobrar.reduce((t,c)=>t+c.saldo,0);
  assert.equal(conciliarAuxiliares({mayor,cxc_saldo:cxc,cxp_saldo:0}).cuadra,true);
  assert.equal(conciliarAuxiliares({mayor,cxc_saldo:cxc+1,cxp_saldo:0}).filas[0].diferencia,-1);
  const e=estadosDelPeriodo(repo.tablas.asientos,'2026-12');
  assert.equal(e.resultados.ventas,20560);assert.equal(e.resultados.costo_ventas,14440);assert.equal(e.flujo_efectivo.cobros_clientes,10000);
  assert.ok(repo.tablas.bitacora_eventos.some(x=>x.evento==='ASIENTO_REGISTRADO'));
});

test('FIN-13: una NC anulada genera su reversa y el cierre cuadra con CxC y CxP',async()=>{
  const repo=casoPC4(),h=await entregar340(repo);
  await facturar(repo,h);
  const fac=repo.tablas.facturas[0];
  const nc=await emitirNotaCredito(repo,{...h,id_factura:fac.id,monto:500,motivo:'AJUSTE_PRECIO'});
  await contabilizar(repo,{hoy:'2026-12-20'});
  assert.ok(repo.tablas.asientos.some(a=>a.tipo==='NOTA_CREDITO'));
  await revertirDecision(repo,{tipo:'NOTA_CREDITO',id_documento:nc.nota.id,id_pedido:ID,motivo:'Error de registro',actor:'Jefatura de Finanzas (demo)',hoy:'2026-12-21'});
  const r=await contabilizar(repo,{hoy:'2026-12-21'});
  assert.equal(r.por_tipo.REVERSA_NOTA_CREDITO,1);
  const c=await prepararCierre(repo,{hoy:'2026-12-21',periodo:'2026-12'});
  assert.equal(c.auxiliares.cuadra,true);
});

test('FIN-13: el agente prepara el cierre y solo una persona lo firma; un periodo cerrado no admite asientos nuevos',async()=>{
  const repo=casoPC4(),h=await entregar340(repo);
  await facturar(repo,h);
  await recibirAbono(repo,{...h,monto:5000,referencia:'OP-1',fecha:'2026-12-15',hoy:'2026-12-15'});
  const c=await prepararCierre(repo,{hoy:'2026-12-20',periodo:'2026-12'});
  assert.equal(c.evaluacion.puede_firmarse,true);assert.equal(c.cierre.estado,'PREPARADO');assert.equal(c.cierre.preparado_por,'Agente de Finanzas');
  await assert.rejects(()=>firmarCierre(repo,{id_cierre:c.cierre.id,actor:'Agente de Finanzas',hoy:'2026-12-20'}),/lo firma una persona responsable/);
  assert.throws(()=>validarFirmaCierre({firmante:''}),/Indica quién firma/);
  const f=await firmarCierre(repo,{id_cierre:c.cierre.id,actor:'Jefatura de Finanzas (demo)',hoy:'2026-12-20'});
  assert.equal(f.estado,'CERRADO');
  await assert.rejects(()=>firmarCierre(repo,{id_cierre:c.cierre.id,actor:'Jefatura de Finanzas (demo)',hoy:'2026-12-20'}),/ya fue firmado/);
  await assert.rejects(()=>prepararCierre(repo,{hoy:'2026-12-21',periodo:'2026-12'}),/ya está cerrado/);
  // Un cobro nuevo con fecha dentro del periodo cerrado no se contabiliza solo: queda bloqueado y alerta.
  await recibirAbono(repo,{...h,monto:1000,referencia:'OP-2',fecha:'2026-12-18',hoy:'2026-12-22'});
  const r=await contabilizar(repo,{hoy:'2026-12-22'});
  assert.equal(r.creados,0);assert.equal(r.bloqueados.length,1);
  assert.ok(repo.tablas.bitacora_eventos.some(e=>e.evento==='ALERTA_FINANZAS'&&/periodo cerrado/.test(e.accion)));
  assert.ok(repo.tablas.bitacora_eventos.some(e=>e.evento==='CIERRE_PERIODO'));
});

test('FIN-13: el cierre no se puede firmar si los auxiliares no cuadran o hay casos abiertos',async()=>{
  const repo=casoPC4(),h=await entregar340(repo);
  await facturar(repo,h);
  await contabilizar(repo,{hoy:'2026-12-20'});
  await repo.actualizar('cuentas_por_cobrar',repo.tablas.cuentas_por_cobrar[0].id,{saldo:1}); // el auxiliar se desvía del mayor
  const c=await prepararCierre(repo,{hoy:'2026-12-20',periodo:'2026-12'});
  assert.equal(c.evaluacion.puede_firmarse,false);assert.match(c.evaluacion.motivos[0],/auxiliares/);
  await assert.rejects(()=>firmarCierre(repo,{id_cierre:c.cierre.id,actor:'Jefatura de Finanzas (demo)',hoy:'2026-12-20'}),/No se puede firmar/);
});

test('FIN-14 con los números de S14: Ferreycorp (−203,0 = +54,7 − 257,7) y Alicorp (−625,8)',()=>{
  const f=variacionUtilidadBruta({ventas0:7590,utilidad0:1996,ventas1:7798,utilidad1:1793});
  assert.equal(f.efecto_volumen,54.7);assert.equal(f.efecto_margen,-257.7);assert.equal(f.variacion,-203);assert.equal(f.control,0);assert.equal(f.margen0_pct,26.3);assert.equal(f.margen1_pct,22.99);
  assert.match(f.explicacion,/no separa tipo de cambio de mezcla/);
  const a=variacionFlujoOperativo({rubros:{'Mayores cobros de clientes':591.9,'Mayores pagos a proveedores':-606.4,'Aumento de otros pagos de efectivo':-287.9,'Mayor impuesto a las ganancias pagado':-127,'Otros rubros netos':-196.4}});
  assert.equal(a.variacion_flujo_operativo,-625.8);assert.equal(a.rubro_mayor,'Mayores pagos a proveedores');
  assert.throws(()=>variacionUtilidadBruta({ventas0:0,utilidad0:0,ventas1:1,utilidad1:1}),/mayores que cero/);
});

test('FIN-14: indicadores gerenciales y margen realizado frente al mínimo del producto',async()=>{
  const m=margenFactura({lineas:[{id_producto:'PRD-001',cajas:10,precio_unitario:60,descuento_pct:0},{id_producto:'PRD-003',cajas:10,precio_unitario:62,descuento_pct:0}],costos:COSTOS});
  assert.equal(m[0].margen_pct,30);assert.equal(m[0].bajo_minimo,false);assert.equal(m[1].margen_pct,29.03);assert.equal(m[1].bajo_minimo,false);
  const bajo=margenFactura({lineas:[{id_producto:'PRD-003',cajas:10,precio_unitario:62,descuento_pct:12}],costos:COSTOS});
  assert.equal(bajo[0].bajo_minimo,true); // con 12 % de descuento el margen cae bajo el 25 % mínimo
  const repo=casoPC4(),h=await entregar340(repo);
  await facturar(repo,h);
  const r=await indicadoresGerenciales(repo,{hoy:'2026-12-20'});
  assert.equal(r.cobranza.antiguedad.total,24260.8);assert.equal(r.facturacion.dias_constancia_a_factura,0);assert.equal(r.margen.lineas.length,3);assert.equal(r.pagar.cxp_total,0);
});

test('FIN-14: análisis de variación entre dos periodos contabilizados',async()=>{
  const repo=casoPC4(),h=await entregar340(repo);
  await facturar(repo,h);
  await recibirAbono(repo,{...h,monto:10000,referencia:'OP-1',fecha:'2026-12-15',hoy:'2026-12-15'});
  await contabilizar(repo,{hoy:'2026-12-20'});
  await repo.insertar('asientos',{tipo:'VENTA',id_documento:'x',fecha:'2026-11-10',periodo:'2026-11',glosa:'Venta previa',lineas:armarAsiento('VENTA',{numero:'F0',subtotal:10000,igv:1800,total:11800,costo:7000}).lineas});
  const r=await analisisVariacion(repo,{periodo_anterior:'2026-11',periodo_actual:'2026-12'});
  assert.equal(r.utilidad_bruta.control,0);assert.equal(r.periodos.anterior.resultados.ventas,10000);
  await assert.rejects(()=>analisisVariacion(repo,{periodo_anterior:'2026-10',periodo_actual:'2026-12'}),/necesitan asientos/);
  assert.equal((await analisisVariacion(repo,{ventas0:7590,utilidad0:1996,ventas1:7798,utilidad1:1793})).utilidad_bruta.variacion,-203);
});

test('FIN-02 revisión periódica: buen historial y uso alto → el agente oferta +30 % (el cliente acepta); sin cambios si no cumple o ya hay oferta',async()=>{
  const cliente={id_cliente:'CLI-1',razon_social:'La Alameda',ruc:'20123456789',linea_credito:30000,plazo_credito_dias:30,deuda_vigente:25000};
  const pagadas=[1,2,3].map(i=>({numero:`F${i}`,fecha:'2026-09-0'+i,vencimiento:'2026-10-0'+i,saldo:0,total:1000,fecha_pago:'2026-10-0'+i}));
  const repo=repoMemoria({pedido:{id_pedido:'p'},clientes:[cliente],historial:{'CLI-1':pagadas}});
  const r=await revisarLineasCredito(repo,{hoy:'2026-12-14',ahora:'2026-12-14T10:00:00Z'});
  assert.equal(r.ofertas[0].monto,39000);assert.equal(repo.solicitudes[0].estado,'OFERTADO');assert.match(repo.solicitudes[0].regla,/revisión periódica/);
  assert.equal(repo.clientes[0].linea_credito,30000); // la línea solo cambia cuando el cliente acepta
  const otra=await revisarLineasCredito(repo,{hoy:'2026-12-15'});
  assert.equal(otra.ofertas.length,0);assert.match(otra.sin_cambio[0].motivo,/oferta pendiente/);
  const exp=h=>({facturas_vencidas:0,deuda_vigente:25000,historial:h});
  assert.match(evaluarRevisionLinea({cliente,expediente:exp({facturas_pagadas:3,pagos_tardios:1}),hoy:'2026-12-14'},P).motivo,/Sin buen historial/);
  assert.match(evaluarRevisionLinea({cliente:{...cliente,deuda_vigente:1000},expediente:{...exp({facturas_pagadas:3,pagos_tardios:0}),deuda_vigente:1000},hoy:'2026-12-14'},P).motivo,/Uso de la línea/);
  assert.match(evaluarRevisionLinea({cliente,expediente:{...exp({facturas_pagadas:3,pagos_tardios:0}),facturas_vencidas:1},hoy:'2026-12-14'},P).motivo,/vencidas/);
  assert.match(evaluarRevisionLinea({cliente:{...cliente,credito_suspendido:true},expediente:exp({facturas_pagadas:3,pagos_tardios:0}),hoy:'2026-12-14'},P).motivo,/suspendido/);
  assert.match(evaluarRevisionLinea({cliente,expediente:exp({facturas_pagadas:3,pagos_tardios:0}),hoy:'2026-12-14',ultima_revision:'2026-12-01'},P).motivo,/menos de 90 días/);
});

test('FIN-03 compuerta financiera: con el parámetro activo, contado y anticipo se acreditan antes de despachar',async()=>{
  const repo=casoPC4('CONTADO'),h={id_pedido:ID,hoy:VIE};
  await alConfirmarPedido(repo,{id_pedido:ID,forma_pago:'CONTADO',total:25629.6,hoy:VIE});
  await prepararPedido(repo,h);
  await despachar(repo,{...h,lineas:[{id_producto:'PRD-001',cajas:1}]}); // apagada por defecto: el despacho sale
  const repo2=casoPC4('CONTADO');
  await alConfirmarPedido(repo2,{id_pedido:ID,forma_pago:'CONTADO',total:25629.6,hoy:VIE});
  await repo2.guardarParametro('compuerta_financiera',true);
  await prepararPedido(repo2,h);
  await assert.rejects(()=>despachar(repo2,h),/Pedido retenido por Finanzas/);
  await assert.rejects(()=>acreditarPagoPrevio(repo2,{id_pedido:ID,monto:100,hoy:VIE}),/no coincide con el cobro esperado/);
  const a=await acreditarPagoPrevio(repo2,{id_pedido:ID,monto:25629.6,referencia:'DEP-9',hoy:VIE});
  assert.equal(a.retenido,false);assert.equal(repo2.tablas.pagos[0].estado,'PAGADO');
  await despachar(repo2,h);
  await assert.rejects(()=>acreditarPagoPrevio(repo2,{id_pedido:ID,monto:25629.6,hoy:VIE}),/no tiene cobros previos pendientes/);
  // A crédito la compuerta no aplica nunca.
  const repo3=casoPC4('CREDITO');
  await alConfirmarPedido(repo3,{id_pedido:ID,forma_pago:'CREDITO',total:25629.6,hoy:VIE,plazo_dias:30});
  await repo3.guardarParametro('compuerta_financiera',true);
  await prepararPedido(repo3,h);await despachar(repo3,h);
});

test('FIN-13: compras y pagos a proveedores se contabilizan (42 contra 60/40 y 42 contra 10)',async()=>{
  const repo=casoPC4(),prov=await registrarProveedor(repo,{ruc:'20512345678',razon_social:'PR-01',cuenta_bancaria:'00219400000000000123',hoy:'2026-12-14'});
  const oc=await emitirOrdenCompra(repo,{id_proveedor:prov.id,origen:'PLANEAMIENTO',descripcion:'Insumos',cantidad:100,precio_unitario:28,hoy:'2026-12-14'});
  await registrarRecepcionCompra(repo,{id_oc:oc.id,cantidad:100,fecha:'2026-12-14',hoy:'2026-12-14'});
  await registrarFacturaProveedor(repo,{id_proveedor:prov.id,id_oc:oc.id,numero:'FP-1',cantidad:100,precio_unitario:28,fecha:'2026-12-14',vencimiento:'2026-12-30',hoy:'2026-12-14'});
  const r=await contabilizar(repo,{hoy:'2026-12-14'});
  assert.deepEqual(r.por_tipo,{COMPRA:1});
  const mayor=saldosMayor(repo.tablas.asientos);
  assert.equal(mayor[60].saldo,2800);assert.equal(mayor[40].saldo,504);assert.equal(mayor[42].saldo,-3304);
  assert.equal(conciliarAuxiliares({mayor,cxc_saldo:0,cxp_saldo:3304}).cuadra,true);
});
